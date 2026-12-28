package server

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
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

func TestFinishedJobView(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	grace := l.lrMember(lrGrace)
	now := l.s.now()

	l.pjJob("j-done", "m1-pro", lrGrace, "grace", now.Add(-time.Hour), func(j *api.Job) {
		j.Spec.Kernel, j.Spec.Cmdline, j.Spec.BootTimeoutSec = strings.Repeat("c", 64), "nvme_apple.flush_interval=0", 300
		j.Spec.Tests = []api.TestSpec{{Name: "gui-smoke", Builtin: "gui-smoke", GUI: true}}
		j.Outcome, j.Summary, j.UnderLease = api.OutcomeTestsFailed, "1 of 2 tests failed", true
		j.Events = append(j.Events, api.JobEvent{Time: now.Add(-59 * time.Minute), Msg: "staged 7.2.0-lab1 as the next boot"})
		j.Result = api.JobResult{Booted: true, BootKernel: "7.2.0-lab1", BootSeconds: 21, Logs: []string{"boot0/kernel.txt"},
			Tests:    []api.TestResult{{Name: "boot-health", Passed: true, Seconds: 2}, {Name: "gui-smoke", ExitCode: 1, Tail: "no monitor <is> up", Files: []string{"gui-smoke/screen.png"}}},
			Recovery: []string{"watchdog reset"}, NewErrorLines: []string{"apple-dcp: timeout"}}
	})
	grace.mustLease("m1-pro", "grace@laptop", 0)

	view := decodeInto[jobShown](t, grace.page("/api/jobs/j-done/view"))
	j := view.Job
	if j.What != "Boot 7.2.0-lab1" || j.ID != "j-done" || j.Maintainer != "grace" || j.State != "done" ||
		j.Outcome != "tests_failed" || j.Summary != "1 of 2 tests failed" || !j.UnderLease || j.WithoutLease ||
		!view.Acts.Retry || view.Acts.Cancel {
		t.Errorf("finished job: %+v", view)
	}
	same(t, "request", j.Spec, webSpec{Device: "m1-pro", Kernel: strings.Repeat("c", 64), Cmdline: "nvme_apple.flush_interval=0", BootTimeoutSec: 300, Tests: []webTest{{Name: "gui-smoke", GUI: true}}})
	if len(j.Events) != 2 || j.Events[1].Msg != "staged 7.2.0-lab1 as the next boot" {
		t.Errorf("events: %+v", j.Events)
	}
	same(t, "result", j.Result, webResult{Booted: true, BootSeconds: 21, Logs: []string{"boot0/kernel.txt"},
		Tests:    []webTestResult{{Name: "boot-health", Passed: true, Seconds: 2}, {Name: "gui-smoke", ExitCode: 1, Tail: "no monitor <is> up", Files: []string{"gui-smoke/screen.png"}}},
		Recovery: []string{"watchdog reset"}, NewErrorLines: []string{"apple-dcp: timeout"}})
}

func TestJobListAndBootChoices(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	l.lrMac("vol-air", "j313", lrVolunteers(api.AccessFull, l.s.now().Add(2*time.Hour)))
	l.lrLend("vol-air", lrLinus)
	grace, ravi, linus := l.lrMember(lrGrace), l.lrMaintainer(), l.signedIn(lrLinus)

	now := l.s.now()
	l.pjJob("j-ravis", "m1-pro", maintainerID, "ravi", now.Add(-3*time.Hour), func(j *api.Job) {
		j.Spec.Kernel = strings.Repeat("a", 64)
		j.Result.Booted, j.Result.BootKernel = true, "7.2.0-lab1"
	})
	l.pjJob("j-labs", "vol-air", 0, "", now.Add(-2*time.Hour), func(j *api.Job) { j.Spec.Baseline = true })
	l.pjJob("j-graces", "m1-pro", lrGrace, "grace", now.Add(-time.Hour), func(j *api.Job) {
		j.State, j.Outcome, j.Summary = api.JobTesting, "", ""
		j.Spec.Kernel = strings.Repeat("b", 64)
	})

	for _, b := range []*browser{grace, ravi} {
		jobs := decodeInto[[]listedJob](t, b.page("/api/job-list"))
		if len(jobs) != 3 {
			t.Fatalf("jobs: %+v", jobs)
		}
		same(t, "newest first", jobs, []listedJob{
			{ID: "j-graces", Device: "m1-pro", What: "Boot kernel bbbbbbbbbbbb", Kind: "boot", Maintainer: "grace", State: "testing", Created: now.Add(-time.Hour)},
			{ID: "j-labs", Device: "vol-air", What: "Baseline", Kind: "baseline", State: "done", Outcome: "pass", Created: now.Add(-2 * time.Hour)},
			{ID: "j-ravis", Device: "m1-pro", What: "Boot 7.2.0-lab1", Kind: "boot", Maintainer: "ravi", State: "done", Outcome: "pass", Created: now.Add(-3 * time.Hour)},
		})
	}
	jobs := decodeInto[[]listedJob](t, grace.page("/api/job-list?device=m1-pro"))
	if len(jobs) != 2 || jobs[0].ID != "j-graces" || jobs[1].ID != "j-ravis" {
		t.Errorf("one Mac: %+v", jobs)
	}
	if linus.do("GET", "/api/job-list", "").Code != 403 {
		t.Error("Volunteer can list jobs")
	}
	boot := func(b *browser, q string) bootData { return decodeInto[bootData](t, b.page("/api/boot"+q)) }
	if p := boot(grace, ""); len(p.Macs) != 0 {
		t.Error("member offered Macs without a Lease")
	}
	grace.mustLease("m1-pro", "grace@laptop", 0)
	ravi.mustLease("vol-air", "ravi", 0)
	if p := boot(grace, ""); len(p.Macs) != 1 || p.Macs[0].Name != "m1-pro" || !p.Macs[0].Chosen || p.MayCrash ||
		p.MaySource || !strings.Contains(p.BuildsClosed, "M team builds are not open yet") {
		t.Errorf("member: %+v", p)
	}
	if p := boot(ravi, "?mac=vol-air"); len(p.Macs) != 1 || p.Macs[0].Name != "vol-air" || !p.Macs[0].Chosen ||
		p.GuideMac != "vol-air" || !p.MayCrash || !p.MaySource {
		t.Errorf("Maintainer: %+v", p)
	}
	if p := boot(ravi, "?mac=m1-pro"); !p.Unchosen ||
		!strings.Contains(p.NotOffered, "m1-pro is leased by grace@laptop (grace)") || len(p.Macs) != 1 || p.Macs[0].Chosen {
		t.Errorf("another person's Mac: %+v", p)
	}
}

