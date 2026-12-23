package server

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// pjJob stores a job on mac as account asked for it; account 0 is the lab's
// own. change sets what the test is about.
func (l *signInLab) pjJob(id, mac string, account int64, handle string, at time.Time, change func(*api.Job)) *api.Job {
	l.t.Helper()
	j := &api.Job{ID: id, Spec: api.JobSpec{Device: mac, Holder: handle}, Maintainer: handle, AccountID: account,
		DeviceID: l.s.dev(mac).snapshot().ID, State: api.JobDone, Outcome: api.OutcomePass, Summary: "booted and healthy",
		Created: at, Updated: at.Add(3 * time.Minute), Events: []api.JobEvent{{Time: at, Msg: "queued"}}}
	if change != nil {
		change(j)
	}
	if err := l.s.store.saveJob(j); err != nil {
		l.t.Fatal(err)
	}
	return j
}

func (l *signInLab) personOf(id int64) *Person {
	l.t.Helper()
	p, err := l.s.person(id)
	if err != nil {
		l.t.Fatal(err)
	}
	return &p
}

// A job's build is asked for by the job's person, by account and handle; a
// job the lab queued itself is the lab's.
func TestAJobsBuildRecordsWhoAskedForTheJob(t *testing.T) {
	l := newLab(t, true)
	l.baseline()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	builds := 0
	go l.fakeBuilder(ctx, &builds)

	l.leased()
	j := l.jobAPI(l.submitJob(api.JobSpec{Source: gitRepo(t)}), 60*time.Second)
	l.expect(j, api.OutcomePass)
	b, err := l.s.getBuild(j.Spec.Build)
	if err != nil || b.AskedBy != harnessMaintainer || b.AskedByID != testAccount(harnessMaintainer) || b.ByTeam {
		t.Fatalf("the build of ada's job: asked by %q, account %d, err %v", b.AskedBy, b.AskedByID, err)
	}
	l.giveBack()
	j = l.run(api.JobSpec{Source: gitRepo(t)})
	l.expect(j, api.OutcomePass)
	if b, err := l.s.getBuild(j.Spec.Build); err != nil || b.AskedBy != "labd" || b.AskedByID != 0 {
		t.Fatalf("the build of the lab's own job: asked by %q, account %d, err %v", b.AskedBy, b.AskedByID, err)
	}
}

func TestAJobAPersonMayNotSeeIsNotFound(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	l.lrMac("vol-air", "j313", lrVolunteers(api.AccessFull, l.s.now().Add(2*time.Hour)))
	l.lrLend("vol-air", lrLinus)
	grace, ravi, linus, nobody := l.lrMember(lrGrace), l.lrMaintainer(), l.signedIn(lrLinus), l.signedIn(nobodyID)

	now := l.s.now()
	l.pjJob("j-on-lab", "m1-pro", maintainerID, "ravi", now.Add(-time.Hour), nil)
	l.pjJob("j-on-his", "vol-air", lrGrace, "grace", now.Add(-time.Hour), nil)
	l.pjJob("j-before", "vol-air", maintainerID, "ravi", now.Add(-90*24*time.Hour), func(j *api.Job) { j.DeviceID = "d-someone-elses-air" })

	for _, c := range []struct {
		who  string
		b    *browser
		want map[string]int
	}{
		{"a Maintainer", ravi, map[string]int{"j-on-lab": 200, "j-on-his": 200, "j-before": 200, "j-none": 404}},
		{"an M team member", grace, map[string]int{"j-on-lab": 200, "j-on-his": 200, "j-before": 200, "j-none": 404}},
		{"the Mac's Volunteer", linus, map[string]int{"j-on-lab": 404, "j-on-his": 200, "j-before": 404, "j-none": 404}},
		{"someone with no role", nobody, map[string]int{"j-on-lab": 403, "j-on-his": 403, "j-before": 403, "j-none": 403}},
	} {
		for id, want := range c.want {
			w := c.b.do("GET", "/api/jobs/"+id+"/view", "")
			if w.Code != want {
				t.Errorf("%s opening %s: %d, want %d", c.who, id, w.Code, want)
			}
			if want != 200 && (strings.Contains(w.Body.String(), "vol-air") || strings.Contains(w.Body.String(), "m1-pro")) {
				t.Errorf("%s, refused %s, is told its Mac", c.who, id)
			}
		}
	}

	for _, action := range []string{"cancel", "retry"} {
		if w := linus.write("POST", "/api/jobs/j-on-his/"+action, ""); w.Code != http.StatusForbidden {
			t.Errorf("Volunteer %s: %d", action, w.Code)
		}
	}
}

func TestJobActionsFollowTheCallerAndJobState(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	grace, linus, ravi := l.lrMember(lrGrace), l.lrMember(lrLinus), l.lrMaintainer()
	grace.mustLease("m1-pro", "grace", 0)
	j, _, err := l.s.submit(actorFor(*l.personOf(lrGrace)), api.JobSpec{Device: "m1-pro", Holder: "grace"}, "")
	if err != nil {
		t.Fatal(err)
	}
	path := "/api/jobs/" + j.ID
	actions := func(b *browser) jobActs {
		t.Helper()
		return decodeInto[jobShown](t, b.do("GET", path+"/view", "").Body.String()).Acts
	}
	for b, cancel := range map[*browser]bool{grace: true, linus: false, ravi: true} {
		if a := actions(b); a.Cancel != cancel || a.Retry {
			t.Errorf("queued job: %+v, want cancel %v", a, cancel)
		}
	}
	if w := linus.do("POST", path+"/cancel", ""); w.Code != 403 {
		t.Fatalf("another member canceling: %d", w.Code)
	}
	if w := ravi.do("POST", path+"/cancel", ""); w.Code != 200 {
		t.Fatalf("Maintainer canceling: %d", w.Code)
	}
	if a := actions(grace); a.Cancel || !a.Retry {
		t.Errorf("finished job: %+v", a)
	}
	if w := linus.do("POST", path+"/retry", ""); w.Code != 403 {
		t.Errorf("retry without a Lease: %d", w.Code)
	}
	again := decodeInto[api.Job](t, grace.do("POST", path+"/retry", "").Body.String())
	if again.RetryOf != j.ID || again.AccountID != lrGrace || again.State != api.JobQueued {
		t.Errorf("retry of %s: %+v", j.ID, again)
	}
}
