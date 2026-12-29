package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/mesa"
)

// Only Admin acts on a Mac without a Lease (ADR 0008): on a free Mac, never
// under another person's Lease, and each such act is told to the Lab group.

// unleasedLines are the Lab group's lines of acts taken without a Lease.
func (l *lab) unleasedLines() []string {
	l.t.Helper()
	rows, err := l.s.store.db.Query(`SELECT text FROM lines WHERE channel = 'lab' AND text LIKE '%without a Lease.' ORDER BY id`)
	if err != nil {
		l.t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var text string
		rows.Scan(&text)
		out = append(out, text)
	}
	return out
}

func (l *lab) wantUnleasedLines(why string, want ...string) {
	l.t.Helper()
	if got := l.unleasedLines(); strings.Join(got, "\n") != strings.Join(want, "\n") {
		l.t.Fatalf("%s: the Lab group was told %q, want %q", why, got, want)
	}
}

// A Maintainer's job is refused without their own Lease, with how to take
// one; Admin's is taken on a free Mac and starts, and the Lab group hears it
// in one line. Nothing is told of a refusal, nor of Admin's own Lease.
func TestAdminsJobIsTakenOnAFreeMacAndAMaintainersIsRefused(t *testing.T) {
	l := newLab(t, true)
	l.baseline()
	admin := l.admin()
	spec := api.JobSpec{Kernel: l.artifact("krel=7.2-admin behavior=ok")}

	if code, _, body := l.submitAs(harnessToken, spec); code != http.StatusForbidden || !strings.Contains(body, "@ada needs their own Lease on sim-mac for jobs: `lab lease sim-mac`") {
		t.Fatalf("a Maintainer's job with no Lease: %d %s", code, body)
	}
	l.wantUnleasedLines("a refusal")

	code, id, body := l.submitAs(admin.Token, spec)
	if code != http.StatusOK {
		t.Fatalf("Admin's job on a free Mac: %d %s", code, body)
	}
	l.expect(l.wait(id, 60*time.Second), api.OutcomePass)
	l.wantUnleasedLines("Admin's job", "hedy queued job "+id+" on sim-mac without a Lease.")
	if !strings.Contains(l.logs.String(), "sim-mac: @hedy queued job "+id+" on sim-mac without a Lease") {
		t.Errorf("labd's log does not keep Admin's job without a Lease:\n%s", l.logs.String())
	}

	l.leaseAs(admin, 0)
	code, id, body = l.submitAs(admin.Token, spec)
	if code != http.StatusOK {
		t.Fatalf("Admin's job under her own Lease: %d %s", code, body)
	}
	l.expect(l.wait(id, 60*time.Second), api.OutcomePass)
	l.wantUnleasedLines("Admin's job under her own Lease", l.unleasedLines()[:1]...)
}

// lab exec by Admin on a free Mac is in the Exec record marked as run
// without a Lease, and in one line to the Lab group; under her own Lease it
// is an ordinary line.
func TestAdminsExecOnAFreeMacIsRecordedAsWithoutALease(t *testing.T) {
	l := newLab(t, true)
	l.baseline()
	admin := l.admin()
	if r, body := l.execAs(admin, "uname -r"); r.StatusCode != http.StatusOK || !strings.Contains(body, "sim ran: uname -r") {
		t.Fatalf("Admin's lab exec on a free Mac: %s %s", r.Status, body)
	}
	l.leaseAs(admin, 0)
	if r, body := l.execAs(admin, "id"); r.StatusCode != http.StatusOK {
		t.Fatalf("Admin's lab exec under her own Lease: %s %s", r.Status, body)
	}
	got := execLines(t, l.s, l.name)
	if len(got) != 2 || got[0].Handle != harnessAdmin || !got[0].WithoutLease || got[1].WithoutLease {
		t.Fatalf("the Exec record: %+v", got)
	}
	if !strings.Contains(got[0].Line(), "without a Lease") || strings.Contains(got[1].Line(), "without a Lease") {
		t.Errorf("the Exec record's lines: %q, %q", got[0].Line(), got[1].Line())
	}
	l.wantUnleasedLines("Admin's lab exec", "hedy ran lab exec on sim-mac without a Lease.")
}

// The live screen and the journal are their Lease holder's, or Admin's on a
// free Mac, who is told once to the Lab group as her watch begins. The
// serial console answers as before: gone, for everyone.
func TestWatchingAMacNeedsItsLeaseAndAdminsWatchIsToldOnce(t *testing.T) {
	l := newLab(t, true)
	l.baseline()
	admin := l.admin()
	watch := func(token string) []int {
		t.Helper()
		shot, _ := l.as(token, "POST", "/api/devices/sim-mac/screenshot", nil)
		logs, _ := l.as(token, "GET", "/api/devices/sim-mac/logs?source=kernel&lines=10", nil)
		return []int{shot.StatusCode, logs.StatusCode}
	}
	if got := watch(harnessToken); got[0] != http.StatusConflict || got[1] != http.StatusConflict {
		t.Fatalf("a Maintainer watching a Mac they do not hold: %v", got)
	}
	r, body := l.as(harnessToken, "GET", "/api/devices/sim-mac/logs?source=kernel&lines=10", nil)
	if !strings.Contains(body, "`lab lease sim-mac`") {
		t.Errorf("the refusal does not say how to take a Lease: %s %s", r.Status, body)
	}
	for _, token := range []string{harnessToken, admin.Token} {
		if r, _ := l.as(token, "GET", "/api/devices/sim-mac/serial", nil); r.StatusCode != http.StatusGone {
			t.Errorf("the serial console: %s", r.Status)
		}
	}
	l.wantUnleasedLines("refusals")

	for range 2 {
		if got := watch(admin.Token); got[0] != http.StatusOK || got[1] != http.StatusOK {
			t.Fatalf("Admin watching a free Mac: %v", got)
		}
	}
	l.wantUnleasedLines("Admin's watch", "hedy is watching sim-mac without a Lease.")

	l.leased()
	if got := watch(admin.Token); got[0] != http.StatusConflict || got[1] != http.StatusConflict {
		t.Fatalf("Admin watching under another person's Lease: %v", got)
	}
	if got := watch(harnessToken); got[0] != http.StatusOK || got[1] != http.StatusOK {
		t.Fatalf("the Lease holder watching: %v", got)
	}
	l.wantUnleasedLines("the Lease holder's watch", "hedy is watching sim-mac without a Lease.")

	// A Lease came between: Admin's next watch is a new one.
	l.giveBack()
	if got := watch(admin.Token); got[0] != http.StatusOK || got[1] != http.StatusOK {
		t.Fatalf("Admin watching the free Mac again: %v", got)
	}
	l.wantUnleasedLines("Admin's watch after a Lease", "hedy is watching sim-mac without a Lease.", "hedy is watching sim-mac without a Lease.")
}