func TestBuildsShowsWhoAsked(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	grace, ravi := l.lrMember(lrGrace), l.lrMaintainer()
	now := l.s.now()
	build := func(id string, at time.Time, change func(*api.Build)) {
		t.Helper()
		b := &api.Build{ID: id, Key: id, State: api.BuildDone, Device: "m1-pro", Release: "7.2.0-lab1", Created: at, Updated: at.Add(20 * time.Minute), Seconds: 1200,
			Source: api.Source{Input: "https://github.com/labtest/linux/tree/fix", Repo: "https://github.com/labtest/linux", Ref: "fix", SHA: strings.Repeat("d", 40)}}
		change(b)
		if err := l.s.store.saveBuild(b); err != nil {
			t.Fatal(err)
		}
	}
	build("b-ravis", now.Add(-4*time.Hour), func(b *api.Build) {
		b.AskedBy, b.AskedByID, b.Artifact, b.Size = "ravi", maintainerID, strings.Repeat("e", 64), 90<<20
	})
	build("b-labs", now.Add(-3*time.Hour), func(b *api.Build) { b.AskedBy = "labd" })
	build("b-old", now.Add(-2*time.Hour), func(b *api.Build) { b.State, b.Error = api.BuildFailed, "make: *** [vmlinux] Error 2" })
	build("b-graces", now.Add(-time.Hour), func(b *api.Build) {
		b.AskedBy, b.AskedByID, b.ByTeam, b.State, b.Stage, b.Progress = "grace", lrGrace, true, api.BuildRunning, "build", 0.4
		b.Kind, b.Recipe, b.RecipeDir, b.Device = api.BuildPackage, strings.Repeat("f", 64), "linux-aurora", ""
	})
	if err := os.MkdirAll(l.s.buildDir("b-old"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(l.s.buildDir("b-old"), "build.log"), []byte("CC init/main.o\nmake: *** [vmlinux] <Error> 2\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	rows := decodeInto[[]api.Build](t, ravi.page("/api/builds"))
	var ids []string
	for _, b := range rows {
		ids = append(ids, b.ID)
	}
	same(t, "builds", ids, []string{"b-graces", "b-old", "b-labs", "b-ravis"})
	if len(rows) != 4 {
		return
	}
	if b := rows[0]; b.AskedBy != "grace" || !b.ByTeam || b.Kind != "package" || b.RecipeDir != "linux-aurora" ||
		b.State != "running" || b.Stage != "build" || b.Progress != 0.4 {
		t.Errorf("team build: %+v", b)
	}
	if rows[1].AskedBy != "" || rows[2].AskedBy != "labd" || rows[2].State != "done" || rows[3].AskedBy != "ravi" {
		t.Error("wrong build requesters")
	}
	done := decodeInto[api.Build](t, ravi.page("/api/builds/b-ravis"))
	if done.AskedBy != "ravi" || done.Release != "7.2.0-lab1" || done.Device != "m1-pro" ||
		done.Source.Repo != "https://github.com/labtest/linux" || done.Source.Ref != "fix" ||
		done.Source.SHA != strings.Repeat("d", 40) || done.Artifact != strings.Repeat("e", 64) || done.Size != 90<<20 ||
		done.Seconds != 1200 {
		t.Errorf("completed build: %+v", done)
	}
	failed := decodeInto[api.Build](t, ravi.page("/api/builds/b-old"))
	if failed.State != "failed" || failed.Error != "make: *** [vmlinux] Error 2" || failed.AskedBy != "" {
		t.Errorf("failed build: %+v", failed)
	}
	same(t, "build log", ravi.page("/api/builds/b-old/log"), "CC init/main.o\nmake: *** [vmlinux] <Error> 2\n")
	for _, path := range []string{"/api/builds/b-old", "/api/builds/b-old/log"} {
		same(t, path, grace.do("GET", path, "").Code, 403)
	}
}
