package macosrunner

import (
	"time"

	"golang.org/x/sys/unix"
)

// ended waits until process pid has ended, without reaping it: macOS has no
// waitid WNOWAIT that Go can call, so it looks for the zombie. It reports
// false when it cannot tell.
func ended(pid int) bool {
	const zombie = 5 // SZOMB
	for {
		p, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
		if err != nil || p.Proc.P_pid != int32(pid) {
			return false
		}
		if p.Proc.P_stat == zombie {
			return true
		}
		time.Sleep(10 * time.Millisecond)
	}
}
