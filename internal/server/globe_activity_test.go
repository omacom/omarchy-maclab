package server

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestFleetChartsSkipReusedName(t *testing.T) {
	l := newPassLab(t)
	l.lrMac("desk", "j314s", nil)
	rows := []macRow{{Name: "desk", enrollmentID: "previous", Globe: &globePlace{City: "lisbon"}}}
	out := macsShown{Rows: []macsRow{{Slots: []macsSlot{{Macs: rows}}}}}
	if err := l.s.fleetCharts(&out, caller{team: "member"}, true); err != nil {
		t.Fatal(err)
	}
	if rows[0].Globe != nil || len(out.Timeline.Macs) != 0 || len(out.Latency.Macs) != 0 {
		t.Fatal("the retired pin or replacement history was included")
	}
}

func TestFleetActivity(t *testing.T) {
	l := newPassLab(t)
	l.lrMac("desk", "j314s", nil)
	now := l.s.now().UTC()
	for i, job := range []string{"build", "testing", "pass", "failed", "private", "old", "other", "future"} {
		j := api.Job{ID: job, DeviceID: "d-desk", Spec: api.JobSpec{Device: "desk"}, State: api.JobDone, Outcome: api.OutcomePass, Created: now.Add(-time.Duration(i+1) * time.Minute), Updated: now, Summary: "private text"}
		j.Result.Tests = []api.TestResult{{Name: "secret name", Passed: true}, {Passed: false}}
		switch job {
		case "build":
			j.State = api.JobBuilding
			j.Outcome = ""
		case "testing":
			j.State = api.JobTesting
			j.Outcome = ""
		case "failed":
			j.Outcome = api.OutcomeTestsFailed
		case "private":
			j.Spec.Compare = &api.CompareSpec{}
		case "old":
			j.Created = now.Add(-48 * time.Hour)
		case "other":
			j.DeviceID = "old-desk"
		case "future":
			j.Created = now.Add(time.Hour)
		}
		if err := l.s.store.saveJob(&j); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		viewer       caller
		jobs, passed int
	}{{caller{team: "member"}, 5, 2}, {caller{maintainer: "keeper"}, 6, 3}} {
		var g globePlace
		if err := l.s.globeActivity(&g, "desk", "d-desk", "testing", tc.viewer, now); err != nil {
			t.Fatal(err)
		}
		if len(g.Activity) != tc.jobs || g.Passed != tc.passed || g.Activity[0].Phase != "building" || g.Activity[1].Phase != "testing" || g.Activity[3].Outcome != api.OutcomeTestsFailed {
			t.Fatalf("unexpected feed: %+v", g)
		}
		if g.Activity[tc.jobs-1].ID != "old" {
			t.Fatal("long-running job lost at completion")
		}
		b, _ := json.Marshal(g)
		for _, word := range []string{"private text", "secret name", "old-desk", "other", "future"} {
			if strings.Contains(string(b), word) {
				t.Fatalf("unexpected field %s", word)
			}
		}
	}
}

func TestGlobeFeedLimitDoesNotCapDailyTestCount(t *testing.T) {
	l := newPassLab(t)
	now := l.s.now().UTC()
	for i := range 12 {
		j := api.Job{ID: "result-" + string(rune('a'+i)), DeviceID: "d-desk", Spec: api.JobSpec{Device: "desk"}, State: api.JobDone, Outcome: api.OutcomePass, Created: now.Add(-time.Duration(i+1) * time.Minute), Updated: now}
		if i != 11 {
			j.Updated = now.Add(-time.Second)
		}
		j.Result.Tests = []api.TestResult{{Passed: true}}
		if i <= 1 {
			j.Spec.Compare = &api.CompareSpec{}
			j.Result.Compare = &api.CompareResult{}
			j.Updated = now.Add(-time.Hour)
			if err := l.s.store.saveJob(&j); err != nil {
				t.Fatal(err)
			}
			if i == 1 {
				// A pre-migration job that ended without a runner event.
				if _, err := l.s.store.db.Exec("UPDATE jobs SET completed=NULL WHERE id=?", j.ID); err != nil {
					t.Fatal(err)
				}
			}
			j.Result.Compare.Published = &now
			j.Updated = now
		}
		if err := l.s.store.saveJob(&j); err != nil {
			t.Fatal(err)
		}
	}
	var g globePlace
	if err := l.s.globeActivity(&g, "desk", "d-desk", "", caller{team: "member"}, now); err != nil {
		t.Fatal(err)
	}
	for _, item := range g.Activity {
		if item.ID == "result-a" || item.ID == "result-b" {
			t.Fatal("publishing bumped an old result into the feed")
		}
	}
	if len(g.Activity) != 10 || g.Activity[0].ID != "result-l" || g.Passed != 12 {
		t.Fatalf("feed size or total incorrect: %+v", g)
	}
}
