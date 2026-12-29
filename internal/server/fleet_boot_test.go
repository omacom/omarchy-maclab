package server

import (
	"encoding/json"
	"io"
	"log"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

const fleetRunnerSecret = "mos_test_fleet"
const fleetSession = "0123456789abcdef0123456789abcdef"

func fleetLab(t *testing.T) (*passLab, *dev) {
	t.Helper()
	l := newPassLab(t)
	v := l.lrMac("desk", "j314s", func(d *api.Device) {
		d.BootID = "om-1"
		d.Lease = &api.Lease{Holder: "ravi", AccountID: maintainerID, Expires: l.s.now().Add(time.Hour)}
	})
	if err := l.s.macOS().enrolSecret("desk", "d-desk", fleetRunnerSecret); err != nil {
		t.Fatal(err)
	}
	return l, v
}

func (l *passLab) pulse(mode, boot string) api.FleetRestart {
	l.t.Helper()
	e, _ := l.s.macOS().runnerFor("desk", "d-desk")
	revision := e.FleetRevision
	if e.FleetMode != mode {
		revision++
	}
	b, _ := json.Marshal(api.FleetHeartbeat{Mode: mode, Boot: boot, Revision: revision})
	w := l.asMac("POST", "/api/macos/runner/heartbeat", fleetRunnerSecret, string(b))
	if w.Code != 200 {
		l.t.Fatalf("heartbeat: %d %s", w.Code, w.Body)
	}
	return decodeInto[api.FleetRestart](l.t, w.Body.String())
}

func (l *passLab) fleetPin(v *dev) globePlace {
	l.t.Helper()
	who, err := l.s.person(maintainerID)
	if err != nil {
		l.t.Fatal(err)
	}
	return *l.s.globeOf(who, v, l.s.view(v), macRow{})
}

func (l *passLab) requestBoot(body *fleetBootBody, want int) {
	l.t.Helper()
	b, _ := json.Marshal(body)
	w := l.withPass(l.key, maintainerID, "POST", "/api/macs/desk/boot", string(b))
	if w.Code != want {
		l.t.Fatalf("Fleet restart: %d %s", w.Code, w.Body)
	}
}

func TestFleetPresenceIsSeparateFromAgent(t *testing.T) {
	l, v := fleetLab(t)
	if w := l.asMac("POST", "/api/macos/runner/heartbeat", "mos_invalid", "{}"); w.Code != 401 {
		t.Fatal(w.Code)
	}
	l.pulse("presence", "")
	if g := l.fleetPin(v); g.MacOSSeen != l.s.now().UnixMilli() || g.Online || g.Restart != nil {
		t.Fatalf("first macOS check-in: %+v", g)
	}
	last := v.snapshot().LastSeen
	l.clock.Advance(time.Minute)
	l.pulse("presence", "")
	if g := l.fleetPin(v); g.MacOSSeen != l.s.now().UnixMilli() || g.Online || g.Restart != nil {
		t.Fatalf("presence: %+v", g)
	}
	if !v.snapshot().LastSeen.Equal(last) {
		t.Fatal("macOS touched agent time")
	}
	l.clock.Advance(fleetFresh)
	if g := l.fleetPin(v); g.MacOSSeen != 0 || g.Online {
		t.Fatalf("stale: %+v", g)
	}
	v.mu.Lock()
	guarded := v.macOSGuardedLocked()
	v.mu.Unlock()
	if !guarded {
		t.Fatal("automatic reset of a sleeping Mac was possible")
	}
	l.pulse("switch", fleetSession)
	if l.fleetPin(v).Restart == nil {
		t.Fatal("no return offered")
	}
	l.pulse("off", "")
	if g := l.fleetPin(v); g.MacOSSeen != 0 || g.Restart != nil {
		t.Fatalf("opt-out: %+v", g)
	}
	l.pulse("switch", fleetSession)
	if err := l.s.macOS().enrolSecret("desk", "d-desk", "mos_new"); err != nil {
		t.Fatal(err)
	}
	if g := l.fleetPin(v); g.MacOSSeen != 0 || g.Restart != nil {
		t.Fatalf("rotated: %+v", g)
	}
}

func TestFleetSleepGuardSurvivesRestartWithoutPresence(t *testing.T) {
	l, _ := fleetLab(t)
	l.clock.Advance(time.Minute)
	l.pulse("switch", fleetSession)
	stopLabd(t, l.s)
	idleAfterStop(t, l.s)
	again := restartLabd(t, l.s)
	v, m := again.dev("desk"), again.macOS()
	v.mu.Lock()
	defer v.mu.Unlock()
	e, ok := m.runnerFor("desk", v.d.ID)
	if !ok || !v.macOSGuardedLocked() || !e.seen.IsZero() || e.session != "" || v.fleetBoot != nil {
		t.Fatal("a sleeping Mac must keep only consent and the reset guard")
	}
	v.omarchySeenLocked(api.Checkin{BootID: "om-2"})
	saved, ok := openMacOSRuns(again.cfg.DataDir).runnerFor("desk", v.d.ID)
	if !ok || saved.FleetMode != "switch" || saved.FleetHold || v.macOSGuardedLocked() {
		t.Fatal("the agent did not clear the reset guard")
	}
}

func TestFleetRestartsBothWays(t *testing.T) {
	l, v := fleetLab(t)
	l.pulse("switch", fleetSession)
	check := func(boot string, results ...api.CommandResult) api.CheckinResponse {
		t.Helper()
		w := l.checkin("dev_desk", api.Checkin{BootID: boot, Kernel: lrKnownGood, FleetBoot: true, Results: results})
		if w.Code != 200 {
			t.Fatalf("agent: %d %s", w.Code, w.Body)
		}
		return decodeInto[api.CheckinResponse](t, w.Body.String())
	}
	check("om-1")
	first := l.fleetPin(v).Restart
	if first == nil || first.Target != "macos" || len(first.Ticket) != 32 {
		t.Fatal("no one-shot offered")
	}
	l.requestBoot(first, 200)
	l.requestBoot(first, 409)
	who, err := l.s.person(maintainerID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := l.s.mayLease(v, who, "ravi"); err == nil {
		t.Fatal("Lease change allowed while restarting")
	}
	deadline := time.Now().Add(3 * time.Second)
	var cmd api.Command
	for time.Now().Before(deadline) {
		if cmds := check("om-1").Commands; len(cmds) > 0 {
			cmd = cmds[0]
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if cmd.Kind != api.CmdFleetMacOS || cmd.JobID != "" {
		t.Fatalf("command %+v", cmd)
	}
	check("om-1", api.CommandResult{ID: cmd.ID, OK: true})
	for _, want := range []int{200, 409} {
		w := l.asMac("POST", "/api/agent/fleet-boot", "dev_desk", string(cmd.Args))
		if w.Code != want {
			t.Fatalf("one-shot confirmation: %d %s", w.Code, w.Body)
		}
	}
	if g := l.fleetPin(v); g.Switching != "macos" || g.Online || g.MacOSSeen != 0 || g.Restart != nil {
		t.Fatalf("in transit to macOS: %+v", g)
	}
	// The last Linux check-in is still fresh. Only the first macOS pulse
	// should be needed for the table, both projections and the return.
	l.clock.Advance(time.Second)
	if !v.alive() {
		t.Fatal("test must exercise overlapping check-ins")
	}
	v.mu.Lock()
	v.dirty = true // pending Linux clean-up after a server restart
	v.mu.Unlock()
	l.pulse("switch", fleetSession)
	g := l.fleetPin(v)
	if _, class := l.s.macState(v, l.s.view(v)); class != "macos" || g.Online || g.MacOSSeen != l.s.now().UnixMilli() {
		t.Fatalf("stale agent masked arrival: class %s, %+v", class, g)
	}
	if _, err := l.s.macOS().queueRun("d-desk", &api.MacOSRun{Mac: "desk", PerfRun: 42}, l.s.now()); err != nil {
		t.Fatal(err)
	}
	if l.fleetPin(v).Restart == nil {
		t.Fatal("future benchmark prevented manual return")
	}
	if g.Restart == nil || g.Restart.Target != "omarchy" || g.Switching != "" {
		t.Fatalf("return: %+v", g)
	}
	encoded, _ := json.Marshal(g)
	if strings.Contains(string(encoded), fleetSession) || strings.Contains(string(encoded), fleetRunnerSecret) {
		t.Fatal("runner details escaped")
	}
	l.requestBoot(first, 409)
	l.requestBoot(g.Restart, 200)
	if g := l.fleetPin(v); g.Switching != "omarchy" || g.Online || g.MacOSSeen != 0 || g.Restart != nil {
		t.Fatalf("in transit to Omarchy: %+v", g)
	}
	if l.pulse("switch", fleetSession).Boot != fleetSession {
		t.Fatal("restart not delivered")
	}
	if l.pulse("switch", fleetSession).Boot != "" {
		t.Fatal("restart replayed")
	}
	check("om-2")
	if g := l.fleetPin(v); g.MacOSSeen != 0 || !g.Online || g.Switching != "" {
		t.Fatalf("return to agent: %+v", g)
	}
	if run := l.s.macOS().run("d-desk"); run == nil || run.State != api.MacOSQueued {
		t.Fatal("restart started the queued benchmark")
	}
}

func TestFleetPendingReturnRechecksConsentAndLease(t *testing.T) {
	for _, reason := range []string{"lost Lease", "job", "timeout", "boot", "consent", "runner", "volunteer"} {
		t.Run(reason, func(t *testing.T) {
			l, v := fleetLab(t)
			l.clock.Advance(time.Minute)
			l.pulse("switch", fleetSession)
			l.requestBoot(l.fleetPin(v).Restart, 200)
			session, mode := fleetSession, "switch"
			v.mu.Lock()
			switch reason {
			case "lost Lease":
				v.d.Lease.AccountID = ownerID
			case "job":
				v.d.ActiveJob = "busy"
			case "boot":
				session = strings.Repeat("a", 32)
			case "consent":
				mode = "presence"
				session = ""
			case "volunteer":
				v.d.Kind = api.KindVolunteer
			}
			v.mu.Unlock()
			if reason == "timeout" {
				l.clock.Advance(fleetPickup)
			}
			if reason == "runner" {
				if _, err := l.s.macOS().revoke("desk", "d-desk"); err != nil {
					t.Fatal(err)
				}
				if w := l.asMac("POST", "/api/macos/runner/heartbeat", fleetRunnerSecret, "{}"); w.Code != 401 {
					t.Fatal(w.Code)
				}
				return
			}
			if l.pulse(mode, session).Boot != "" {
				t.Fatal("unsafe restart")
			}
		})
	}
}

func TestFleetOptOutWinsOverAnOlderHeartbeat(t *testing.T) {
	l, v := fleetLab(t)
	l.pulse("switch", fleetSession)
	// Both display and protection must change immediately.
	if l.fleetPin(v).MacOSSeen == 0 || l.s.may(theLab(labLadder), v, toReset) == nil {
		t.Fatal("an early heartbeat did not fence the recovery ladder")
	}
	l.pulse("off", "")
	if g := l.fleetPin(v); g.Online || g.MacOSSeen != 0 || g.Restart != nil || !v.alive() {
		t.Fatalf("opt-out revived a prior Linux check-in: %+v", g)
	}
	if _, class := l.s.macState(v, l.s.view(v)); class != "offline" {
		t.Fatalf("opt-out left the Mac %s", class)
	}
	b, _ := json.Marshal(api.FleetHeartbeat{Mode: "switch", Boot: fleetSession, Revision: 1})
	if w := l.asMac("POST", "/api/macos/runner/heartbeat", fleetRunnerSecret, string(b)); w.Code != 409 {
		t.Fatalf("old consent restored: %d", w.Code)
	}
	e, _ := l.s.macOS().runnerFor("desk", "d-desk")
	if e.FleetMode != "off" || e.FleetHold {
		t.Fatalf("withdrawal was lost: %s", e.FleetMode)
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if !v.waitingForOmarchyLocked() || v.macOSGuardedLocked() {
		t.Fatal("withdrawal should allow resets but keep queued jobs waiting")
	}
	v.omarchySeenLocked(api.Checkin{BootID: "om-2"})
	if v.waitingForOmarchyLocked() {
		t.Fatal("fresh Omarchy check-in did not unblock work")
	}
}

func TestFleetConfirmationAndPendingWork(t *testing.T) {
	l, v := fleetLab(t)
	l.clock.Advance(time.Minute)
	l.pulse("switch", fleetSession)
	expired := l.fleetPin(v).Restart
	l.clock.Advance(2 * time.Minute)
	l.pulse("switch", fleetSession)
	l.requestBoot(expired, 409)
	v.queue <- "waiting"
	fresh := l.fleetPin(v).Restart
	if fresh == nil || fresh.Target != "omarchy" {
		t.Fatal("queued Linux work prevented return from macOS")
	}
	l.requestBoot(fresh, 200)
	who, err := l.s.person(maintainerID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := l.s.holdForPromotion(actorFor(who), v); err == nil {
		t.Fatal("promotion raced Fleet switch")
	}
	v.mu.Lock()
	allowed := l.s.mayLocked(actorFor(who), v, toSendExec(true)) == nil
	v.mu.Unlock()
	if allowed {
		t.Fatal("exec allowed during Fleet restart")
	}
	if _, err := l.s.atTheMac(v, who); err == nil {
		t.Fatal("benchmark conflicted with restart")
	}
	l.clock.Advance(fleetPickup)
	l.pulse("switch", fleetSession)
	l.requestBoot(fresh, 409)
}

func TestFleetFastArrivalAndPendingRetirement(t *testing.T) {
	l, v := fleetLab(t)
	l.pulse("switch", fleetSession)
	v.mu.Lock()
	why := v.perfIdleLocked(theLab(labPerfRun), time.Hour)
	v.forgotten = true // retirement hasn't committed
	v.mu.Unlock()
	if why != "it is in macOS" {
		t.Fatalf("macOS must hold off scheduled work even before Linux expires: %s", why)
	}
	b, _ := json.Marshal(api.FleetHeartbeat{Mode: "off", Revision: 2})
	withdraw := func() (int, string) {
		w := l.asMac("POST", "/api/macos/runner/heartbeat", fleetRunnerSecret, string(b))
		return w.Code, w.Header().Get("X-Lab-Runner-Revoked")
	}
	code, revoked := withdraw()
	v.mu.Lock()
	v.forgotten = false // retirement rolled back
	v.mu.Unlock()
	if code != 503 || revoked != "" {
		t.Fatalf("temporary retirement: %d %q", code, revoked)
	}
	if _, err := l.s.macOS().revoke("desk", "d-desk"); err != nil {
		t.Fatal(err)
	}
	if code, revoked := withdraw(); code != 401 || revoked != "1" {
		t.Fatalf("final revocation: %d %q", code, revoked)
	}
}

func TestFleetFailedEnrollmentKeepsConsent(t *testing.T) {
	l, _ := fleetLab(t)
	l.pulse("switch", fleetSession)
	m := l.s.macOS()
	// A directory cannot be replaced by the enrollment file.
	badPath := t.TempDir() + "/directory"
	if err := os.Mkdir(badPath, 0700); err != nil {
		t.Fatal(err)
	}
	m.mu.Lock()
	saved := m.path
	m.path = badPath
	m.mu.Unlock()
	err := m.enrolSecret("desk", "d-desk", "mos_replacement")
	m.mu.Lock()
	m.path = saved
	m.mu.Unlock()
	if err == nil {
		t.Fatal("replacement persisted unexpectedly")
	}
	if e, ok := m.runnerOf(fleetRunnerSecret); !ok || e.FleetMode != "switch" {
		t.Fatal("failed replacement lost the old runner")
	}
	w := l.asMac("POST", "/api/macos/runner/heartbeat", "mos_replacement", "{}")
	if w.Code != 401 || w.Header().Get("X-Lab-Runner-Revoked") != "" {
		t.Fatal("failed storage falsely confirmed revocation")
	}
	l.pulse("off", "")
	if e, _ := openMacOSRuns(l.s.cfg.DataDir).runnerOf(fleetRunnerSecret); e.FleetMode != "off" {
		t.Fatal("opt-out didn't persist")
	}
}

func TestFleetUnreadableGuardsStopStartup(t *testing.T) {
	for _, invalid := range []string{"null", `{"enrolled":{`} {
		dir := t.TempDir()
		path := dir + "/macos-runs.json"
		if err := os.WriteFile(path, []byte(invalid), 0600); err != nil {
			t.Fatal(err)
		}
		s, err := New(t.Context(), Config{DataDir: dir}, log.New(io.Discard, "", 0))
		if s != nil || err == nil || !strings.Contains(err.Error(), "macos-runs.json") {
			t.Fatalf("started without reset protection: %v", err)
		}
		if data, err := os.ReadFile(path); err != nil || string(data) != invalid {
			t.Fatal("replaced unreadable state")
		}
	}
}