// Admin is bound as everyone is: never under another person's Lease, and on
// a Volunteer's Mac by its Access level and its Availability window.
func TestAdminIsBoundByAnothersLeaseAndAVolunteersLevelAndWindow(t *testing.T) {
	l, clock, _ := windowLab(t, labConfig{})
	admin := l.admin()
	script := l.alScriptJob("7.2-admin", "echo admin", false)
	if code, _, body := l.submitAs(admin.Token, script); code/100 != 4 || !strings.Contains(body, "Availability window is closed") {
		t.Fatalf("Admin's job outside the Volunteer's window: %d %s", code, body)
	}
	l.addWindow(weekly(clock.Now().Add(-time.Minute), 6*time.Hour))
	if code, _, body := l.submitAs(admin.Token, script); code/100 != 4 || !strings.Contains(body, "Access level") {
		t.Fatalf("Admin's script above the Volunteer's Access level: %d %s", code, body)
	}
	l.leased()
	if code, _, body := l.submitAs(admin.Token, api.JobSpec{Kernel: l.artifact("krel=7.2-admin behavior=ok")}); code != http.StatusConflict || !strings.Contains(body, "leased by ada@laptop (ada)") {
		t.Fatalf("Admin's job under another person's Lease: %d %s", code, body)
	}
	l.wantUnleasedLines("refusals")
}

// No baseline, no Lease: any Maintainer may run the first baseline of a
// Lab-owned Mac that has none, without a Lease; it is logged and posted to the
// Lab group with their handle. Once it passes, the Mac takes a Lease, and any
// later baseline needs the person's own Lease. An M team member who is not a
// Maintainer stays refused.
func TestAMaintainerRunsTheFirstBaselineOfALabOwnedMacWithoutALease(t *testing.T) {
	l := newLab(t, true)
	l.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	grace := l.addMaintainer("", "grace")
	l.removeMaintainer("grace")
	if err := l.s.store.setMark(testAccount("grace"), "m_team", true); err != nil {
		t.Fatal(err)
	}

	if r, body := l.as(harnessToken, "POST", "/api/devices/sim-mac/lease", api.LeaseRequest{Holder: "ada@laptop"}); r.StatusCode != http.StatusConflict || !strings.Contains(body, "takes no Lease") {
		t.Fatalf("a Lease on a Mac with no baseline: %s %s", r.Status, body)
	}
	if code, _, body := l.submitAs(grace.Token, api.JobSpec{Baseline: true}); code != http.StatusForbidden {
		t.Fatalf("an M team member's first baseline: %d %s", code, body)
	}
	l.wantUnleasedLines("refusals")

	code, id, body := l.submitAs(harnessToken, api.JobSpec{Baseline: true})
	if code != http.StatusOK {
		t.Fatalf("a Maintainer's first baseline: %d %s", code, body)
	}
	j := l.wait(id, 60*time.Second)
	l.expect(j, api.OutcomePass)
	if !j.WithoutLease {
		t.Errorf("the first baseline job was not marked WithoutLease")
	}
	l.wantUnleasedLines("a Maintainer's first baseline", "ada queued job "+id+" on sim-mac without a Lease.")
	if !strings.Contains(l.logs.String(), "sim-mac: @ada queued job "+id+" on sim-mac without a Lease") {
		t.Errorf("labd's log does not keep a Maintainer's first baseline without a Lease:\n%s", l.logs.String())
	}

	// Now the Mac has a baseline: it takes a Lease, and a later baseline
	// without one is refused.
	l.leased()
	l.giveBack()
	if code, _, body := l.submitAs(harnessToken, api.JobSpec{Baseline: true}); code != http.StatusForbidden || !strings.Contains(body, "@ada needs their own Lease on sim-mac for jobs: `lab lease sim-mac`") {
		t.Fatalf("a Maintainer's later baseline without a Lease: %d %s", code, body)
	}
	l.wantUnleasedLines("later baseline refusal", "ada queued job "+id+" on sim-mac without a Lease.")
}

