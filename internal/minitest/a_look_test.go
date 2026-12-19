package minitest

import (
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

// A look at the take-over of an ended hold where it has been won by more
// than one caller: on Linux, in CI, while the other suites run. It runs
// rounds for some minutes: one as TestOneCallerTakesOverAnEndedHold runs
// it, one whose callers say when they took the hold and when they ended,
// and one with each caller's steps written down. Beside the callers it
// watches whose the hold is. It says what happened in a round that more
// than one caller won, and always ends by saying what this machine is. It
// goes once it has said so.
func TestALookAtTheTakeOverOnLinux(t *testing.T) {
	shell := "/bin/bash"
	if s := os.Getenv("LOOK_SHELL"); s != "" {
		shell = s
	} else if runtime.GOOS != "linux" {
		t.Skip("the take-over has been won twice on Linux only")
	}
	m := newMini(t)
	hold := m.path("usr/local/lab/auto-deploy.hold")
	takeover := m.path("var/run/lab-auto-deploy.takeover")
	lib := filepath.Join(m.tree, "scripts", "mini", "lib.sh")
	traces := filepath.Join(filepath.Dir(m.root), "traces")
	sh := func(script string) string {
		cmd := exec.Command("/bin/bash", "-c", script)
		cmd.Env = m.env
		out, _ := cmd.CombinedOutput()
		return string(out)
	}
	pressure := `echo "load $(cat /proc/loadavg 2>&1)"; for f in cpu memory io; do echo "pressure $f: $(head -1 /proc/pressure/$f 2>&1)"; done; grep -E 'MemAvailable|SwapFree' /proc/meminfo 2>&1 | tr -s ' \n' ' '; echo; echo "tasks of this account: $(ps -eLo user= 2>/dev/null | grep -c "^$(id -un)")"; g="/sys/fs/cgroup$(sed -n 's/^0:://p' /proc/self/cgroup 2>/dev/null)"; while [[ $g == /sys/fs/cgroup* ]]; do for f in pids.current pids.max pids.events memory.events; do [[ ! -r $g/$f ]] || echo "$g/$f: $(tr '\n' ' ' < "$g/$f")"; done; g="${g%/*}"; done`
	facts := func() string {
		return sh(`type -a ln rm mkdir rmdir readlink find sleep kill 2>&1; bash --version | head -1; ln --version | head -1; find --version | head -1; ulimit -a; echo "pid_max $(cat /proc/sys/kernel/pid_max 2>&1), threads-max $(cat /proc/sys/kernel/threads-max 2>&1)"; echo "/tmp is $(stat -f -c %T /tmp 2>&1)"; uname -r; nproc; free -m 2>&1; ` + pressure + `; dmesg 2>&1 | tail -8`)
	}
	asTheTest := `. "$1"; if hold_auto_deploy; then echo took; sleep 1; fi`
	script := `
. "$1"
if [[ -n ${TRACE:-} ]]; then
  exec 9>"$TRACE.$$"
  BASH_XTRACEFD=9
  PS4='+ $EPOCHREALTIME $BASHPID '
  set -x
fi
if hold_auto_deploy; then
  set +x
  echo "took $$ at $EPOCHREALTIME"
  sleep "$2"
  echo "ended $$ at $EPOCHREALTIME"
else
  set +x
  echo "not $$ at $EPOCHREALTIME"
fi`
	callers := 12
	length := 4 * time.Minute
	if s := os.Getenv("LOOK_FOR"); s != "" {
		d, err := time.ParseDuration(s)
		if err != nil {
			t.Fatal(err)
		}
		length = d
	}
	started := time.Now()
	rounds, bad := 0, 0
	for ; time.Since(started) < length && bad < 4; rounds++ {
		round := rounds
		kind := []string{"as the test runs it", "its callers say when", "steps written down"}[round%3]
		traced := round%3 == 2
		os.RemoveAll(traces)
		if err := os.MkdirAll(traces, 0o755); err != nil {
			t.Fatal(err)
		}
		os.Remove(hold)
		if err := os.MkdirAll(filepath.Dir(hold), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink("999999", hold); err != nil {
			t.Fatal(err)
		}
		env := m.env
		if traced {
			env = append(append([]string{}, m.env...), "TRACE="+filepath.Join(traces, "t"))
		}
		began := time.Now()
		at := func() string { return fmt.Sprintf("%8.4f", time.Since(began).Seconds()) }

		// Whose the hold is, and whether the take-over's folder is there, each time either changes.
		var seen []string
		stop, stopped := make(chan struct{}), make(chan struct{})
		go func() {
			defer close(stopped)
			last := ""
			for {
				link, err := os.Readlink(hold)
				if err != nil {
					link = "none"
				}
				folder := "no folder"
				if _, err := os.Lstat(takeover); err == nil {
					folder = "folder"
				}
				if now := link + ", " + folder; now != last {
					seen = append(seen, at()+" the hold is "+now)
					last = now
				}
				select {
				case <-stop:
					return
				default:
					time.Sleep(50 * time.Microsecond)
				}
			}
		}()

		var wg sync.WaitGroup
		var mu sync.Mutex
		var said []string
		took := 0
		for i := 0; i < callers; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				cmd := exec.Command(shell, "-c", script, "hold", lib, "0.5")
				if round%3 == 0 {
					cmd = exec.Command(shell, "-c", asTheTest, "hold", lib)
				}
				cmd.Env = env
				var out bytes.Buffer
				cmd.Stdout, cmd.Stderr = &out, &out
				from := at()
				if err := cmd.Start(); err != nil {
					mu.Lock()
					said = append(said, from+" did not start: "+err.Error())
					mu.Unlock()
					return
				}
				pid := cmd.Process.Pid
				err := cmd.Wait()
				to := at()
				mu.Lock()
				defer mu.Unlock()
				said = append(said, fmt.Sprintf("%s to %s pid %d (%v, %v): %s", from, to, pid, cmd.ProcessState, err, strings.ReplaceAll(strings.TrimSpace(out.String()), "\n", " | ")))
				if strings.Contains(out.String(), "took") {
					took++
				}
			}()
		}
		wg.Wait()
		close(stop)
		<-stopped
		if took == 1 && os.Getenv("LOOK_FORCE") == "" {
			continue
		}
		bad++
		var b strings.Builder
		fmt.Fprintf(&b, "round %d (%s), %.0f s into the look, %.2f s long: %d callers took the hold\n", round, kind, began.Sub(started).Seconds(), time.Since(began).Seconds(), took)
		sort.Strings(said)
		for _, s := range said {
			fmt.Fprintf(&b, "  caller %s\n", s)
		}
		for _, s := range seen {
			fmt.Fprintf(&b, "  %s\n", s)
		}
		fmt.Fprintf(&b, "%s", sh(`ls -la --time-style=full-iso "$LAB_SYSROOT/usr/local/lab" "$LAB_SYSROOT/var/run" 2>&1; `+pressure))
		if traced {
			var lines []string
			files, _ := filepath.Glob(filepath.Join(traces, "t.*"))
			for _, f := range files {
				for _, l := range strings.Split(strings.TrimSpace(read(t, f)), "\n") {
					// "++ 1766000000.123456 4242 command": the time leads once the +s go.
					lines = append(lines, strings.TrimLeft(l, "+ ")+"   ["+filepath.Ext(f)[1:]+"]")
				}
			}
			sort.Strings(lines)
			for _, l := range lines {
				fmt.Fprintf(&b, "  %s\n", strings.ReplaceAll(l, filepath.Dir(m.root), ""))
			}
		}
		t.Log(b.String())
	}
	t.Fatalf("the take-over was won by more than one caller in %d of %d rounds, over %.0f s; this machine:\n%s", bad, rounds, time.Since(started).Seconds(), facts())
}
