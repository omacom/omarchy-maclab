package reports

import (
	"regexp"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

var modelFeatures = []struct{ feature, check string }{
	{"gpu", ""}, {"dcp", ""}, {"wifi", ""}, {"speakers", ""}, {"bluetooth", ""}, {"microphones", ""}, {"usb4-displays", ""}, {"touch-id", ""},
	{"suspend-sleep", "sleep.lid-suspend"}, {"wifi", "sleep.wifi-after-resume"}, {"thunderbolt", "sleep.thunderbolt-after-resume"},
	{"suspend-sleep", "power.sleep-drain"}, {"clamshell", "sleep.clamshell"},
}

var (
	lidMode   = regexp.MustCompile("lid closed: the Mac went to sleep [0-9.]+ s later [(](s2idle|deep)[)]")
	wokeAfter = regexp.MustCompile("woke up after ([0-9.]+ s) asleep")
	drainRate = regexp.MustCompile("drain: (-?[0-9.]+% per hour) asleep")
	drainTime = regexp.MustCompile("asleep for ([0-9.]+ min)")
)

// The passive SEP check reads asahi,os-fw-version separately from system
// firmware and GPU firmware. Only publish an unambiguous numeric version.
var stubVersion = regexp.MustCompile(`^[0-9]{1,3}([.][0-9]{1,3}){1,2}$`)

func (r *Run) ModelStartupFirmware() string {
	var version string
	for _, c := range r.Checks() {
		if c.ID != "sep.attach" || c.Kind() != "automatic" {
			continue
		}
		for _, line := range c.Evidence() {
			if value, ok := strings.CutPrefix(line, "stub firmware (not running sepOS): "); ok {
				if version != "" || !stubVersion.MatchString(value) {
					return ""
				}
				version = value
			}
		}
	}
	return version
}

// ModelKernelVersion requires one package identity before attributing
// evidence to a channel or labelling the source build.
func (r *Run) ModelKernelVersion() string {
	return r.ModelPackageVersion("linux-aurora")
}

// ModelPackageVersion omits ambiguous package identities from source comparisons.
func (r *Run) ModelPackageVersion(name string) string {
	var version string
	found := false
	for _, pkg := range r.packages() {
		if text(member(asObject(pkg), "name")) != name {
			continue
		}
		if found {
			return ""
		}
		found = true
		version = text(member(asObject(pkg), "version"))
	}
	return version
}

// ModelHistory takes a board's eligible published runs, oldest first. A
// snapshot ends before the next day, so later reports cannot change older
// evidence. Rebuilding from Published also respects hides and deletions.
func ModelHistory(runs []*Run) []api.ModelPoint {
	scope := Published{runs: runs, passes: map[[2]string]map[string][]*Run{}}
	return modelHistory(runs, scope.passBefore)
}

// ModelPackageHistory counts only this package's reports. A Verified pass
// on an earlier build can establish a regression, but cannot fill a gap.
// Keep the baseline separate for each known core pair, even on board rows.
func ModelPackageHistory(exact, eligible []*Run) []api.ModelPoint {
	pair := func(r *Run) [2]int {
		e := r.CoreEvidence()
		if e.CoreConflict || e.CPUCores == 0 || e.GPUCores == 0 {
			return [2]int{}
		}
		return [2]int{e.CPUCores, e.GPUCores}
	}
	scopes := make(map[[2]int]*Published)
	for _, r := range eligible {
		key := pair(r)
		if key == [2]int{} {
			continue
		}
		if scopes[key] == nil {
			scopes[key] = &Published{passes: map[[2]string]map[string][]*Run{}}
		}
		scopes[key].runs = append(scopes[key].runs, r)
	}
	return modelHistory(exact, func(r *Run, feature string) *Run {
		if scope := scopes[pair(r)]; scope != nil {
			return scope.passBefore(r, feature)
		}
		return nil
	})
}

func modelHistory(runs []*Run, passBefore func(*Run, string) *Run) []api.ModelPoint {
	var points []api.ModelPoint
	modes := map[string]api.ModelEvidence{}
	verified := 0
	for i, run := range runs {
		if run.Verified {
			verified++
		}
		for _, c := range run.Checks() {
			if c.ID != "sleep.lid-suspend" || c.AnsweredByDefault || c.Status != "pass" {
				continue
			}
			lines := strings.Join(c.Evidence(), " ")
			mode, duration := lidMode.FindStringSubmatch(lines), wokeAfter.FindStringSubmatch(lines)
			if mode != nil && duration != nil {
				// The mode was logged at suspend entry. A subsequent fallback is
				// possible, so this never awards a working deep-sleep verdict.
				modes[mode[1]] = api.ModelEvidence{Feature: mode[1], State: "logged", Verified: run.Verified, Measurement: duration[1], Sources: []string{run.PublicID}}
			}
		}
		day := run.CreatedAt.UTC().Format(time.DateOnly)
		if i+1 < len(runs) && runs[i+1].CreatedAt.UTC().Format(time.DateOnly) == day {
			continue
		}
		p := api.ModelPoint{Day: day, Reports: i + 1, Verified: verified, Latest: run.PublicID}
		for _, f := range modelFeatures {
			cell := summaryCell(runs[:i+1], f.feature, f.check, false, passBefore)
			if len(cell.Runs) == 0 {
				continue
			}
			ev := api.ModelEvidence{Feature: f.feature, State: cell.State(), Verified: cell.Verified()}
			if f.check != "" {
				ev.Feature = f.check
			}
			if cell.Unconfirmed() {
				ev.State = "unconfirmed"
				ev.Tentative = cell.Tentative()
			}
			for _, source := range cell.Sources() {
				ev.Sources = append(ev.Sources, source.PublicID)
			}
			if ev.State == "works" && len(cell.workingSources) != len(ev.Sources) {
				for _, source := range cell.workingSources {
					ev.WorkingSources = append(ev.WorkingSources, source.PublicID)
				}
			}
			// Apply the same carry-forward, default-answer and agreement rules
			// independently to the hands-on check. A passive pass on another
			// machine or loader must not stand in for the person's answer.
			if ev.State == "works" {
				var required string
				switch ev.Feature {
				case "speakers":
					required = "audio.speaker-tone"
				case "touch-id":
					required = "touch-id.unlock"
				}
				if required != "" {
					hands := summaryCell(runs[:i+1], f.feature, required, false, passBefore)
					if hands.State() == "works" {
						for _, source := range hands.workingSources {
							ev.HandsOnSources = append(ev.HandsOnSources, source.PublicID)
						}
					}
				}
			}
			if f.check == "power.sleep-drain" && len(cell.Sources()) > 0 {
				for _, c := range cell.Sources()[0].CountedChecks() {
					if c.ID != f.check {
						continue
					}
					lines := strings.Join(c.Evidence(), " ")
					rate, duration := drainRate.FindStringSubmatch(lines), drainTime.FindStringSubmatch(lines)
					if rate != nil && duration != nil {
						ev.Measurement = rate[1] + " over " + duration[1]
					}
				}
			}
			p.Evidence = append(p.Evidence, ev)
		}
		for _, mode := range []string{"s2idle", "deep"} {
			if e, ok := modes[mode]; ok {
				p.Evidence = append(p.Evidence, e)
			}
		}
		points = append(points, p)
	}
	return points
}
