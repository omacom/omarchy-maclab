package server

import (
	"context"
	"errors"
	"io"
	"log"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// A soft reboot queued for a stuck boot must not reach the fresh boot that
// replaced it: that would reboot a healthy test kernel mid-test.
func TestCommandsStayWithTheirBoot(t *testing.T) {
	s := &Server{cfg: Config{Interval: time.Second}, log: log.New(io.Discard, "", 0), ctx: context.Background()}
	st, err := openStore(t.TempDir() + "/db")
	if err != nil {
		t.Fatal(err)
	}
	s.store = st
	v := newDev(s, api.Device{Name: "m", ID: "d"}, "h")

	v.heartbeat(api.Checkin{BootID: "boot-A"})
	id := v.send(api.CmdReboot, "", nil)

	v.heartbeat(api.Checkin{BootID: "boot-B"}) // the Mac came back on its own
	if resp := v.deliver("boot-B"); len(resp.Commands) != 0 {
		t.Fatalf("boot-B received %v, a command meant for boot-A", resp.Commands)
	}
	v.mu.Lock()
	r, ok := v.results[id]
	v.mu.Unlock()
	if !ok || r.Error != errDeviceLost.Error() {
		t.Fatalf("the stale command should fail as lost, got %+v (present=%v)", r, ok)
	}

	id2 := v.send(api.CmdReboot, "", nil)
	if resp := v.deliver("boot-B"); len(resp.Commands) != 1 || resp.Commands[0].ID != id2 {
		t.Fatalf("a command for boot-B must still be delivered, got %v", resp.Commands)
	}
}

func TestCallCancelReturnsAcceptedResult(t *testing.T) {
	s := &Server{cfg: Config{Interval: time.Second, AliveWindow: time.Minute, QuietGrace: time.Minute}, log: log.New(io.Discard, "", 0), ctx: context.Background()}
	st, err := openStore(t.TempDir() + "/db")
	if err != nil {
		t.Fatal(err)
	}
	s.store = st
	v := newDev(s, api.Device{Name: "m", ID: "d"}, "h")
	v.heartbeat(api.Checkin{BootID: "boot-A"})

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- v.call(ctx, api.CmdBootOnce, "j1", nil, time.Minute, nil)
	}()

	var id string
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if resp := v.deliver("boot-A"); len(resp.Commands) == 1 {
			id = resp.Commands[0].ID
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if id == "" {
		t.Fatal("command was never delivered")
	}

	// Report acceptance and cancel before the waiter wakes up.
	v.mu.Lock()
	delete(v.inflight, id)
	v.results[id] = api.CommandResult{ID: id, OK: true}
	v.mu.Unlock()
	cancel()

	if err := <-done; err != nil {
		t.Fatalf("call returned %v after result was accepted, want nil", err)
	}
	forgotten, wanted := v.report(api.Report{Results: []api.CommandResult{{ID: id, OK: true}}})
	if len(forgotten) != 0 || len(wanted) != 1 || wanted[0] != id {
		t.Fatalf("retry report = (forgotten=%v, wanted=%v), want ([], [%s])", forgotten, wanted, id)
	}
}

func TestCallCancelBeforeResultForgetsAndAnnouncesRunning(t *testing.T) {
	s := &Server{cfg: Config{Interval: time.Second, AliveWindow: time.Minute, QuietGrace: time.Minute}, log: log.New(io.Discard, "", 0), ctx: context.Background()}
	st, err := openStore(t.TempDir() + "/db")
	if err != nil {
		t.Fatal(err)
	}
	s.store = st
	v := newDev(s, api.Device{Name: "m", ID: "d"}, "h")
	v.heartbeat(api.Checkin{BootID: "boot-A"})

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- v.call(ctx, api.CmdBootOnce, "j1", nil, time.Minute, nil)
	}()

	var id string
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if resp := v.deliver("boot-A"); len(resp.Commands) == 1 {
			id = resp.Commands[0].ID
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if id == "" {
		t.Fatal("command was never delivered")
	}

	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("call returned %v, want context.Canceled", err)
	}

	v.mu.Lock()
	hasNew := v.hasNewForgottenLocked([]string{id})
	v.mu.Unlock()
	if !hasNew {
		t.Fatal("hasNewForgottenLocked should report newly forgotten running command")
	}
	got := v.forgottenRunning([]string{id})
	if len(got) != 1 || got[0] != id {
		t.Fatalf("forgottenRunning = %v, want [%s]", got, id)
	}
	v.mu.Lock()
	hasNewAfter := v.hasNewForgottenLocked([]string{id})
	v.mu.Unlock()
	if hasNewAfter {
		t.Fatal("hasNewForgottenLocked should be false after command was announced")
	}

	forgotten, wanted := v.report(api.Report{Results: []api.CommandResult{{ID: id, OK: true}}})
	if len(forgotten) != 1 || forgotten[0] != id || len(wanted) != 0 {
		t.Fatalf("late report = (forgotten=%v, wanted=%v), want ([%s], [])", forgotten, wanted, id)
	}
}