// Only a plain first baseline of a Lab-owned Mac opens up: exec, other jobs
// (including baseline combined with scripts, kernels, crash, Mesa, source,
// recovery policy or installed runs), boot, resets, promotion, sign-in,
// watching, agent-update, and a Volunteer's Mac's first baseline stay refused.
func TestNothingElseOpensUpOnAnUnbaselinedLabOwnedMac(t *testing.T) {
	l := sightLab(t, labConfig{})
	l.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	v := l.s.dev("sim-mac")
	ada := actorFor(Person{AccountID: testAccount(harnessMaintainer), Handle: harnessMaintainer, Maintainer: true})

	scriptSHA := l.artifact("#!/bin/sh\necho hi\n")
	kernelSHA := l.artifact("krel=7.2-sneaky behavior=ok")
	mesaSHA := l.artifact("mesa")
	vkSHA := l.artifact("vulkan")
	for _, helper := range []string{mesa.GLProbeSHA, mesa.VKProbeSHA} {
		if err := os.WriteFile(l.s.artifactPath(helper), []byte("helper"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	v.mu.Lock()
	v.d.Facts.MesaStaged, v.d.Facts.GUIUser, v.d.Facts.AgentVersion = true, "tester", "99.0.0"
	v.mu.Unlock()

	const wantHint = "sim-mac has not passed its baseline yet, so it takes no Lease: run its first baseline first (`lab baseline sim-mac`)"
	const wantPlainHint = "sim-mac has not passed its baseline yet, so it takes no Lease: run its first baseline first, without extra flags or overrides (`lab baseline sim-mac`)"
	checkHint := func(what string, code int, body string, wantCode int) {
		t.Helper()
		if code != wantCode || !strings.Contains(body, wantHint) || strings.Contains(body, "Admin's to run") {
			t.Errorf("%s: got %d %q, want %d containing %q", what, code, body, wantCode, wantHint)
		}
	}
	checkPlainHint := func(what string, code int, body string, wantCode int) {
		t.Helper()
		if code != wantCode || !strings.Contains(body, wantPlainHint) || strings.Contains(body, "Admin's to run") {
			t.Errorf("%s: got %d %q, want %d containing %q", what, code, body, wantCode, wantPlainHint)
		}
	}

	// lab exec
	r, body := l.as(harnessToken, "POST", "/api/devices/sim-mac/exec", api.ExecArgs{Command: "id"})
	checkHint("lab exec", r.StatusCode, body, http.StatusConflict)

	// Non-baseline jobs and sneaky Baseline:true + extra job fields
	mesaSpec := &api.MesaSpec{Mode: api.MesaStaged, Packages: []api.MesaPackage{
		{Name: "mesa-aurora", SHA256: mesaSHA}, {Name: "vulkan-aurora", SHA256: vkSHA},
	}}
	for name, spec := range map[string]api.JobSpec{
		"normal kernel job":        {Kernel: kernelSHA},
		"crash test":               {Crash: "panic"},
		"recovery policy job":      {RecoveryMode: api.RecoveryNetworkOnly},
		"baseline + script":        {Baseline: true, Tests: []api.TestSpec{{Name: "t", Script: scriptSHA}}},
		"baseline + kernel":        {Baseline: true, Kernel: kernelSHA},
		"baseline + crash":         {Baseline: true, Crash: "panic"},
		"baseline + mesa":          {Baseline: true, Mesa: mesaSpec},
		"baseline + source":        {Baseline: true, Source: "https://github.com/omacom/linux-aurora"},
		"baseline + recovery_mode": {Baseline: true, RecoveryMode: api.RecoveryNetworkOnly},
		"baseline + cmdline":       {Baseline: true, Cmdline: "debug"},
		"baseline + verbose boot":  {Baseline: true, VerboseBoot: true},
		"baseline + publish":       {Baseline: true, Publish: true},
		"baseline + omt_allow":     {Baseline: true, OMTAllow: []string{"gpu.vulkan"}},
		"baseline + bench":         {Baseline: true, Tests: []api.TestSpec{{Name: omtTest, Builtin: omtTest, Bench: &api.BenchRun{}}}},
	} {
		code, _, body := l.submitAs(harnessToken, spec)
		if spec.Baseline {
			checkPlainHint(name, code, body, http.StatusForbidden)
		} else {
			checkHint(name, code, body, http.StatusForbidden)
		}
	}

	// Mesa endpoint
	r, body = l.as(harnessToken, "POST", "/api/mesa/jobs", api.JobSpec{Device: "sim-mac", Mesa: mesaSpec})
	checkHint("mesa endpoint", r.StatusCode, body, http.StatusForbidden)

	// Installed run (with and without Baseline: true)
	if code, _, body := l.submitAs(harnessToken, api.JobSpec{InstalledManifest: sha256Hex("manifest")}); code != http.StatusConflict || !strings.Contains(body, "has not passed a baseline yet") {
		t.Errorf("installed run: got %d %q, want 409", code, body)
	}
	if code, _, body := l.submitAs(harnessToken, api.JobSpec{Baseline: true, InstalledManifest: sha256Hex("manifest")}); code != http.StatusBadRequest {
		t.Errorf("baseline + installed run: got %d %q, want 400", code, body)
	}

	// Boot flow
	if err := l.s.may(ada, v, toBoot); err == nil || !strings.Contains(err.Error(), wantHint) {
		t.Errorf("toBoot: got %v, want %q", err, wantHint)
	}

	// Hard reset (not Needs hands) and Proving reset
	r, body = l.as(harnessToken, "POST", "/api/devices/sim-mac/reset", nil)
	checkHint("hard reset", r.StatusCode, body, http.StatusForbidden)
	r, body = l.as(harnessToken, "POST", "/api/devices/sim-mac/reset?prove=left", nil)
	checkHint("proving reset", r.StatusCode, body, http.StatusForbidden)

	// Promotion
	r, body = l.as(harnessToken, "POST", "/api/installed/9.9/promote", map[string]any{"device": "sim-mac", "job": "j1", "confirm": true})
	checkHint("promote", r.StatusCode, body, http.StatusForbidden)

	// lab sign-in
	if err := l.s.may(ada, v, toSignIn); err == nil || !strings.Contains(err.Error(), wantHint) {
		t.Errorf("toSignIn: got %v, want %q", err, wantHint)
	}

	// Watching: screenshot, live journal, live stream
	r, body = l.as(harnessToken, "POST", "/api/devices/sim-mac/screenshot", nil)
	checkHint("screenshot", r.StatusCode, body, http.StatusConflict)
	r, body = l.as(harnessToken, "GET", "/api/devices/sim-mac/logs?source=kernel&lines=10", nil)
	checkHint("logs", r.StatusCode, body, http.StatusConflict)
	if err := l.s.may(ada, v, toStreamLive); err == nil || !strings.Contains(err.Error(), wantHint) {
		t.Errorf("toStreamLive: got %v, want %q", err, wantHint)
	}

	// Agent update
	r, body = l.as(harnessToken, "POST", "/api/devices/sim-mac/agent-update", nil)
	if r.StatusCode != http.StatusForbidden {
		t.Errorf("agent-update: got %d %q, want 403", r.StatusCode, body)
	}

	l.wantUnleasedLines("nothing opened up")

	// A Volunteer's Mac with no baseline is unchanged: refused for Maintainer.
	vl := newLabWith(t, labConfig{volunteer: true})
	vl.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	if code, _, body := vl.submitAs(harnessToken, api.JobSpec{Baseline: true}); code != http.StatusForbidden || !strings.Contains(body, "the lab runs its first baseline") {
		t.Errorf("Volunteer's Mac first baseline by Maintainer: %d %s", code, body)
	}
}

// A Maintainer's first baseline is checked both when queued and when it
// starts: it starts when the Mac comes ready still needing a baseline, and is
// cancelled if the Mac gained a baseline or the person lost Maintainer before
// start.
func TestAMaintainersFirstBaselineQueuedThenStartedAndCancelledIfBaselinedOrDemoted(t *testing.T) {
	// Case 1: queued while the Mac is held, then starts and passes.
	l := newLab(t, true)
	l.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	v := l.s.dev("sim-mac")
	proceed := make(chan struct{})
	reached := make(chan struct{}, 1)
	v.mu.Lock()
	v.beforeSend = func() {
		select {
		case reached <- struct{}{}:
		default:
		}
		<-proceed
	}
	v.mu.Unlock()

	code, id, body := l.submitAs(harnessToken, api.JobSpec{Baseline: true})
	if code != http.StatusOK {
		t.Fatalf("queueing first baseline: %d %s", code, body)
	}
	<-reached
	close(proceed)
	l.expect(l.wait(id, 60*time.Second), api.OutcomePass)

	// Case 2: queued while KnownGood == "", then KnownGood is set before start -> cancelled at startsLocked.
	l2 := newLab(t, true)
	l2.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	v2 := l2.s.dev("sim-mac")
	v2.mu.Lock()
	v2.beforeSend = func() {
		v2.mu.Lock()
		v2.d.KnownGood = "7.2.0-already-baselined"
		v2.mu.Unlock()
	}
	v2.mu.Unlock()
	code, id2, body := l2.submitAs(harnessToken, api.JobSpec{Baseline: true})
	if code != http.StatusOK {
		t.Fatalf("queueing first baseline (case 2): %d %s", code, body)
	}
	j2 := l2.wait(id2, 30*time.Second)
	if j2.Outcome != api.OutcomeCanceled || !strings.Contains(j2.Summary, "holds no Lease on sim-mac") {
		t.Fatalf("first baseline whose Mac gained a baseline before start: %s %q", j2.Outcome, j2.Summary)
	}

	// Case 3: queued by a Maintainer who is demoted before start -> cancelled at startsLocked.
	l3 := newLab(t, true)
	l3.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	v3 := l3.s.dev("sim-mac")
	bob := l3.addMaintainer("", "bob")
	v3.mu.Lock()
	v3.beforeSend = func() {
		if err := l3.s.setMaintainer(testAccount("bob"), false); err != nil {
			t.Errorf("demoting bob: %v", err)
		}
	}
	v3.mu.Unlock()
	code, id3, body := l3.submitAs(bob.Token, api.JobSpec{Baseline: true})
	if code != http.StatusOK {
		t.Fatalf("queueing first baseline (case 3): %d %s", code, body)
	}
	j3 := l3.wait(id3, 30*time.Second)
	if j3.Outcome != api.OutcomeCanceled || !strings.Contains(j3.Summary, "holds no Lease on sim-mac") {
		t.Fatalf("first baseline whose Maintainer was demoted before start: %s %q", j3.Outcome, j3.Summary)
	}
}

// After a failed first baseline, the Mac still has no baseline, so a
// Maintainer is offered Retry on the job's page and can retry it (via Retry
// or a new submission) without a Lease. Once a retry passes, Retry is no
// longer offered or accepted without a Lease.
func TestAMaintainerCanRetryAFailedFirstBaselineWithoutALease(t *testing.T) {
	l := newLab(t, true)
	l.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	bob := l.addMaintainer("", "bob")
	l.addMaintainer("", "grace")
	l.removeMaintainer("grace")
	if err := l.s.store.setMark(testAccount("grace"), "m_team", true); err != nil {
		t.Fatal(err)
	}

	l.sim.SetKnownGoodHook(func(string) error { return errors.New("boom") })
	code, failedID, body := l.submitAs(harnessToken, api.JobSpec{Baseline: true})
	if code != http.StatusOK {
		t.Fatalf("first baseline submit: %d %s", code, body)
	}
	failed := l.wait(failedID, 60*time.Second)
	if failed.Outcome == api.OutcomePass {
		t.Fatalf("expected failed first baseline, got pass")
	}
	if d := l.s.dev("sim-mac").snapshot(); d.KnownGood != "" {
		t.Fatalf("failed first baseline set KnownGood=%q", d.KnownGood)
	}

	adaActor := actorFor(Person{AccountID: testAccount(harnessMaintainer), Handle: harnessMaintainer, Maintainer: true})
	graceActor := actorFor(Person{AccountID: testAccount("grace"), Handle: "grace", MTeam: true})
	if offers := l.s.jobOffers(adaActor, failed); !offers.Retry {
		t.Fatalf("Maintainer was not offered Retry on a failed first baseline: %+v", offers)
	}
	if offers := l.s.jobOffers(graceActor, failed); offers.Retry {
		t.Fatalf("M team member was offered Retry on a failed first baseline: %+v", offers)
	}

	// Clear the fault and let another Maintainer retry the failed first baseline.
	l.sim.SetKnownGoodHook(nil)
	r, retryBody := l.as(bob.Token, "POST", "/api/jobs/"+failedID+"/retry", nil)
	if r.StatusCode != http.StatusOK {
		t.Fatalf("Maintainer retrying failed first baseline: %s %s", r.Status, retryBody)
	}
	var retried api.Job
	if err := json.Unmarshal([]byte(retryBody), &retried); err != nil {
		t.Fatalf("decoding retried job: %v (%s)", err, retryBody)
	}
	passed := l.wait(retried.ID, 60*time.Second)
	l.expect(passed, api.OutcomePass)
	l.wantUnleasedLines("failed first baseline + retry",
		"ada queued job "+failedID+" on sim-mac without a Lease.",
		"bob queued job "+retried.ID+" on sim-mac without a Lease.",
	)

	// Once passed, Retry without a Lease is neither offered nor accepted.
	if offers := l.s.jobOffers(adaActor, passed); offers.Retry {
		t.Fatalf("Maintainer was still offered Retry without a Lease after baseline passed: %+v", offers)
	}
	if r, body := l.as(harnessToken, "POST", "/api/jobs/"+passed.ID+"/retry", nil); r.StatusCode != http.StatusForbidden {
		t.Fatalf("retrying a passed baseline without a Lease: %s %s", r.Status, body)
	}
}

// When a later baseline after a kernel update clears KnownGood under a Lease
// (rerecordKnownGood) and fails, the Lease still fences other Maintainers
// while held; once that Lease ends, KnownGood is empty and any Maintainer may
// re-baseline the free Lab-owned Mac without a Lease.
func TestAMaintainerCanRebaselineAfterFailedLaterBaselineClearsKnownGood(t *testing.T) {
	const updated = "7.2.11-good"
	l := newLab(t, true)
	l.baseline()
	bob := l.addMaintainer("", "bob")

	l.sim.SetDefaultKernel(updated)
	l.sim.Reboot()
	l.waitDevice(func(d api.Device) bool { return d.Kernel == updated && d.State == api.StateReady })

	l.leased()
	l.sim.SetKnownGoodHook(func(string) error { return nil })
	code, failedID, body := l.submitAs(harnessToken, api.JobSpec{Baseline: true})
	if code != http.StatusOK {
		t.Fatalf("later baseline under Lease: %d %s", code, body)
	}
	failed := l.wait(failedID, 60*time.Second)
	l.expect(failed, api.OutcomeInfra)
	if d := l.s.dev("sim-mac").snapshot(); d.KnownGood != "" {
		t.Fatalf("expected KnownGood cleared after failed rerecordKnownGood baseline, got %q", d.KnownGood)
	}

	// While ada's Lease is still held, bob is still fenced even though KnownGood == "".
	if code, _, body := l.submitAs(bob.Token, api.JobSpec{Baseline: true}); code != http.StatusConflict || !strings.Contains(body, "leased by ada") {
		t.Fatalf("bob's baseline while ada holds Lease with empty KnownGood: %d %s", code, body)
	}

	// Once ada's Lease ends, bob can run a plain baseline without a Lease.
	l.giveBack()
	l.sim.SetKnownGoodHook(nil)
	l.waitDevice(func(d api.Device) bool { return d.Kernel == updated && d.BootID != "" })
	code, recoveryID, body := l.submitAs(bob.Token, api.JobSpec{Baseline: true})
	if code != http.StatusOK {
		t.Fatalf("bob's recovery baseline without a Lease: %d %s", code, body)
	}
	passed := l.wait(recoveryID, 60*time.Second)
	l.expect(passed, api.OutcomePass)
	if !passed.WithoutLease {
		t.Errorf("recovery baseline was not marked WithoutLease")
	}
	if d := l.s.dev("sim-mac").snapshot(); d.KnownGood != updated {
		t.Fatalf("recovery baseline recorded KnownGood=%q, want %q", d.KnownGood, updated)
	}
	l.wantUnleasedLines("recovery baseline after cleared KnownGood",
		"bob queued job "+recoveryID+" on sim-mac without a Lease.")
}

// Two Maintainers submitting a first baseline at the same time: exactly one
// is queued, the other is told a first baseline is already in progress, and
// only one unleased line is posted.
func TestTwoMaintainersSubmittingFirstBaselineAtOnce(t *testing.T) {
	l := newLab(t, true)
	l.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	v := l.s.dev("sim-mac")
	bob := l.addMaintainer("", "bob")

	proceed := make(chan struct{})
	v.mu.Lock()
	v.beforeSend = func() { <-proceed }
	v.mu.Unlock()

	type res struct {
		who  string
		code int
		id   string
		body string
	}
	start := make(chan struct{})
	out := make([]res, 2)
	var wg sync.WaitGroup
	for i, m := range []struct{ who, token string }{{harnessMaintainer, harnessToken}, {"bob", bob.Token}} {
		wg.Add(1)
		go func(i int, who, token string) {
			defer wg.Done()
			<-start
			code, id, body := l.submitAs(token, api.JobSpec{Baseline: true})
			out[i] = res{who, code, id, body}
		}(i, m.who, m.token)
	}
	close(start)
	wg.Wait()

	var okRes, dupRes res
	for _, r := range out {
		switch r.code {
		case http.StatusOK:
			okRes = r
		case http.StatusConflict:
			dupRes = r
		default:
			t.Fatalf("unexpected status from %s: %d %s", r.who, r.code, r.body)
		}
	}
	if okRes.id == "" || dupRes.code != http.StatusConflict {
		t.Fatalf("want one 200 and one 409, got %+v", out)
	}
	if !strings.Contains(dupRes.body, "already has job "+okRes.id+" in progress") {
		t.Fatalf("second Maintainer's refusal: %q, want mention of %s", dupRes.body, okRes.id)
	}
	l.wantUnleasedLines("one unleased line for two concurrent first baselines",
		okRes.who+" queued job "+okRes.id+" on sim-mac without a Lease.")

	close(proceed)
	l.expect(l.wait(okRes.id, 60*time.Second), api.OutcomePass)
}

// termsWait still blocks a Maintainer's first baseline. Uses a server with no
// live check-in loop so decideTerms cannot clear the manually set defensive
// guard on a Lab-owned Mac.
func TestFirstBaselineRespectsTermsWait(t *testing.T) {
	l := rolesLab(t, func(c *Config) { c.AliveWindow, c.OfflineAfter = time.Hour, time.Hour })
	v := l.lrMac("desk-mac", "j313", func(d *api.Device) { d.KnownGood = "" })
	v.mu.Lock()
	v.termsWait = true
	v.mu.Unlock()

	ravi := actorFor(Person{AccountID: maintainerID, Handle: "ravi", Maintainer: true})
	var unleased bool
	err := l.s.may(ravi, v, toTakeJob(&api.JobSpec{Device: "desk-mac", Baseline: true}).noting(&unleased))
	if statusOf(err) != http.StatusConflict || err == nil || !strings.Contains(err.Error(), termsWaitingLine("desk-mac")) {
		t.Fatalf("first baseline during termsWait: %d %v", statusOf(err), err)
	}
	if unleased {
		t.Fatalf("termsWait refusal marked unleased")
	}
}

// Every field of api.JobSpec and api.TestSpec must be explicitly classified
// as allowed or refused by isPlainBaseline. Adding a field to either struct
// breaks this test until isPlainBaseline and this table account for it.
func TestIsPlainBaselineClassifiesEverySpecField(t *testing.T) {
	allowedJob := map[string]bool{
		"Device":         true,
		"Holder":         true,
		"Baseline":       true,
		"BootTimeoutSec": true,
		"Tests":          true,
	}
	refusedJob := map[string]bool{
		"RecoveryTransaction": true,
		"RecoveryMode":        true,
		"Kernel":              true,
		"Source":              true,
		"Config":              true,
		"Build":               true,
		"Cmdline":             true,
		"CmdlineBase":         true,
		"CmdlineStrip":        true,
		"VerboseBoot":         true,
		"Crash":               true,
		"Publish":             true,
		"OMTAllow":            true,
		"InstalledManifest":   true,
		"Mesa":                true,
		"MacOS":               true,
		"Compare":             true,
		"Performance":         true,
	}
	allowedTest := map[string]bool{
		"Name":         true,
		"Builtin":      true,
		"TimeoutSec":   true,
		"GUI":          true,
		"SkipOnScreen": true,
	}
	refusedTest := map[string]bool{
		"Script":          true,
		"RequireWatchdog": true,
		"Identity":        true,
		"Payload":         true,
		"Bench":           true,
	}

	nonZero := func(ft reflect.Type) reflect.Value {
		switch ft.Kind() {
		case reflect.String:
			return reflect.ValueOf("x").Convert(ft)
		case reflect.Bool:
			return reflect.ValueOf(true).Convert(ft)
		case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
			v := reflect.New(ft).Elem()
			v.SetInt(1)
			return v
		case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
			v := reflect.New(ft).Elem()
			v.SetUint(1)
			return v
		case reflect.Slice:
			return reflect.MakeSlice(ft, 1, 1)
		case reflect.Pointer:
			return reflect.New(ft.Elem())
		default:
			t.Fatalf("unsupported field kind %s (%s); extend nonZero in this test", ft.Kind(), ft)
			return reflect.Value{}
		}
	}

	jt := reflect.TypeOf(api.JobSpec{})
	for i := range jt.NumField() {
		f := jt.Field(i)
		switch {
		case allowedJob[f.Name]:
			spec := api.JobSpec{Device: "sim-mac", Holder: "ada", Baseline: true, BootTimeoutSec: 300, Tests: []api.TestSpec{omtSpec()}}
			if !isPlainBaseline(&spec) {
				t.Errorf("plain baseline with allowed field %s rejected", f.Name)
			}
		case refusedJob[f.Name]:
			spec := api.JobSpec{Device: "sim-mac", Baseline: true}
			reflect.ValueOf(&spec).Elem().Field(i).Set(nonZero(f.Type))
			if isPlainBaseline(&spec) {
				t.Errorf("isPlainBaseline accepted JobSpec.%s without a Lease", f.Name)
			}
		default:
			t.Errorf("api.JobSpec.%s is not classified in TestIsPlainBaselineClassifiesEverySpecField", f.Name)
		}
	}
	for name := range allowedJob {
		if _, ok := jt.FieldByName(name); !ok {
			t.Errorf("stale allowedJob entry %s", name)
		}
	}
	for name := range refusedJob {
		if _, ok := jt.FieldByName(name); !ok {
			t.Errorf("stale refusedJob entry %s", name)
		}
	}

	tt := reflect.TypeOf(api.TestSpec{})
	for i := range tt.NumField() {
		f := tt.Field(i)
		switch {
		case allowedTest[f.Name]:
			ts := api.TestSpec{Name: omtTest, Builtin: omtTest, TimeoutSec: 900, GUI: true, SkipOnScreen: true}
			if !isPlainBaseline(&api.JobSpec{Device: "sim-mac", Baseline: true, Tests: []api.TestSpec{ts}}) {
				t.Errorf("plain baseline with allowed TestSpec.%s rejected", f.Name)
			}
		case refusedTest[f.Name]:
			ts := api.TestSpec{Name: omtTest, Builtin: omtTest}
			reflect.ValueOf(&ts).Elem().Field(i).Set(nonZero(f.Type))
			if isPlainBaseline(&api.JobSpec{Device: "sim-mac", Baseline: true, Tests: []api.TestSpec{ts}}) {
				t.Errorf("isPlainBaseline accepted TestSpec.%s without a Lease", f.Name)
			}
		default:
			t.Errorf("api.TestSpec.%s is not classified in TestIsPlainBaselineClassifiesEverySpecField", f.Name)
		}
	}
	for name := range allowedTest {
		if _, ok := tt.FieldByName(name); !ok {
			t.Errorf("stale allowedTest entry %s", name)
		}
	}
	for name := range refusedTest {
		if _, ok := tt.FieldByName(name); !ok {
			t.Errorf("stale refusedTest entry %s", name)
		}
	}
	if isPlainBaseline(&api.JobSpec{Device: "sim-mac", Baseline: true, Tests: []api.TestSpec{{Name: "x", Builtin: "other"}}}) {
		t.Errorf("isPlainBaseline accepted non-omt builtin test")
	}
}

// labd started on the live data as the old rule left it: a person's queued
// job with no Lease is cancelled at its start, saying to take a Lease and
// submit again, Admin's too, as none was taken without a Lease under this
// rule; the lab's own runs.
func TestALabdStartedOnJobsTakenUnderTheOldRuleCancelsAPersonsWithoutALease(t *testing.T) {
	l := rolesLab(t, func(c *Config) { c.AliveWindow, c.OfflineAfter = time.Hour, time.Hour })
	v := l.lrMac("desk-mac", "j313", nil)
	l.signedIn(ownerID)
	stopLabd(t, l.s)
	idleAfterStop(t, l.s)

	now := l.s.now()
	queued := func(id string, account int64, maintainer string) {
		t.Helper()
		j := &api.Job{ID: id, Spec: api.JobSpec{Device: "desk-mac"}, DeviceID: v.snapshot().ID,
			AccountID: account, Maintainer: maintainer, State: api.JobQueued, Created: now, Updated: now,
			Events: []api.JobEvent{{Time: now, Msg: "queued"}}}
		if err := l.s.store.saveJob(j); err != nil {
			t.Fatal(err)
		}
	}
	queued("j-ravi", maintainerID, "ravi")
	queued("j-owner", ownerID, "owner")
	queued("j-lab", 0, "")

	again := restartLabd(t, l.s)
	for id, handle := range map[string]string{"j-ravi": "ravi", "j-owner": "owner"} {
		for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(20 * time.Millisecond) {
			j, _ := again.store.job(id)
			if j.State == api.JobDone {
				if j.Outcome != api.OutcomeCanceled || !strings.Contains(j.Summary, "@"+handle+" holds no Lease on desk-mac: take one (`lab lease desk-mac`) and submit the job again") {
					t.Fatalf("%s's job: %s %q", handle, j.Outcome, j.Summary)
				}
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("%s's job with no Lease is still %s", handle, j.State)
			}
		}
	}
	time.Sleep(time.Second)
	if j, _ := again.store.job("j-lab"); j.State == api.JobDone {
		t.Errorf("the lab's own job ended: %s %q", j.Outcome, j.Summary)
	}
}

// Admin's job taken under her own Lease is hers under that Lease: once the
// Lease is gone it does not start, as a Maintainer's does not.
func TestAdminsJobTakenUnderHerLeaseDoesNotStartOnceItEnds(t *testing.T) {
	l := newLab(t, true)
	l.baseline()
	admin := l.admin()
	l.leaseAs(admin, 0)
	l.sim.Sleep()
	l.waitDevice(func(api.Device) bool { return !l.s.view(l.s.dev(l.name)).Alive })
	code, id, body := l.submitAs(admin.Token, api.JobSpec{Kernel: l.artifact("krel=7.2-held behavior=ok")})
	if code != http.StatusOK {
		t.Fatalf("Admin's job under her Lease: %d %s", code, body)
	}
	v := l.s.dev(l.name)
	v.mu.Lock()
	v.d.Lease = nil // ended as a window's end ends it, which leaves queued jobs to their start
	v.mu.Unlock()
	l.sim.Wake()
	l.wantCanceled(id, "@hedy holds no Lease on sim-mac: take one (`lab lease sim-mac`) and submit the job again")
	l.wantUnleasedLines("a job taken under a Lease")
}

// acceptedOlderTerms has v accepted under terms older than the shipped ones
// and holds it as labd does. The accepted terms change under v.mu, where
// each check-in's decision reads them, so a check-in under way cannot undo
// the wait.
func acceptedOlderTerms(s *Server, v *dev) {
	v.mu.Lock()
	v.d.TermsSHA256 = "older-terms-sha"
	v.mu.Unlock()
	s.decideTerms(v)
}

// A Volunteer's Mac waiting for its Volunteer to accept changed terms takes
// nothing, from Admin either. The wait is the Mac's accepted terms being
// older than the shipped ones: each check-in decides it again, so a flag set
// by hand would not outlast the next one.
func TestAdminDoesNotActOnAMacWaitingForTheTerms(t *testing.T) {
	l, clock, _ := windowLab(t, labConfig{})
	l.addWindow(weekly(clock.Now().Add(-time.Minute), 6*time.Hour))
	acceptedOlderTerms(l.s, l.s.dev(l.name))
	at := l.s.now()
	l.waitDevice(func(d api.Device) bool { return d.LastSeen.After(at) })
	if r, body := l.execAs(l.admin(), "id"); r.StatusCode != http.StatusConflict || body != termsWaitingLine(l.name)+"\n" {
		t.Fatalf("Admin's lab exec on a Mac waiting for the terms: %s %q", r.Status, body)
	}
	l.wantUnleasedLines("a refusal")
}

// The Needs hands exception is a Hard reset's: a Proving reset of a Mac in
// Needs hands asks the Maintainer's own Lease.
func TestAProvingResetOfAMacInNeedsHandsAsksTheLease(t *testing.T) {
	l := sightLab(t, labConfig{})
	l.baseline()
	v := l.s.dev(l.name)
	v.mu.Lock()
	v.d.State = api.StateNeedsHands
	v.mu.Unlock()
	if r, body := l.resetAs(harnessToken, l.name, "left"); r.StatusCode != http.StatusForbidden || !strings.Contains(body, "@ada needs their own Lease on sim-mac for a reset: `lab lease sim-mac`") {
		t.Fatalf("a Maintainer's Proving reset of a Mac in Needs hands: %s %s", r.Status, body)
	}
	l.wantResets("no reset")
}

// Admin's exec without a Lease is asked again as it goes to the Mac: a
// Limit its Volunteer set after it was taken holds it back, the answer says
// why, and the Exec record has it refused.
func TestAdminsExecIsHeldBackByALimitSetBeforeItReachesTheMac(t *testing.T) {
	var l *lab
	held := &heldCheckins{then: func(v *dev) {
		if err := l.s.limitMac(v, l.vera()); err != nil {
			t.Error(err)
		}
	}}
	c := labConfig{lender: veraID, wrap: held.wrap(&l)}
	l, _ = windowEndLab(t, c)
	l.mustVolunteer("access", "full")
	l.waitDevice(func(d api.Device) bool { return d.AccessLevel == api.AccessFull })
	var reached atomic.Int32
	l.sim.OnExec = func(string) (string, bool) {
		reached.Add(1)
		return "", true
	}
	var r *http.Response
	var body string
	held.during(func() { r, body = l.execAs(l.admin(), "id") })
	if !held.ran.Load() {
		t.Fatalf("the Limit was not set while the command waited for the Mac: %s %s", r.Status, body)
	}
	if r.StatusCode != http.StatusConflict || !strings.Contains(body, "limited to Access level Qualification") || !strings.Contains(body, "was not sent") || strings.Contains(body, "Lease on") {
		t.Fatalf("Admin's lab exec limited before it reached the Mac: %s %s", r.Status, body)
	}
	if n := reached.Load(); n != 0 {
		t.Errorf("%d commands reached the Mac after its Limit", n)
	}
	got := execLines(t, l.s, l.name)
	if len(got) != 1 || got[0].State != api.ExecRefused || !strings.Contains(got[0].Why, "limited to Access level Qualification") {
		t.Fatalf("the Exec record of an exec limited before it reached the Mac: %+v", got)
	}
	l.wantUnleasedLines("an exec held back")
}

// A Mac that comes to wait for the terms before Admin's exec without a
// Lease is queued says so, not that a Lease ended, and the Exec record has
// it refused.
func TestAdminsExecRefusedAsItIsQueuedSaysWhy(t *testing.T) {
	l, clock, _ := windowLab(t, labConfig{})
	w := weekly(clock.Now().Add(-time.Minute), 6*time.Hour)
	l.addWindow(w)
	l.mustVolunteer("access", "full")
	l.waitDevice(func(d api.Device) bool { return d.AccessLevel == api.AccessFull })
	v := l.s.dev(l.name)
	l.s.execRecorded = func() { acceptedOlderTerms(l.s, v) }
	r, body := l.execAs(l.admin(), "id")
	l.s.execRecorded = nil
	if r.StatusCode != http.StatusConflict || !strings.Contains(body, termsWaitingLine(l.name)) || strings.Contains(body, "Lease on") {
		t.Fatalf("Admin's lab exec on a Mac that came to wait for the terms: %s %s", r.Status, body)
	}
	got := execLines(t, l.s, l.name)
	if len(got) != 1 || got[0].State != api.ExecRefused || !strings.Contains(got[0].Why, termsWaitingLine(l.name)) {
		t.Fatalf("the Exec record: %+v", got)
	}
	l.wantUnleasedLines("a refused exec")
}

// A Volunteer who is also on the M team watches their own Mac as its
// Volunteer: while another person holds it inside its Availability window,
// its live journal is theirs to read, with no Lease of their own.
func TestAVolunteerOnTheMTeamWatchesTheirOwnMacWithoutALease(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("vol-air", "j313", lrVolunteers(api.AccessFull, l.s.now().Add(2*time.Hour)))
	l.lrLend("vol-air", lrLinus)
	linus, grace := l.lrMember(lrLinus), l.lrMember(lrGrace)
	grace.mustLease("vol-air", "grace@laptop", 0)
	page := linus.macPage("vol-air", "live")
	var data macPageData
	decodeAnswer(t, page, &data)
	if data.Live == nil || !data.Live.ViewOnly || data.Live.NotNow != "" {
		t.Fatal(page)
	}
	p, err := l.s.person(lrLinus)
	if err != nil {
		t.Fatal(err)
	}
	who, v := actor{Person: p, as: callerAs(p)}, l.s.dev("vol-air")
	if err := l.s.may(who, v, toWatch); err != nil {
		t.Errorf("watching their own Mac: %v", err)
	}
	if err := l.s.may(who, v, toSeeScreens); err != nil {
		t.Errorf("their own Mac's kept screens: %v", err)
	}
	if err := l.s.may(who, v, toStreamLive); err != nil {
		t.Errorf("their own Mac's live stream: %v", err)
	}
	if err := l.s.may(who, v, toCapture); err == nil {
		t.Error("a new screen of their own Mac under another person's Lease was let through")
	}
	// A Maintainer who lends the Mac takes no new screen of it under
	// another person's Lease either.
	l.lrMaintainer()
	l.lrLend("vol-air", maintainerID)
	ravi, err := l.s.person(maintainerID)
	if err != nil {
		t.Fatal(err)
	}
	if err := l.s.may(actor{Person: ravi, as: callerAs(ravi)}, v, toCapture); err == nil {
		t.Error("a Maintainer's new screen of the Mac they lend, under another person's Lease, was let through")
	}
	l.lrLend("vol-air", lrLinus)
	// Outside its window, the window's rule holds for its Volunteer too,
	// on the stream as well.
	v.mu.Lock()
	v.d.Window = nil
	v.mu.Unlock()
	if err := l.s.may(who, v, toWatch); err == nil || !strings.Contains(err.Error(), "inside its Availability window") {
		t.Errorf("watching their own Mac outside its window: %v", err)
	}
	if err := l.s.may(who, v, toStreamLive); err == nil {
		t.Error("their own Mac's live stream outside its window was let through")
	}
}

// heldCheckins stands between labd and the Mac. During ask, its check-ins
// do not hold for a command: each waits for one to be queued, and then
// runs once before labd hands it over.
type heldCheckins struct {
	up, ran atomic.Bool
	through atomic.Int32 // check-ins let through, not yet answered
	then    func(v *dev)
}

func (h *heldCheckins) wrap(l **lab) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/api/agent/checkin" {
				next.ServeHTTP(w, r)
				return
			}
			if h.up.Load() {
				r.URL.RawQuery = ""
				v := (*l).s.dev((*l).name)
				queued := false
				for end := time.Now().Add(5 * time.Second); !queued && time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
					v.mu.Lock()
					queued = len(v.pending) > 0
					v.mu.Unlock()
				}
				if queued && h.ran.CompareAndSwap(false, true) {
					h.then(v)
				}
				next.ServeHTTP(w, r)
				return
			}
			h.through.Add(1)
			defer h.through.Add(-1)
			next.ServeHTTP(w, r)
		})
	}
}

