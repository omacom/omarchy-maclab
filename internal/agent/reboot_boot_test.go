package agent

import (
	"io"
	"log"
	"testing"
	"time"
)

// A reboot asked of a boot that has ended, as the Sim's lab-agent can hear
// one just as the Sim goes down, does not reboot the boot after it.
func TestARebootOfAnEndedBootLeavesTheNextOneUp(t *testing.T) {
	dir := t.TempDir()
	sim := NewSim(dir)
	a := New(&Config{Server: "http://127.0.0.1:1", Secret: "dev_x", WorkDir: dir}, sim, log.New(io.Discard, "", 0))
	reboots := func() int {
		n := 0
		for _, op := range sim.BootOps() {
			if op == "reboot" {
				n++
			}
		}
		return n
	}
	ended, _, _ := sim.Identity()
	sim.Reboot()
	for start := time.Now(); ; time.Sleep(time.Millisecond) {
		if now, _, _ := sim.Identity(); now != ended && sim.Alive() {
			break
		}
		if time.Since(start) > 5*time.Second {
			t.Fatal("the Sim did not come back")
		}
	}
	a.rebootOn(ended)
	if n := reboots(); n != 1 {
		t.Fatalf("a reboot asked of ended boot %s rebooted the next one: %d reboots", ended, n)
	}
	now, _, _ := sim.Identity()
	a.rebootOn(now)
	if n := reboots(); n != 2 {
		t.Fatalf("a reboot asked of the running boot: %d reboots, want 2", n)
	}
}