// A late OK may still have a cancellation to carry out after labd replies.
// A check-in that merely omits the command from Running is no proof it did.
func TestForgottenArmHoldsTheMacUntilSettled(t *testing.T) {
	s := &Server{cfg: Config{Interval: time.Second}, log: log.New(io.Discard, "", 0), ctx: context.Background()}
	st, err := openStore(t.TempDir() + "/db")
	if err != nil {
		t.Fatal(err)
	}
	s.store = st
	v := newDev(s, api.Device{Name: "m", ID: "d", KnownGood: "kg"}, "h")
	ci := api.Checkin{BootID: "boot-A", AgentStart: "run-A"}
	v.heartbeat(ci)
	// A canceled command that never left the queue needs no hold.
	v.forget(v.send(api.CmdBootOnce, "", nil))
	if v.bootHold.Command != "" || v.bootHold.Cleanup {
		t.Fatal("an undelivered command held the Mac")
	}
	id := v.send(api.CmdBootOnce, "", nil)
	v.deliver(ci.BootID)
	v.forget(id)
	v.mu.Lock()
	v.bootHold.Cleanup = false // restore's clean-up succeeded
	v.setStateLocked(v.idleStateLocked(), "")
	v.mu.Unlock()
	// Reconstruct labd's in-memory state as after a restart.
	rows, err := s.store.devices()
	if err != nil || len(rows) != 1 {
		t.Fatalf("read back device: %d rows, %v", len(rows), err)
	}
	v = newDev(s, rows[0].d, "h")
	v.bootHold = rows[0].bootHold
	if forgotten, wanted := v.report(api.Report{Results: []api.CommandResult{{ID: id, OK: true}}}); len(forgotten) != 1 || len(wanted) != 0 {
		t.Fatalf("late result: forgotten=%v wanted=%v", forgotten, wanted)
	}
	v.heartbeat(ci)
	if d := v.snapshot(); d.State != api.StateRecovering || v.bootHold.Command != id {
		t.Fatalf("Mac released before the dropped arm settled: %s", d.State)
	}
	ci.BootOnceIdle = true
	v.heartbeat(ci)
	if d := v.snapshot(); d.State != api.StateReady || v.bootHold.Command != "" {
		t.Fatalf("Mac still held after the agent confirmed it was idle: %s", d.State)
	}

	// The other order: the command finished but cleanup hasn't succeeded.
	id = v.send(api.CmdBootOnce, "", nil)
	v.deliver(ci.BootID)
	v.forget(id)
	v.report(api.Report{Results: []api.CommandResult{{ID: id, OK: false}}})
	v.setState(api.StateReady, "")
	if d := v.snapshot(); d.State != api.StateRecovering || !v.bootHold.Cleanup {
		t.Fatalf("Mac released without cleanup: %s", d.State)
	}
	v.heartbeat(api.Checkin{BootID: "boot-B"})
	if d := v.snapshot(); d.State != api.StateReady || v.bootHold.Cleanup {
		t.Fatalf("new boot inherited the previous boot's hold: %s", d.State)
	}
}