func (h *heldCheckins) during(ask func()) {
	h.ran.Store(false)
	h.up.Store(true)
	// A check-in let through before ends first: labd holds one for its
	// Interval, and it would hand the Mac what is queued meanwhile.
	for end := time.Now().Add(5 * time.Second); h.through.Load() > 0 && time.Now().Before(end); time.Sleep(time.Millisecond) {
	}
	ask()
	h.up.Store(false)
}

// A new screen asked for under a Lease that ends before the capture
// reaches the Mac is not taken, and none is returned.
func TestACaptureIsNotTakenOnceItsLeaseEnded(t *testing.T) {
	var l *lab
	held := &heldCheckins{then: func(v *dev) {
		if r, body := l.as(harnessToken, "DELETE", "/api/devices/"+l.name+"/lease", nil); r.StatusCode != 200 {
			t.Errorf("ada releasing: %s %s", r.Status, body)
		}
	}}
	c := labConfig{wrap: held.wrap(&l)}
	c.steadyHeartbeat() // labd hears nothing from the Mac while its check-ins are held
	l = newLabWith(t, c)
	l.baseline()
	l.leaseAs(harnessAda, 0)
	var r *http.Response
	var body string
	held.during(func() {
		r, body = l.as(harnessToken, "POST", "/api/devices/"+l.name+"/screenshot", nil)
	})
	if !held.ran.Load() {
		t.Fatalf("the Lease did not end while the capture waited for the Mac: %s %s", r.Status, body)
	}
	if r.StatusCode != http.StatusConflict || strings.Contains(body, `"name"`) {
		t.Fatalf("a capture whose Lease ended before it reached the Mac: %s %s", r.Status, body)
	}
	if kept := l.s.screens(l.name); len(kept) != 0 {
		t.Errorf("the Mac took a screen after the Lease ended: %+v", kept)
	}
}

