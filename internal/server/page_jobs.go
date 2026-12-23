package server

// Jobs and a job's page. The M team and the Maintainers read every job on
// every Mac; a Volunteer opens the jobs of the Mac they lend, and to anyone
// else a job is not there. Cancel and Retry follow what a Lease fences: an
// M team member cancels their own jobs and retries under their own Lease.

import (
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// jobsShown is how many jobs Jobs lists, newest first.
const jobsShown = 100

// took is a length of time in a few words: 42 s, 3 min 10 s, 2 h 5 min.
func took(d time.Duration) string {
	sec := int(d.Round(time.Second).Seconds())
	switch {
	case sec < 60:
		return fmt.Sprintf("%d s", sec)
	case sec < 3600:
		return fmt.Sprintf("%d min %d s", sec/60, sec%60)
	}
	return fmt.Sprintf("%d h %d min", sec/3600, sec%3600/60)
}

// outcomeWords are a finished job's outcome as a badge says it, and the
// badge's colour.
var outcomeWords = map[string][2]string{
	api.OutcomePass:          {"Passed", "job-ok"},
	api.OutcomeTestsFailed:   {"Tests failed", "job-warn"},
	api.OutcomeUnhealthy:     {"Booted, unhealthy", "job-warn"},
	api.OutcomePanicked:      {"Panicked", "job-bad"},
	api.OutcomeHung:          {"Hung", "job-bad"},
	api.OutcomeCrashedOrHung: {"Crashed or hung", "job-bad"},
	api.OutcomeBootFailed:    {"Boot failed", "job-bad"},
	api.OutcomeLostContact:   {"Lost contact", "job-bad"},
	api.OutcomeStageFailed:   {"Staging failed", "job-warn"},
	api.OutcomeBuildFailed:   {"Build failed", "job-bad"},
	api.OutcomeInfra:         {"Lab error", "job-warn"},
	api.OutcomeCanceled:      {"Canceled", "job-dim"},
	api.OutcomeIncomplete:    {"Incomplete", "job-warn"},
	api.OutcomeUnknown:       {"Unknown", "job-warn"},
}

// jobState is a job's state as its badge says it.
func jobState(j *api.Job) (words, class string) {
	if j.State != api.JobDone {
		return string(j.State), "job-live"
	}
	if w, ok := outcomeWords[j.Outcome]; ok {
		return w[0], w[1]
	}
	return orStr(strings.ReplaceAll(j.Outcome, "_", " "), "done"), "job-dim"
}

var (
	reBuiltKernel  = regexp.MustCompile(`^(?:staged|reusing|kernel) (\S+?)[: ]`)
	reStagedKernel = regexp.MustCompile(`^staged (\S+) as`)
)

// jobWhat says in a few words what a job is: the kernel it boots, by its
// release once the lab knows it.
func jobWhat(j *api.Job) string {
	spec := j.Spec
	switch {
	case spec.Baseline:
		return "Baseline"
	case spec.Crash != "":
		return "Crash test"
	case spec.InstalledManifest != "":
		return "Installed run"
	case spec.Mesa != nil:
		return "Mesa test"
	case spec.Compare != nil:
		return "Compare " + spec.Compare.Before + " and " + spec.Compare.After
	case spec.Performance != nil:
		return "Performance run of Release " + spec.Performance.Release
	case j.Result.BootKernel != "":
		return "Boot " + j.Result.BootKernel
	case spec.Source != "":
		for _, e := range j.Events {
			if m := reBuiltKernel.FindStringSubmatch(e.Msg); m != nil && !strings.HasPrefix(m[1], "owner") && !strings.HasPrefix(m[1], "build") {
				return "Build and boot " + m[1]
			}
		}
		return "Build and boot " + sourceName(spec.Source)
	case spec.Kernel == "":
		return "Boot the current kernel"
	}
	for _, e := range j.Events {
		if m := reStagedKernel.FindStringSubmatch(e.Msg); m != nil {
			return "Boot " + m[1]
		}
	}
	return "Boot kernel " + spec.Kernel[:min(12, len(spec.Kernel))]
}

// sourceName is a source as a row has room for: owner/repo and what follows.
func sourceName(source string) string {
	return strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(source, "https://"), "github.com/"), ".git")
}

// seesJobAs reports whether the person may read job j: the M team and the
// Maintainers any, a Volunteer one their Mac ran in its enrollment now.
func (s *Server) seesJobAs(p Person, j *api.Job) bool {
	return s.seesJob(callerAs(p), j)
}

func cancelSentence(j *api.Job) string {
	return "Cancel: job " + j.ID + " on " + j.Spec.Device + " stops, and a Mac it booted returns to its Known-good kernel"
}
