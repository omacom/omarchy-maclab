// Command labd is the Mac test lab controller. `labd break-glass` is the
// command run on the server itself that mints a Lab token for a named
// person (breakglass.go). `labd import` carries the old site's reports into
// the lab (import.go). `labd old-lab` upgrades the old lab's data directory
// (oldlab.go). `labd stage` says whether a data directory's lab has opened
// (stage.go). `labd qr` draws the line on its input as a QR code (qr.go).
package main

import (
	"context"
	"flag"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/omacom/omarchy-maclab/internal/oob"
	"github.com/omacom/omarchy-maclab/internal/reports"
	"github.com/omacom/omarchy-maclab/internal/server"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "break-glass" {
		os.Exit(breakGlass(os.Args[2:], os.Stdout, os.Stderr))
	}
	if len(os.Args) > 1 && os.Args[1] == "import" {
		os.Exit(runImport(os.Args[2:]))
	}
	if len(os.Args) > 1 && os.Args[1] == "old-lab" {
		os.Exit(runOldLab(os.Args[2:]))
	}
	if len(os.Args) > 1 && os.Args[1] == "stage" {
		os.Exit(stage(os.Args[2:], os.Stdout, os.Stderr))
	}
	if len(os.Args) > 1 && os.Args[1] == "qr" {
		os.Exit(qrCode(os.Args[2:], os.Stdin, os.Stdout, os.Stderr))
	}
	home, _ := os.UserHomeDir()
	listen := flag.String("listen", envOr("MACLAB_LISTEN", "127.0.0.1:7770"), "the loopback port, for callers on this machine (the Builder, the Out-of-band controller's client side, break-glass): it believes nothing a caller forwards, and labd listens on no other network address")
	socket := flag.String("socket", "", "the tunnel's Unix socket, which cloudflared dials: made for the account labd runs as alone, and the only place the edge's CF-Connecting-IP and forwarded headers are believed (needs --public-url)")
	webSocket := flag.String("web-socket", "", "the web's Unix socket, which the lab's web dials: made for the account labd runs as and for the group of the folder it is in, which the mini's set-up makes the web's. The only place the web's X-Lab-Client-IP is believed, and a request on it is one for the Lab address (needs --public-url). While its folder is not there, labd opens none and serves without it")
	webPassKeys := flag.String("web-pass-keys", "", "the file of the web's public keys (PEM, one, or two for a change of key), which sign the Web passes the lab's web sends on its socket for a signed-in person: a plain file of the account labd runs as that no other account may write. Read at start and again whenever it changes; without it labd takes no pass")
	publicURL := flag.String("public-url", "", "the Lab address people and Macs reach labd at, e.g. https://lab.omarchy-mac.org: every link labd builds names it, and through the tunnel labd answers to no other name but --alias")
	alias := flag.String("alias", "", "the Alias, e.g. maclab.omarchy.org: the one other name the tunnel carries. A page request on it gets a 308 to the same path at the Lab address; anything under /api/ is refused")
	pages := flag.Bool("pages", true, "serve labd's own pages and its own browser sign-in. Off, as at the switch to the lab's web, labd serves no page of its own but a report's deletion link's two and takes no browser session of its own: only the API, the Mac and install paths, those two pages and the health check remain")
	preview := flag.Bool("preview", false, "the lab is in Preview: answering at the Lab address, closed, before it opens. Every answer tells crawlers not to index it")
	signIn := flag.String("sign-in", "", "the folder with the lab's sign-in configuration: github-client-id and github-client-secret (the OAuth app; the secret readable by labd's account alone) and admins (the Admins' GitHub account ids, one a line). Without the app's two files sign-in is off")
	machineIDKey := flag.String("machine-id-key", "", "the file with the machine-id key, which tells one Mac's reports from another's: 64 bytes as 128 hex digits, readable by labd's account alone. Without the file labd takes no reports")
	githubURL := flag.String("github-url", "", "a stand-in for GitHub on this machine, for a lab under development, e.g. http://127.0.0.1:7791 (tools/fake-github): a loopback address only, and never beside --socket")
	docs := flag.String("docs", "", "the folder the docs pages are published in, which the lab's web reads, e.g. /var/lab-web/docs: the docs hook (POST /api/docs/hook) and lab docs sync put each commit's docs/site/ there. While it is not there, they fetch nothing and say so in the log")
	docsSecret := flag.String("docs-hook-secret-file", "", "the file with the docs hook's secret, the one GitHub's webhook signs each delivery with: readable by labd's account alone. With none, every delivery is refused")
	data := flag.String("data", filepath.Join(home, ".local/share/maclab"), "data directory")
	ntfy := flag.String("ntfy", os.Getenv("MACLAB_NTFY"), "the notice server's address, https://ntfy.sh: each Volunteer's Mac has its own topic there, which labd keeps, and a Notice goes only to it. No topic here: a topic is a secret, and labd posts nothing else")
	notifyCmd := flag.String("notify-cmd", os.Getenv("MACLAB_NOTIFY_CMD"), `shell command run per notification with $MACLAB_TITLE/$MACLAB_BODY, e.g. 'notify-send "$MACLAB_TITLE" "$MACLAB_BODY"'`)
	bootTimeout := flag.Duration("boot-timeout", 6*time.Minute, "default time a Mac gets to come back after a reboot")
	offlineAfter := flag.Duration("offline-after", 3*time.Minute, "how long an idle Mac may be silent before labd marks it offline")
	aliveWindow := flag.Duration("alive-window", time.Minute, "how stale a heartbeat may be before a Mac counts unresponsive")
	quietGrace := flag.Duration("quiet-grace", 3*time.Minute, "how long a Mac may go silent on the same boot before a command on it counts lost")
	stageTimeout := flag.Duration("stage-timeout", 45*time.Minute, "time a Mac gets for each attempt to stage a kernel, download included")
	watchdogOpenTimeout := flag.Duration("watchdog-open-timeout", 0, "watchdog.open_timeout on every Lab boot: how long the kernel feeds the hardware watchdog before systemd must open it; an early hang resets about 30s after it (0 is half the job's boot timeout, at least 120s)")
	artifactGB := flag.Int64("artifact-budget-gb", 20, "cap on the kernel artifact store; unreferenced artifacts go first")
	var sourceHosts hostList
	flag.Var(&sourceHosts, "source-host", "a host a build's public source may come from beside github.com, such as git.kernel.org (repeatable)")
	partsAtOnce := flag.Int("parts-at-once", 1, "how many parts of an upload labd tells a client to send at the same time: 1 or 4")
	rollout := flag.Bool("agent-rollout", true, "put this labd's lab-agent on every Mac by itself, Volunteers' too: first on trial on a Lab-owned Mac of each chip family, then on every Mac when idle (the Agent rollout). Off, only lab agent-update and sudo lab-agent update at the Mac do")
	omt := flag.Bool("omt", true, "run the test suite (lab test, or omarchy-m-test on a lab-agent from before it) in every job on Macs with a desktop user, and compare it with the known-good kernel")
	omtPublish := flag.Bool("omt-publish", true, "publish by itself the Known-good runs that became a Mac's Reference: each baseline, and a scheduled refresh once a week. Off, a report is published only by hand (lab publish, --publish)")
	omtEvery := flag.Duration("omt-every", 7*24*time.Hour, "refresh each idle Mac's Reference this often: omarchy-m-test on its known-good kernel (reboots the Mac); 0 never")
	oobd := flag.String("oobd", "http://127.0.0.1:7780", "the Out-of-band controller's address, on this machine")
	oobdTokenFile := flag.String("oobd-token-file", "", "labd's copy of the Out-of-band controller's token: a file only the account labd runs as reads. With none, no Mac gets a Hard reset")
	signalSocket := flag.String("signal-socket", "", "signal-cli's daemon socket on this machine, the lab's Signal sender. With none, every line for the two groups is recorded and none is posted")
	signalDir := flag.String("signal", "", `the folder with the ids of the lab's two Signal groups, one id in each file: signal-lab-group (the Lab group, "Omarchy Mac Lab") and signal-agents-group (the owner's "Agents"). A group with no file gets nothing: its lines are recorded and not posted`)
	signalTest := flag.Bool("signal-test", false, "send one test line to each Signal group that has an id, say what became of it, and stop")
	opsSocket := flag.String("ops-socket", "", `the socket the mini's own scripts tell "Agents" a line through (scripts/mini/notify): made for the account labd runs as alone, which is its whole credential. A Deploy and a Maintenance run drain jobs through it as well`)
	opsMarks := flag.String("ops-marks", "", "the folder where the nightly backup and the Restore drill leave backup.ok and restore-drill.ok, for the alerts, the weekly digest and /status")
	opsScripts := flag.String("ops-scripts", "", "the folder of the mini's scripts: labd runs parts every minute (the tunnel, Litestream, restarts) and pending-updates for the weekly digest. With none, labd watches only what it sees by itself")
	stopWithin := flag.Duration("stop-within", 15*time.Second, "how long labd takes to stop on SIGTERM or SIGINT: two thirds of it for the requests under way, then what is left for its background work; whatever is still going then is dropped and named in the log, and labd exits 2 s later whatever holds it. At most 16s, under launchd's 20 s ExitTimeOut (deploy/org.omarchy-mac.lab.labd.plist)")
	rebootWarning := flag.Duration("reboot-warning", 5*time.Minute, "how long before a Volunteer job's first reboot its Mac shows the Volunteer a notice, which the job then waits for; 0 shows none and waits for none")
	flag.Parse()
	if flag.NArg() != 0 {
		log.Fatal("labd takes flags, or one of the commands break-glass, import, old-lab, stage and qr first: it starts no lab given another word")
	}
	var sender server.Sender
	if *signalSocket != "" {
		sender = server.NewSignalSender(*signalSocket)
	}
	if *signalTest {
		if sender == nil {
			log.Fatal("--signal-test needs --signal-socket and --signal")
		}
		if err := server.SignalTest(context.Background(), sender, *signalDir, os.Stdout); err != nil {
			log.Fatal(err)
		}
		return
	}
	if *partsAtOnce != 1 && *partsAtOnce != 4 {
		log.Fatalf("--parts-at-once is 1 or 4, not %d", *partsAtOnce)
	}
	if *ntfy != "" {
		if err := server.CheckNoticeServer(*ntfy); err != nil {
			log.Fatal(err)
		}
	}
	var pub *url.URL
	if *publicURL != "" {
		u, err := server.ParsePublicURL(*publicURL)
		if err != nil {
			log.Fatal(err)
		}
		pub = u
	}
	if *alias != "" {
		a, err := server.ParseAlias(*alias)
		if err != nil {
			log.Fatal(err)
		}
		*alias = a
	}
	if *socket != "" && pub == nil {
		log.Fatal("--socket needs --public-url: through the tunnel labd answers to its Lab address")
	}
	if *webSocket != "" && pub == nil {
		log.Fatal("--web-socket needs --public-url: what the lab's web asks labd, it asks for the Lab address")
	}
	if *githubURL != "" && *socket != "" {
		log.Fatal("--github-url is for a lab under development: a labd behind the tunnel (--socket) signs people in with GitHub itself")
	}
	app, admins, err := server.ReadSignIn(*signIn, *githubURL)
	if err != nil {
		log.Fatal(err)
	}
	idKey, err := reports.ReadMachineIDKey(*machineIDKey)
	if err != nil {
		log.Fatal(err)
	}
	controller, err := outOfBand(*oobd, *oobdTokenFile)
	if err != nil {
		log.Fatal(err)
	}
	lc := server.ListenConfig{Addr: *listen, Socket: *socket, WebSocket: *webSocket}
	if err := lc.Check(); err != nil {
		log.Fatal(err)
	}
	if *opsSocket != "" && *opsSocket == *socket {
		log.Fatal("--ops-socket and --socket are two sockets: what comes through the tunnel's is from the internet")
	}
	if *opsSocket != "" && *opsSocket == *webSocket {
		log.Fatal("--ops-socket and --web-socket are two sockets: the ops socket is for the account labd runs as alone")
	}
	watch := &server.Watch{Marks: *opsMarks}
	if *opsScripts != "" {
		watch.Mini = server.MiniParts(filepath.Join(*opsScripts, "parts"))
		watch.Updates = server.PendingUpdates(filepath.Join(*opsScripts, "pending-updates"))
	}
	// Only a labd behind the tunnel asks the Alias from outside.
	if *alias != "" && *socket != "" {
		watch.Ask = server.AskOutside("labd/" + version)
	}

	if err := os.MkdirAll(*data, 0o700); err != nil {
		log.Fatal(err)
	}
	hosts, err := server.SourceHosts(sourceHosts)
	if err != nil {
		log.Fatal(err)
	}

	if *stopWithin <= 0 || *stopWithin > maxStopWithin {
		log.Fatalf("--stop-within %s: give more than 0 and at most %s, so that labd is gone before launchd's 20 s ExitTimeOut", *stopWithin, maxStopWithin)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	// From the moment labd is asked to stop, even while it is still
	// starting, it is gone within --stop-within and its margin, whatever
	// holds it: no log line first, which could wait on one that holds.
	go func() {
		<-ctx.Done()
		time.AfterFunc(*stopWithin+stopMargin, func() { os.Exit(1) })
	}()
	// The Join command downloads the lab-agent built alongside labd.
	exe, _ := os.Executable()
	// The docs hook asks GitHub, or the stand-in for it under --github-url.
	docsConfig := server.DocsConfig{Dir: *docs, Secret: *docsSecret}
	if app != nil {
		docsConfig.API = app.APIURL
	}
	s, err := server.New(ctx, server.Config{DataDir: *data, Clock: labClock(), Docs: docsConfig,
		PublicURL: pub, Alias: *alias, Preview: *preview, PagesOff: !*pages, Release: version, GitHub: app, Admins: admins, OOB: controller, MachineIDKey: idKey, Signal: sender, SignalDir: *signalDir, Watch: watch, WebPassKeys: *webPassKeys,
		OMT: *omt, OMTPublish: *omtPublish, OMTEvery: *omtEvery,
		BootTimeout: *bootTimeout, OfflineAfter: *offlineAfter, AliveWindow: *aliveWindow, QuietGrace: *quietGrace, StageTimeout: *stageTimeout, WatchdogOpenTimeout: *watchdogOpenTimeout, RebootWarning: *rebootWarning, NtfyURL: *ntfy, NotifyCmd: *notifyCmd,
		SourceHosts: hosts, ArtifactBudget: *artifactGB << 30, Transfers: server.Transfers{AtOnce: *partsAtOnce},
		ReleaseKey:  releaseKey,
		AgentBinary: filepath.Join(filepath.Dir(exe), "lab-agent-linux-arm64"), AgentRollout: *rollout}, nil)
	if err != nil {
		log.Fatal(err)
	}
	hs, err := lc.Server(s.Handler())
	if err != nil {
		log.Fatal(err)
	}
	lns, err := lc.Listen()
	if err != nil {
		log.Fatal(err)
	}
	var ops *http.Server
	if *opsSocket != "" {
		ln, err := server.ListenOps(*opsSocket)
		if err != nil {
			log.Fatal(err)
		}
		ops = s.OpsServer()
		go func() {
			if err := ops.Serve(ln); err != http.ErrServerClosed {
				log.Fatalf("the ops socket %s: %v", *opsSocket, err)
			}
		}()
	}
	stopped := make(chan struct{})
	go func() {
		<-ctx.Done()
		stopLabd(s, *stopWithin, hs, ops)
		close(stopped)
	}()
	where := "http://" + lns[0].Addr().String()
	if *socket != "" {
		where += " and the tunnel's socket " + *socket
	}
	web := slices.ContainsFunc(lns[1:], func(ln net.Listener) bool { return ln.Addr().String() == *webSocket })
	if web {
		where += " and the web's socket " + *webSocket
	}
	switch {
	case pub != nil && s.Preview():
		log.Printf("labd listening on %s, served as %s, in Preview, data in %s", where, pub, *data)
	case pub != nil:
		log.Printf("labd listening on %s, served as %s, data in %s", where, pub, *data)
	default:
		log.Printf("labd listening on %s, data in %s", where, *data)
	}
	switch {
	case app == nil:
		log.Printf("sign-in is off: no OAuth app (--sign-in <folder> with github-client-id and github-client-secret)")
	case *githubURL != "":
		log.Printf("sign-in goes to a stand-in for GitHub at %s, not to GitHub: this labd is under development; %d Admin(s)", *githubURL, len(admins))
	default:
		log.Printf("sign-in with GitHub is on; %d Admin(s) named in %s", len(admins), filepath.Join(*signIn, "admins"))
	}
	switch {
	case s.Preview():
		log.Printf("reports are refused: the lab is in Preview")
	case idKey == nil:
		log.Printf("reports are refused: no machine-id key (--machine-id-key <file>)")
	}
	if sender == nil {
		log.Printf("no Signal sender (--signal-socket): lines for the Lab group and \"Agents\" are recorded and not posted")
	}
	if *webSocket != "" && !web {
		log.Printf("no web's socket: its folder %s is not there. The mini's set-up makes it when the mini is set up for the web; until then labd serves without one", filepath.Dir(*webSocket))
	}
	if err := server.Serve(hs, lns...); err != http.ErrServerClosed {
		log.Fatal(err)
	}
	// The listeners close as the stop begins; labd exits once it is done.
	<-stopped
}

// maxStopWithin is the most --stop-within may be: with stopMargin, under
// launchd's ExitTimeOut for labd, 20 s, which is also how long the mini's
// scripts wait for it to stop.
const (
	maxStopWithin = 16 * time.Second
	stopMargin    = 2 * time.Second
)

// stopLabd stops labd as launchd asks it to (SIGTERM, SIGINT), within
// within: it takes no new request and lets those under way end, for two
// thirds of within at most, then cuts what is left of them; then it waits
// for its background work (a session's end kept once its writes are done,
// a job's report, a held request's work), which labd's stop has already
// told to end, for the rest. What is still going then is named in the log
// and dropped as labd exits.
func stopLabd(s *server.Server, within time.Duration, servers ...*http.Server) {
	began := time.Now()
	log.Printf("stopping: requests under way may end within %s, then background work within %s in all", (within * 2 / 3).Round(time.Millisecond), within)
	ctx, cancel := context.WithTimeout(context.Background(), within*2/3)
	defer cancel()
	var wg sync.WaitGroup
	for _, hs := range servers {
		if hs == nil {
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := hs.Shutdown(ctx); err != nil {
				log.Printf("stopping: requests still under way after %s were cut", (within * 2 / 3).Round(time.Millisecond))
				hs.Close()
			}
		}()
	}
	wg.Wait()
	if going := s.WaitWithin(within - time.Since(began)); len(going) > 0 {
		log.Printf("stopping: background work still going after %s was dropped, started at %s", within, strings.Join(going, ", "))
		return
	}
	log.Printf("labd stopped in %s", time.Since(began).Round(time.Millisecond))
}

// outOfBand is labd's side of the Out-of-band controller. A token file that
// is not there yet is no error: the mini's set-up makes it, and labd reads it
// when it sends a request. One that others can read stops labd.
func outOfBand(addr, tokenFile string) (*oob.Client, error) {
	if tokenFile == "" {
		return nil, nil
	}
	c, err := oob.NewClient(addr, tokenFile)
	if err != nil {
		return nil, err
	}
	if _, err := os.Lstat(tokenFile); os.IsNotExist(err) {
		log.Printf("the Out-of-band controller's token is not at %s yet: no Hard reset until the mini's set-up makes it", tokenFile)
		return c, nil
	}
	if _, err := oob.ReadToken(tokenFile); err != nil {
		return nil, err
	}
	return c, nil
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// hostList is a flag given once for each host.
type hostList []string

func (l *hostList) String() string { return strings.Join(*l, ",") }

func (l *hostList) Set(v string) error {
	*l = append(*l, v)
	return nil
}