// A Proving reset is asked again for as long as it waits its turn at the
// controller: Admin's, without a Lease, is not sent once another person
// takes the Mac meanwhile.
func TestAProvingResetWaitingAtTheControllerIsNotSentOnceTheMacIsLeased(t *testing.T) {
	l := sightLab(t, labConfig{})
	l.baseline()
	max := l.addMac("m2-max")
	l.oob.plug(portMiddle, max, "", productM2Max)
	l.sight()
	v := l.s.dev("m2-max")
	v.mu.Lock()
	v.d.KnownGood = "7.1.12-known-good"
	v.mu.Unlock()
	// Another port's tool run holds the controller's one lock.
	probing, release := l.oob.holdProbes(t)
	probed := make(chan error, 1)
	go func() { _, err := l.oob.client.Probe(context.Background(), portLeft); probed <- err }()
	<-probing
	answer := make(chan string, 1)
	go func() { r, body := l.adminReset("m2-max", "middle"); answer <- r.Status + " " + body }()
	for end := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
		l.oob.mu.Lock()
		asked := l.oob.resetsAsked
		l.oob.mu.Unlock()
		if asked > 0 {
			break
		}
		if time.Now().After(end) {
			t.Fatal("the Proving reset never reached the controller")
		}
	}
	time.Sleep(200 * time.Millisecond) // past labd's own look, at the controller's lock
	if _, err := l.s.takeLease(v, Person{AccountID: 4242, Handle: "grace", MTeam: true}, "grace@laptop", 0, nil); err != nil {
		t.Fatal(err)
	}
	time.Sleep(1500 * time.Millisecond)
	release()
	if err := <-probed; err != nil {
		t.Fatal(err)
	}
	if got := <-answer; !strings.Contains(got, "409") || !strings.Contains(got, "leased by grace@laptop") {
		t.Fatalf("Admin's Proving reset of a Mac leased while it waited: %s", got)
	}
	time.Sleep(300 * time.Millisecond)
	l.wantResets("the Mac was leased before the Proving reset's turn")
}

