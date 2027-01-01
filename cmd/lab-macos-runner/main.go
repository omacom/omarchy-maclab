// Command lab-macos-runner runs the lab's macOS benchmarks on a lab Mac, in
// macOS: a LaunchDaemon starts it at every boot (see release/macos-runner).
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/macosrunner"
)

const usage = `lab-macos-runner: the macOS side of Omarchy Mac Lab's macOS runs

  sudo lab-macos-runner enroll --server <Lab address> --token-stdin [--gui-user you]
                          enroll this Mac's runner once, with the line lab macos enroll <mac>
                          or Set up macOS on My Macs gives
  sudo lab-macos-runner setup
                          asks, at the Mac, whether to turn FileVault off and whether to log you
                          in automatically, so that a macOS run needs nobody; changes nothing
                          without your yes
  sudo lab-macos-runner fleet presence|off
                          report presence once a minute while awake, or stop
  sudo lab-macos-runner fleet switch --omarchy-default
                          also allow your lab to restart this Mac. Only for a Lab-owned
                          Mac with Omarchy selected as the persistent startup disk.
  lab-macos-runner boot   what the LaunchDaemon runs at boot: tells the lab whether this boot
                          reached the desktop with nobody typing; with a macOS run queued for this
                          Mac, runs it, uploads the results and reboots back to Omarchy
  sudo lab-macos-runner local --set <bench-N> [--tier default|extended] [--only m1,m2] [--allow-battery] [--cache <path>] [--dir <path>]
                          run selected benchmarks locally from cached artifacts without uploading
                          to labd or rebooting (for hands-on diagnostics such as on-battery PSTR cross-checks);
                          not on a boot the lab started: that boot's own run fails while this one
                          holds the lock, and the Mac still reboots
  lab-macos-runner version
`

func main() {
	if len(os.Args) < 2 {
		fmt.Print(usage)
		os.Exit(2)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	fs := flag.NewFlagSet(os.Args[1], flag.ExitOnError)
	config := fs.String("config", macosrunner.ConfigPath, "the runner's enrolment")
	var err error
	switch os.Args[1] {
	case "enroll":
		server := fs.String("server", "", "the Lab address")
		tokenStdin := fs.Bool("token-stdin", false, "read the one-time token from the first line of stdin")
		gui := fs.String("gui-user", os.Getenv("SUDO_USER"), "whose desktop session the browsers run in")
		fs.Parse(os.Args[2:])
		if *server == "" || !*tokenStdin {
			err = fmt.Errorf("usage: sudo lab-macos-runner enroll --server <Lab address> --token-stdin [--gui-user you]")
			break
		}
		line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
		if err = macosrunner.Enroll(ctx, *server, strings.TrimSpace(line), *gui, *config, nil); err == nil {
			fmt.Printf("this Mac's macOS runner is enrolled; it runs at every boot (%s)\n", *config)
			fmt.Println("Next, so that a macOS run needs nobody here: sudo lab-macos-runner setup")
		}
	case "setup":
		fs.Parse(os.Args[2:])
		if os.Geteuid() != 0 {
			err = fmt.Errorf("run it with sudo: sudo lab-macos-runner setup")
			break
		}
		var tty *os.File
		if tty, err = os.OpenFile("/dev/tty", os.O_RDWR, 0); err != nil {
			err = fmt.Errorf("setup asks its questions on the terminal, and there is none: %w", err)
			break
		}
		defer tty.Close()
		s := &macosrunner.Setup{In: tty, Out: tty, User: os.Getenv("SUDO_USER")}
		err = s.Run(ctx)
	case "fleet", "heartbeat":
		fs.Parse(os.Args[2:])
		if os.Geteuid() != 0 {
			err = fmt.Errorf("Fleet settings and check-ins require root")
			break
		}
		if os.Args[1] == "fleet" {
			err = macosrunner.ConfigureFleet(ctx, *config, fs.Args())
		} else {
			err = macosrunner.Heartbeat(ctx, *config)
		}
	case "boot":
		fs.Parse(os.Args[2:])
		var cfg macosrunner.Config
		if cfg, err = macosrunner.LoadConfig(*config); err == nil {
			r := &macosrunner.Runner{
				Config:   cfg,
				Dir:      macosrunner.WorkDir,
				LockPath: filepath.Join(macosrunner.WorkDir, "bench.lock"),
				Log:      log.Printf,
			}
			if _, aerr := r.Attendance(ctx, macosrunner.MacSeat(), macosrunner.AttendanceWait); aerr != nil {
				log.Printf("telling the lab whether this Mac is Attended: %v", aerr)
			}
			err = r.Boot(ctx)
		}
	case "local":
		setName := fs.String("set", "", "benchmark set name (e.g. bench-5)")
		tier := fs.String("tier", api.TierDefault, "default (quick) or extended (full)")
		only := fs.String("only", "", "comma-separated metric ids to run")
		dir := fs.String("dir", macosrunner.WorkDir, "output and scratch directory")
		cache := fs.String("cache", filepath.Join(macosrunner.WorkDir, "artifacts"), "directory holding sha256-named cached macOS artifacts")
		allowBattery := fs.Bool("allow-battery", false, "allow power benchmarks off AC for an on-battery PSTR vs battery-discharge cross-check")
		fs.Parse(os.Args[2:])
		var exitCode int
		exitCode, err = runLocal(ctx, *config, *setName, *tier, *only, *dir, *cache, filepath.Join(macosrunner.WorkDir, "bench.lock"), *allowBattery, os.Stdout)
		if err == nil && exitCode != 0 {
			os.Exit(exitCode)
		}
	case "version":
		fmt.Println(macosrunner.Version)
	default:
		fmt.Print(usage)
		os.Exit(2)
	}
	if err != nil {
		log.Fatal(err)
	}
}

func runLocal(ctx context.Context, configPath, setName, tier, only, dir, cache, lockPath string, allowBattery bool, stdout io.Writer) (int, error) {
	var cfg macosrunner.Config
	if c, cerr := macosrunner.LoadConfig(configPath); cerr == nil {
		cfg = c
	}
	var metrics []string
	if only != "" {
		for _, m := range strings.Split(only, ",") {
			if m = strings.TrimSpace(m); m != "" {
				metrics = append(metrics, m)
			}
		}
	}
	r := &macosrunner.Runner{
		Config:       cfg,
		Dir:          dir,
		ArtifactDir:  cache,
		LockPath:     lockPath,
		AllowBattery: allowBattery,
		Log:          log.Printf,
	}
	up, err := r.LocalRun(ctx, setName, tier, metrics)
	if err != nil {
		return 1, err
	}
	b, _ := json.MarshalIndent(up, "", "  ")
	fmt.Fprintln(stdout, string(b))
	if up.State == macosrunner.Failed {
		return 1, nil
	}
	return 0, nil
}
