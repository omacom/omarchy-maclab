package server

import (
	"testing"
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

// Retry of a Compare queues the same Compare: the same Mac, Package sets,
// Benchmark set (not the one current now), tier and flags, as whoever asks,
// under a Lease labd takes for them. Only a Maintainer is offered it.
func TestRetryOfACompareQueuesTheSameCompare(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	ravi, grace := l.lrMaintainer(), l.lrMember(lrGrace)
	before, after := l.pcSets()
	at := l.s.now().Add(-time.Hour)
	old := l.pcCompare("j-cmp", at, api.CompareSpec{Before: "7.2", After: "kernel-aurora16", BeforeSet: before, AfterSet: after,
		Tier: api.TierExtended, Hands: true, Bench: "bench-0", LeaseTaken: true}, func(j *api.Job) {
		published := at.Add(30 * time.Minute)
		j.Result.Compare.Published, j.Result.Compare.PublishedBy = &published, "ravi"
	})

	path := "/api/jobs/" + old.ID + "/retry"
	if w := grace.do("POST", path, ""); w.Code != 403 {
		t.Errorf("member retry: %d", w.Code)
	}
	w := ravi.do("POST", path, "")
	if w.Code != 200 {
		t.Fatalf("retry: %d %s", w.Code, w.Body)
	}
	j := decodeInto[api.Job](t, w.Body.String())
	cs := j.Spec.Compare
	if cs == nil || j.RetryOf != old.ID || j.AccountID != maintainerID || j.Spec.Device != "m1-pro" || j.Spec.Holder != compareHolder {
		t.Fatalf("the retry: %+v", j)
	}
	if cs.Before != "7.2" || cs.After != "kernel-aurora16" || cs.Tier != api.TierExtended || !cs.Hands || cs.MacOS || cs.Bench != "bench-0" ||
		cs.BeforeSet == nil || cs.BeforeSet.Name != "7.2" || cs.AfterSet == nil || cs.AfterSet.Name != "kernel-aurora16" {
		t.Errorf("the retry's Compare: %+v", cs)
	}
	if !cs.LeaseTaken || !l.s.holdsLease(l.s.dev("m1-pro"), *l.personOf(maintainerID)) {
		t.Errorf("the retry runs without a Lease of ravi's: taken %v", cs.LeaseTaken)
	}
}

func TestCompares(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	ravi, grace := l.lrMaintainer(), l.lrMember(lrGrace)
	_, after := l.pcSets()
	now := l.s.now()
	l.pcCompare("j-private", now.Add(-time.Hour), api.CompareSpec{Before: api.CompareCurrent, After: "kernel-aurora16", AfterSet: after, Tier: api.TierDefault}, nil)
	l.pcCompare("j-published", now.Add(-2*time.Hour), api.CompareSpec{Before: api.CompareCurrent, After: "kernel-aurora16", AfterSet: after, Tier: api.TierExtended, MacOS: true}, func(j *api.Job) {
		published := now.Add(-30 * time.Minute)
		j.Result.Compare.Published, j.Result.Compare.PublishedBy = &published, "ravi"
	})
	l.pcCompare("j-running", now.Add(-10*time.Minute), api.CompareSpec{Before: api.CompareCurrent, After: "kernel-aurora16", AfterSet: after, Tier: api.TierDefault, Hands: true}, func(j *api.Job) {
		j.State, j.Outcome, j.Summary, j.Result.Compare = api.JobTesting, "", "", nil
		j.Events = j.Events[:1]
	})
	l.pjJob("j-boot", "m1-pro", maintainerID, "ravi", now.Add(-5*time.Minute), nil)

	rows := decodeInto[comparesPage](t, ravi.do("GET", "/api/compares", "").Body.String()).Compares
	if len(rows) != 3 {
		t.Fatalf("got %d Compares", len(rows))
	}
	if rows[0].ID != "j-running" || !rows[0].Hands || rows[0].State != "testing" ||
		rows[1].Tier != "default" || rows[0].Tier != "default" || rows[2].Published == "" || rows[1].ID != "j-private" || rows[1].Href != "" || rows[1].Published != "" || rows[1].Verdicts != "1 better, 1 worse, 1 not compared; omarchy-m-test 1 regressed, 0 fixed" ||
		rows[2].ID != "j-published" || rows[2].Href != "/compares/j-published" || !rows[2].MacOS || rows[2].Tier != "extended" {
		t.Fatalf("Compare rows: %+v", rows)
	}
	for _, r := range rows {
		if r.Mac != "m1-pro" || r.Before != "current" || r.After != "kernel-aurora16" {
			t.Errorf("wrong sets: %+v", r)
		}
	}
	running := decodeInto[jobShown](t, ravi.page("/api/jobs/j-running/view"))
	same(t, "waiting for a person", running.Job.Spec.Compare, &webCompare{Before: "current", After: "kernel-aurora16", Tier: "default", Hands: true})
	if w := grace.do("GET", "/api/compares", ""); w.Code != 403 {
		t.Errorf("member listing Compares: %d", w.Code)
	}
}

func TestCompareJobView(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	ravi := l.lrMaintainer()
	_, after := l.pcSets()
	at := l.s.now().Add(-3 * time.Hour)
	l.pcCompare("j-cmp", at, api.CompareSpec{Before: api.CompareCurrent, After: "kernel-aurora16", AfterSet: after, Tier: api.TierDefault, MacOS: true}, func(j *api.Job) {
		published := at.Add(2*time.Hour + 13*time.Minute)
		j.Result.Compare.Published, j.Result.Compare.PublishedBy = &published, "ravi"
		j.Updated = published
	})

	member := decodeInto[jobShown](t, l.lrMember(lrGrace).page("/api/jobs/j-cmp/view"))
	if member.Acts.Retry || member.Acts.Cancel || member.Acts.PublishCompare != "" {
		t.Errorf("member: %+v", member.Acts)
	}
	view := decodeInto[jobShown](t, ravi.page("/api/jobs/j-cmp/view"))
	j := view.Job
	same(t, "Compare", j.Spec.Compare, &webCompare{Before: "current", After: "kernel-aurora16", Tier: "default", MacOS: true, Hands: false})
	if j.Kind != "compare" || j.What != "Compare current and kernel-aurora16" || j.Spec.Kernel != "" || len(j.Spec.Tests) != 0 ||
		!view.Acts.Retry || view.Acts.Cancel || view.Acts.PublishCompare != "" {
		t.Errorf("Compare spec or actions: %+v %+v", j.Spec, view.Acts)
	}
	// The web measures to the done event, even after publication moves Updated.
	if len(j.Events) != 2 || j.Events[1].Msg != "done: pass: Compare current and kernel-aurora16: 1 better, 1 worse" ||
		!j.Created.Equal(at) || j.Events[1].Time.Sub(at) != 20*time.Minute || j.Updated.Sub(at) != 133*time.Minute {
		t.Errorf("created %s, events %+v, updated %s", j.Created, j.Events, j.Updated)
	}
}