// A Promotion holds the Mac until it ends: nobody takes a Lease on it
// meanwhile, and the Lease is asked again as the Mac is handed the
// known-good to record, so a Promotion whose Lease ended is not sent.
func TestAPromotionHoldsTheMacAndIsNotSentOnceItsLeaseEnded(t *testing.T) {
	var l *lab
	held := &heldCheckins{}
	c := labConfig{wrap: held.wrap(&l)}
	c.steadyHeartbeat() // labd hears nothing from the Mac while its check-ins are held
	l, msha, _ := installedLabWith(t, c, nil)
	j := l.runHeld(api.JobSpec{InstalledManifest: msha, Holder: "tester"})
	l.expect(j, api.OutcomePass)
	v := l.s.dev("sim-mac")
	kg := v.snapshot().KnownGood
	promote := func(token string) (*http.Response, string) {
		return l.as(token, "POST", "/api/installed/9.9/promote", map[string]any{"device": "sim-mac", "job": j.ID, "confirm": true})
	}

	// ada's Promotion, whose Lease she gives back before the Mac is handed
	// the known-good.
	held.then = func(*dev) {
		if r, body := l.as(harnessToken, "DELETE", "/api/devices/sim-mac/lease", nil); r.StatusCode != 200 {
			t.Errorf("ada releasing: %s %s", r.Status, body)
		}
	}
	var r *http.Response
	var body string
	held.during(func() { r, body = promote(harnessToken) })
	if !held.ran.Load() {
		t.Fatalf("the Lease did not end while the Promotion waited for the Mac: %s %s", r.Status, body)
	}
	if r.StatusCode != http.StatusConflict || !strings.Contains(body, "was not sent") || strings.Contains(body, "it may have") {
		t.Fatalf("a Promotion whose Lease ended before it reached the Mac: %s %s", r.Status, body)
	}
	if got := v.snapshot().KnownGood; got != kg || l.sim.RecordedKnownGood == tKrel {
		t.Fatalf("a Promotion not sent moved the known-good: labd %s, the Mac %s", got, l.sim.RecordedKnownGood)
	}

	// Admin's, on the free Mac: grace takes no Lease while it is made.
	var taken error
	held.then = func(v *dev) {
		_, taken = l.s.takeLease(v, Person{AccountID: 4242, Handle: "grace", MTeam: true}, "grace@laptop", 0, nil)
	}
	held.during(func() { r, body = promote(l.admin().Token) })
	if !held.ran.Load() || r.StatusCode != http.StatusOK || v.snapshot().KnownGood != tKrel {
		t.Fatalf("Admin's Promotion of the free Mac: %s %s", r.Status, body)
	}
	if taken == nil || !strings.Contains(taken.Error(), "Promotion") {
		t.Fatalf("a Lease taken while Admin's Promotion was made: %v", taken)
	}
	if lease := v.snapshot().Lease; lease != nil {
		t.Fatalf("the Mac was leased during the Promotion: %+v", lease)
	}
}
