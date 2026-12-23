package server

import (
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// pcSets stores the sets "7.2" (captured) and "kernel-aurora16" for a
// Compare to name.
func (l *signInLab) pcSets() (before, after *api.PackageSet) {
	l.t.Helper()
	before = &api.PackageSet{Name: "7.2", CreatedBy: "ravi", Created: l.s.now(), CapturedFrom: "m1-pro", Items: []api.SetItem{
		{Package: "linux-aurora", Source: api.SetRepo, Ref: "7.2.0.aurora1-1", Version: "7.2.0.aurora1-1"}}}
	after = &api.PackageSet{Name: "kernel-aurora16", CreatedBy: "ravi", Created: l.s.now(), Items: []api.SetItem{
		{Package: "linux-aurora", Source: api.SetRepo, Ref: "7.3.0.aurora16-1", Version: "7.3.0.aurora16-1"}}}
	for _, set := range []*api.PackageSet{before, after} {
		if _, err := l.s.store.addSet(set); err != nil {
			l.t.Fatal(err)
		}
	}
	return before, after
}

// pcCompare stores a finished Compare on m1-pro asked by ravi at at, which
// ran for 20 minutes; change sets what the test is about.
func (l *signInLab) pcCompare(id string, at time.Time, cs api.CompareSpec, change func(*api.Job)) *api.Job {
	l.t.Helper()
	return l.pjJob(id, "m1-pro", maintainerID, "ravi", at, func(j *api.Job) {
		j.Spec.Holder, j.Spec.Compare = compareHolder, &cs
		j.Summary = "Compare " + cs.Before + " and " + cs.After + ": 1 better, 1 worse"
		j.Events = append(j.Events, api.JobEvent{Time: at.Add(20 * time.Minute), Msg: "done: pass: " + j.Summary})
		j.Updated = at.Add(20 * time.Minute)
		better, worse := 25.0, -20.0
		a, b := 20.0, 25.0
		j.Result.Compare = &api.CompareResult{Before: cs.Before, After: cs.After, Tier: cs.Tier, Regressed: 1, Fixed: 0,
			Sides: []api.CompareSide{{Side: api.SideA, Set: cs.Before, Boot: "known-good"}, {Side: api.SideB, Set: cs.After, Boot: "confirmed"}},
			Rows: []api.CompareRow{
				{Name: "speedometer-chrome", Unit: "score", A: &a, B: &b, Delta: &better, Verdict: api.VerdictBetter, HigherIsBetter: true},
				{Name: "glmark2", Unit: "score", A: &a, B: &b, Delta: &worse, Verdict: api.VerdictWorse, HigherIsBetter: true},
				{Name: "vkmark", Verdict: api.VerdictNotCompared},
			}}
		if change != nil {
			change(j)
		}
	})
}
