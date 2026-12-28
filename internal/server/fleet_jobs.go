package server

import (
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// Only fields displayed by Jobs belong here. In particular a stored spec
// may contain scripts and a result may carry a complete package set.
type listedJob struct {
	What       string       `json:"what"`
	Kind       string       `json:"kind"`
	Device     string       `json:"device"`
	ID         string       `json:"id"`
	State      api.JobState `json:"state"`
	Outcome    string       `json:"outcome,omitempty"`
	Created    time.Time    `json:"created"`
	Maintainer string       `json:"maintainer,omitempty"`
}

type webJob struct {
	What         string         `json:"what"`
	Kind         string         `json:"kind"`
	Spec         webSpec        `json:"spec"`
	Result       webResult      `json:"result"`
	ID           string         `json:"id"`
	State        api.JobState   `json:"state"`
	Outcome      string         `json:"outcome,omitempty"`
	Created      time.Time      `json:"created"`
	Maintainer   string         `json:"maintainer,omitempty"`
	Updated      time.Time      `json:"updated"`
	Events       []api.JobEvent `json:"events"`
	Summary      string         `json:"summary,omitempty"`
	UnderLease   bool           `json:"under_lease,omitempty"`
	WithoutLease bool           `json:"without_lease,omitempty"`
	RetryOf      string         `json:"retry_of,omitempty"`
}

type webSpec struct {
	Tests          []webTest   `json:"tests,omitempty"`
	Compare        *webCompare `json:"compare,omitempty"`
	Device         string      `json:"device"`
	Kernel         string      `json:"kernel,omitempty"`
	Source         string      `json:"source,omitempty"`
	Build          string      `json:"build,omitempty"`
	Cmdline        string      `json:"cmdline,omitempty"`
	BootTimeoutSec int         `json:"boot_timeout_sec,omitempty"`
}

type webTest struct {
	Name string `json:"name"`
	GUI  bool   `json:"gui,omitempty"`
}

type webCompare struct {
	Before string `json:"before"`
	After  string `json:"after"`
	Tier   string `json:"tier"`
	MacOS  bool   `json:"macos,omitempty"`
	Hands  bool   `json:"hands,omitempty"`
}

type webResult struct {
	Tests         []webTestResult  `json:"tests,omitempty"`
	KernelEvents  []webKernelEvent `json:"kernel_events,omitempty"`
	Compare       *webComparison   `json:"compare,omitempty"`
	OMT           *webChecks       `json:"omt,omitempty"`
	Booted        bool             `json:"booted"`
	BootSeconds   float64          `json:"boot_seconds,omitempty"`
	FellBack      bool             `json:"fell_back,omitempty"`
	Recovery      []string         `json:"recovery,omitempty"`
	NewErrorLines []string         `json:"new_error_lines,omitempty"`
	Logs          []string         `json:"logs,omitempty"`
}

type webKernelEvent struct {
	Kind   string `json:"kind"`
	Source string `json:"source"`
	Line   string `json:"line"`
}

type webComparison struct {
	Before    string `json:"before"`
	After     string `json:"after"`
	Regressed int    `json:"regressed"`
	Fixed     int    `json:"fixed"`
}

type webTestResult struct {
	Name     string   `json:"name"`
	Passed   bool     `json:"passed"`
	ExitCode int      `json:"exit_code"`
	Seconds  float64  `json:"seconds"`
	TimedOut bool     `json:"timed_out,omitempty"`
	Skipped  bool     `json:"skipped,omitempty"`
	Error    string   `json:"error,omitempty"`
	Tail     string   `json:"tail,omitempty"`
	Files    []string `json:"files,omitempty"`
}

type webDeletion struct {
	By   string    `json:"by"`
	Time time.Time `json:"time"`
}

type webCheck struct {
	ID       string `json:"id"`
	Evidence string `json:"evidence,omitempty"`
}

type webChecks struct {
	ReportDeleted *webDeletion `json:"report_deleted,omitempty"`
	Regressions   []webCheck   `json:"regressions,omitempty"`
	Fixed         []webCheck   `json:"fixed,omitempty"`
	Allowed       []webCheck   `json:"allowed,omitempty"`
	LabBoot       []webCheck   `json:"lab_boot,omitempty"`
	Tool          string       `json:"tool"`
	Pass          int          `json:"pass"`
	Fail          int          `json:"fail"`
	Skip          int          `json:"skip"`
	ComparedTo    string       `json:"compared_to,omitempty"`
	ReportID      string       `json:"report_id,omitempty"`
	ReportState   string       `json:"report_state,omitempty"`
	PublishNote   string       `json:"publish_note,omitempty"`
}

func webKind(s api.JobSpec) string {
	switch {
	case s.Baseline:
		return "baseline"
	case s.Crash != "":
		return "crash"
	case s.InstalledManifest != "":
		return "installed"
	case s.Mesa != nil:
		return "mesa"
	case s.Compare != nil:
		return "compare"
	case s.Performance != nil:
		return "performance"
	case s.Source != "":
		return "build"
	}
	return "boot"
}

func listJob(j *api.Job) listedJob {
	return listedJob{ID: j.ID, State: j.State, Outcome: j.Outcome, Created: j.Created, Maintainer: j.Maintainer,
		What: jobWhat(j), Device: j.Spec.Device, Kind: webKind(j.Spec)}
}

func checksShown(rows []api.OMTCheck) (out []webCheck) {
	for _, c := range rows {
		out = append(out, webCheck{c.ID, c.Evidence})
	}
	return out
}

func showJob(j *api.Job, start, next int) webJob {
	s, r := j.Spec, j.Result
	spec := webSpec{Device: s.Device, Kernel: s.Kernel, Source: s.Source, Build: s.Build, Cmdline: s.Cmdline, BootTimeoutSec: s.BootTimeoutSec}
	for _, t := range s.Tests {
		spec.Tests = append(spec.Tests, webTest{t.Name, t.GUI})
	}
	if c := s.Compare; c != nil {
		spec.Compare = &webCompare{c.Before, c.After, c.Tier, c.MacOS, c.Hands}
	}
	res := webResult{Booted: r.Booted, BootSeconds: r.BootSeconds, FellBack: r.FellBack, Recovery: r.Recovery, NewErrorLines: r.NewErrorLines, Logs: r.Logs}
	for _, t := range r.Tests {
		res.Tests = append(res.Tests, webTestResult{Name: t.Name, Passed: t.Passed, ExitCode: t.ExitCode, Seconds: t.Seconds,
			TimedOut: t.TimedOut, Skipped: t.Skipped, Error: t.Error, Tail: t.Tail, Files: t.Files})
	}
	for _, e := range r.KernelEvents {
		if e.Kind != "warning" {
			res.KernelEvents = append(res.KernelEvents, webKernelEvent{e.Kind, e.Source, e.Line})
		}
	}
	if c := r.Compare; c != nil {
		res.Compare = &webComparison{c.Before, c.After, c.Regressed, c.Fixed}
	}
	if o := r.OMT; o != nil {
		res.OMT = &webChecks{Tool: o.Tool, Pass: o.Pass, Fail: o.Fail, Skip: o.Skip, ComparedTo: o.ComparedTo, ReportID: o.ReportID,
			ReportState: o.ReportState, PublishNote: o.PublishNote,
			Regressions: checksShown(o.Regressions), Fixed: checksShown(o.Fixed), Allowed: checksShown(o.Allowed), LabBoot: checksShown(o.LabBoot)}
		if d := o.ReportDeleted; d != nil {
			res.OMT.ReportDeleted = &webDeletion{d.By, d.Time}
		}
	}
	return webJob{ID: j.ID, State: j.State, Outcome: j.Outcome, Created: j.Created, Maintainer: j.Maintainer,
		Updated: j.Updated, Events: j.Events[start:next], Summary: j.Summary, UnderLease: j.UnderLease, WithoutLease: j.WithoutLease,
		RetryOf: j.RetryOf,
		What:    jobWhat(j), Kind: webKind(s), Spec: spec, Result: res}
}
