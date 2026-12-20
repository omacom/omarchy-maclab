package macosrunner

import "golang.org/x/sys/unix"

// ended waits until process pid, a child not yet reaped, has ended, without
// reaping it: kqueue tells of its exit the moment it comes. It reports
// false when it cannot tell.
func ended(pid int) bool {
	kq, err := unix.Kqueue()
	if err != nil {
		return false
	}
	defer unix.Close(kq)
	var ev unix.Kevent_t
	unix.SetKevent(&ev, pid, unix.EVFILT_PROC, unix.EV_ADD|unix.EV_ONESHOT)
	ev.Fflags = unix.NOTE_EXIT
	changes, got := []unix.Kevent_t{ev}, make([]unix.Kevent_t, 1)
	for {
		n, err := unix.Kevent(kq, changes, got, nil)
		switch {
		case err == unix.EINTR:
			changes = nil // the watch is in place
		case err == unix.ESRCH:
			return true // it had ended already
		case err != nil:
			return false
		case n == 1 && got[0].Flags&unix.EV_ERROR != 0:
			return got[0].Data == int64(unix.ESRCH)
		case n == 1:
			return true
		}
	}
}