// labd stopped after forgetting a delivered arm and before finishing the
// cleanup. Another job can already be waiting when it starts again, so the
// device loop's idle tick alone cannot be responsible for the retry.
func TestForgottenArmRetriesCleanupAfterRestart(t *testing.T) {
	for _, mode := range []string{"idle", "queued", "cancel", "legacy"} {
		t.Run(mode, func(t *testing.T) {
			queued := mode == "queued" || mode == "cancel"
			l := rolesLab(t, func(c *Config) { c.AliveWindow, c.OfflineAfter = time.Hour, time.Hour })
			v := l.lrMac("desk-mac", "j313", nil)
			ci := api.Checkin{BootID: "same-boot", AgentStart: "same-agent", Kernel: lrKnownGood}
			v.heartbeat(ci)
			v.setState(api.StateBusy, "arming")
			arm := v.send(api.CmdBootOnce, "", nil)
			v.deliver(ci.BootID)
			v.forget(arm)
			stopLabd(t, l.s)
			const next = "j-next"
			if queued {
				j := &api.Job{ID: next, Spec: api.JobSpec{Device: "desk-mac"}, DeviceID: v.snapshot().ID,
					State: api.JobQueued, Created: l.s.now(), Updated: l.s.now()}
				if err := l.s.store.saveJob(j); err != nil {
					t.Fatal(err)
				}
			}
			again := restartLabd(t, l.s)
			v = again.dev("desk-mac")
			v.heartbeat(ci)
			if d := v.snapshot(); d.State != api.StateRecovering || d.ActiveJob != "" {
				t.Fatalf("the restarted labd released the Mac: %s %s", d.State, d.ActiveJob)
			}
			if queued {
				jobSaid(t, again, next, "waiting for desk-mac to be ready")
			}
			// An OK result still has an afterAck. Do not race it with cleanup.
			v.report(api.Report{Results: []api.CommandResult{{ID: arm, OK: true}}})
			if mode == "legacy" {
				// An empty Running list does not confirm that afterAck finished.
				v.heartbeat(ci)
				if d := v.snapshot(); d.State != api.StateRecovering || d.ActiveJob != "" {
					t.Fatalf("same agent released the Mac after a late success: %s %s", d.State, d.ActiveJob)
				}
			}
			l.clock.Advance(11 * time.Second)
			if heldWithin(v, next, 150*time.Millisecond) || pendingOf(v, api.CmdCleanup) > 0 {
				t.Fatal("the Mac was used while the forgotten arm could still cancel its one-shot")
			}
			if mode == "legacy" {
				// A new process settles the old command without the idle signal.
				ci.AgentStart = "new-agent"
			} else {
				ci.BootOnceIdle = true
			}
			v.heartbeat(ci)
			for _, ok := range []bool{false, true} {
				for until := time.Now().Add(10 * time.Second); pendingOf(v, api.CmdCleanup) == 0; time.Sleep(25 * time.Millisecond) {
					if time.Now().After(until) {
						t.Fatalf("no cleanup, state %s", v.snapshot().State)
					}
					l.clock.Advance(11 * time.Second)
				}
				if d := v.snapshot(); d.ActiveJob != "" || d.State != api.StateRecovering {
					t.Fatalf("Mac released before successful cleanup: %s %s", d.State, d.ActiveJob)
				}
				sent := v.deliver(ci.BootID)
				if len(sent.Commands) != 1 || sent.Commands[0].Kind != api.CmdCleanup {
					t.Fatalf("unexpected commands: %v", sent.Commands)
				}
				if mode == "cancel" && ok {
					again.cancelJob(next, "")
				}
				v.report(api.Report{Results: []api.CommandResult{{ID: sent.Commands[0].ID, OK: ok}}})
			}
			if mode == "cancel" {
				jobSaid(t, again, next, "done: "+api.OutcomeCanceled)
				if d := v.snapshot(); d.ActiveJob != "" || d.State != api.StateReady || pendingOf(v, api.CmdCleanup) != 0 {
					t.Fatalf("a canceled job started after cleanup: %s %s", d.State, d.ActiveJob)
				}
			} else if queued {
				if !heldWithin(v, next, 10*time.Second) {
					t.Fatal("a queued job did not start after cleanup")
				}
			} else {
				ctx, cancel := context.WithTimeout(again.ctx, 10*time.Second)
				defer cancel()
				if err := v.waitFor(ctx, 0, func() bool { return v.d.State == api.StateReady }); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

// Undoing an interrupted uninstall goes through a different, capped store
// transaction. It cannot bypass or forget the pending boot hold.
func TestForgottenArmSurvivesCappedRejoin(t *testing.T) {
	l := rolesLab(t, nil)
	v := l.lrMac("desk-mac", "j313", func(d *api.Device) {
		lrVolunteers(api.AccessFull, time.Time{})(d)
		d.VolunteerID = maintainerID
	})
	v.heartbeat(api.Checkin{BootID: "same-boot", AgentStart: "same-agent"})
	id := v.send(api.CmdBootOnce, "", nil)
	v.deliver("same-boot")
	v.forget(id)
	v.setState(api.StateLeft, "uninstall")
	if back, err := l.s.rejoinCapped(v, "undo", true); err != nil || !back {
		t.Fatalf("rejoin: %v %v", back, err)
	}
	if d := v.snapshot(); d.State != api.StateRecovering {
		t.Fatalf("rejoin released the Mac: %s", d.State)
	}
	rows, err := l.s.store.devices()
	if err != nil || len(rows) != 1 || rows[0].bootHold.Command != id || !rows[0].bootHold.Cleanup {
		t.Fatalf("rejoin lost the stored boot hold: %v", err)
	}
}
