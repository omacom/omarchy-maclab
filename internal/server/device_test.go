package server

import (
	"context"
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

// A check-in that a simulated Mac's lab-agent sent from a boot as it went
// down, and that labd handles only after the agent's first check-in from the
// boot after it, is late: the Mac is not back on the boot that ended, and the
// test the next boot runs goes on.
func TestALateCheckinFromABootThatEndedLeavesTheMacOnTheNextBoot(t *testing.T) {
	l := newLab(t, true)
	l.baseline()
	ended := l.s.dev(l.name).snapshot()
	release := l.sim.HoldTests()
	t.Cleanup(release)
	j, _, err := l.s.Submit(api.JobSpec{Device: l.name, Kernel: l.artifact("krel=7.2-late behavior=ok"), Tests: []api.TestSpec{{Name: "long-work", Builtin: "x"}}})
	if err != nil {
		t.Fatal(err)
	}
	l.waitTesting(j.ID, "7.2-late")
	v := l.s.dev(l.name)
	v.mu.Lock()
	run := v.agentStart // the simulated Mac's lab-agent lives through its reboots
	v.mu.Unlock()
	if r, body := l.as(l.secret, "POST", "/api/agent/checkin?wait_ms=0", api.Checkin{BootID: ended.BootID, Kernel: ended.Kernel, AgentStart: run}); r.StatusCode != 200 {
		t.Fatalf("the late check-in: %s %s", r.Status, body)
	}
	if d := v.snapshot(); d.BootID == ended.BootID || d.Kernel != "7.2-late" {
		t.Errorf("after a late check-in of the boot that ended labd has the Mac on %s", d.Kernel)
	}
	release()
	l.expect(l.wait(j.ID, 60*time.Second), api.OutcomePass)
}
