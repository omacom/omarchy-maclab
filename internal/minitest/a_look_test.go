package minitest

import (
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
// than one caller: on Linux, in CI. It runs many rounds: one as
// TestOneCallerTakesOverAnEndedHold runs it, one whose callers say when
// they took the hold and when they ended, and one with each caller's steps
// written down. It says what the callers of a round did when more than one
// of them took the hold. It goes once it has said so.
func TestALookAtTheTakeOverOnLinux(t *testing.T) {
	shell := "/bin/bash"
	if s := os.Getenv("LOOK_SHELL"); s != "" {
		shell = s
	} else if runtime.GOOS != "linux" {
		t.Skip("the take-over has been won twice on Linux only")
	}
	m := newMini(t)
	hold := m.path("usr/local/lab/auto-deploy.hold")
	lib := filepath.Join(m.tree, "scripts", "mini", "lib.sh")
	traces := filepath.Join(filepath.Dir(m.root), "traces")
	sh := func(script string) string {
		cmd := exec.Command("/bin/bash", "-c", script)
		cmd.Env = m.env
		out, _ := cmd.CombinedOutput()
		return string(out)
	}
	facts := sh(`type -a ln rm mkdir rmdir readlink find sleep kill 2>&1; bash --version | head -1; ln --version | head -1; find --version | head -1; ulimit -a; echo "pid_max $(cat /proc/sys/kernel/pid_max)"; echo "load $(cat /proc/loadavg)"; echo "/tmp is $(stat -f -c %T /tmp)"; uname -r; nproc; free -m`)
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
	rounds, callers := 300, 12
	if os.Getenv("LOOK_FORCE") != "" {
		rounds = 2
	}
	bad := 0
	for round := 0; round < rounds && bad < 3; round++ {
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
				out, err := cmd.CombinedOutput()
				mu.Lock()
				defer mu.Unlock()
				said = append(said, fmt.Sprintf("%s(%v)", out, err))
				if strings.Contains(string(out), "took") {
					took++
				}
			}()
		}
		wg.Wait()
		if took == 1 && os.Getenv("LOOK_FORCE") == "" {
			continue
		}
		bad++
		var b strings.Builder
		fmt.Fprintf(&b, "round %d (%s), %.2f s: %d callers took the hold\n", round, kind, time.Since(began).Seconds(), took)
		sort.Strings(said)
		for _, s := range said {
			fmt.Fprintf(&b, "  caller: %s\n", strings.ReplaceAll(strings.TrimSpace(s), "\n", " | "))
		}
		link, err := os.Readlink(hold)
		fmt.Fprintf(&b, "  the hold is now %q (%v)\n", link, err)
		fmt.Fprintf(&b, "%s", sh(`ls -la --time-style=full-iso "$LAB_SYSROOT/usr/local/lab" "$LAB_SYSROOT/var/run" 2>&1; echo "load $(cat /proc/loadavg)"; dmesg 2>/dev/null | tail -5`))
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
	if bad > 0 {
		t.Fatalf("the take-over was won by more than one caller in %d of the rounds run; this machine:\n%s", bad, facts)
	}
}
