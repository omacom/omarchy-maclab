package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/client"
)

const (
	perfUse    = "lab perf run <mac> --channel stable|rc|edge | lab perf rerun <mac> <release> [--no-wait]"
	perfRunUse = "lab perf run <mac> --channel stable|rc|edge"
)

// perfWait is how long lab perf rerun waits for its job: a Candidate boot
// and the Full list.
const perfWait = 3 * time.Hour

// perfRunCmd is `lab perf run <mac> --channel <channel>`.
func perfRunCmd(ctx context.Context, c *client.Client, args []string) error {
	fs := flag.NewFlagSet("perf run", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	channel := fs.String("channel", "", "the channel to measure: stable, rc or edge")
	pos, err := parseSet(fs, args)
	if err != nil || len(pos) != 1 || *channel == "" {
		return errors.New(perfRunUse)
	}
	run, err := c.PerfChannel(ctx, api.PerfChannelRequest{Mac: pos[0], Channel: *channel})
	if err != nil {
		return err
	}
	fmt.Println(perfChannelWords(run))
	return nil
}

// perfChannelWords is what `lab perf run` and its tool say of the answer.
func perfChannelWords(run *api.PerfChannelRun) string {
	var b strings.Builder
	if run.Missing == 0 {
		fmt.Fprintf(&b, "%s has measured %s with %s already, each benchmark it can. Measure it again, but for those with packages the lab adds: lab perf rerun %s %s", run.Mac, run.Release, run.Bench, run.Mac, run.Release)
		return b.String()
	}
	fmt.Fprintf(&b, "%s: Omarchy's %s channel is %s, with %d of %s's benchmarks to measure\n", run.Mac, run.Channel, run.Release, run.Missing, run.Bench)
	for _, p := range run.Packages {
		fmt.Fprintf(&b, "  %s %s\n", p.Name, p.Version)
	}
	if run.Waiting != "" {
		fmt.Fprintf(&b, "It waits: %s. The lab starts it at the Mac's next free slot.\n", run.Waiting)
	} else {
		b.WriteString("The lab starts it now.\n")
	}
	fmt.Fprintf(&b, "Follow it: lab jobs %s", run.Mac)
	return b.String()
}

// perfCmd is `lab perf run` and `lab perf rerun <mac> <release>`.
func perfCmd(ctx context.Context, c *client.Client, args []string) error {
	if len(args) > 0 && args[0] == "run" {
		return perfRunCmd(ctx, c, args[1:])
	}
	if len(args) < 1 || args[0] != "rerun" {
		return errors.New(perfUse)
	}
	fs := flag.NewFlagSet("perf rerun", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	noWait := fs.Bool("no-wait", false, "print the job and return")
	pos, err := parseSet(fs, args[1:])
	if err != nil || len(pos) != 2 {
		return errors.New(perfUse)
	}
	j, err := c.PerfRerun(ctx, api.PerfRerunRequest{Mac: pos[0], Release: pos[1]})
	if err != nil {
		return err
	}
	fmt.Printf("job %s: a Performance rerun of Release %s on %s\n", j.ID, pos[1], pos[0])
	if *noWait {
		return nil
	}
	if j, err = c.Wait(ctx, j.ID, perfWait); err != nil {
		return err
	}
	fmt.Printf("%s: %s\n", j.Outcome, j.Summary)
	return nil
}

// atMacWords is what `lab macos at-mac` and its tool say of the run.
func atMacWords(mac string, run *api.MacOSRun) string {
	what := fmt.Sprintf("%s: macOS run %s, %s's Full list at macOS %s (%s)", mac, run.ID, run.Set, run.Version, run.Build)
	if run.Job == "" {
		return what + ": macOS boots at the Mac's next slot. Type its password and log in when it does."
	}
	return what + ": job " + run.Job + " boots macOS now. Type its password and log in when it asks."
}
