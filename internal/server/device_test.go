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
