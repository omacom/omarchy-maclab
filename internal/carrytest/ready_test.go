package carrytest

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestTheReadyReportSaysWhichOfTheNineAreGreen(t *testing.T) {
	records := t.TempDir()
	record := func(name, data string) { write(t, filepath.Join(records, name), data, 0644) }
	ready := func() (string, int) {
		cmd := exec.Command(filepath.Join(repo(t), "scripts", "cutover", "ready"), "--records", records)
		out, err := cmd.CombinedOutput()
		if err != nil && cmd.ProcessState == nil {
			t.Fatal(err)
		}
		return string(out), cmd.ProcessState.ExitCode()
	}
	if out, code := ready(); code != 1 || !strings.Contains(out, "0 of nine items are green") || strings.Count(out, "not green") != 9 {
		t.Fatalf("with no record: exit %d\n%s", code, out)
	}
	for _, name := range []string{"front-door", "restore-drill", "dead-man", "planned-restart", "grid-switch", "rehearsal-import", "lease", "macs-accepted", "release-candidate"} {
		result := "Result: pass\n"
		if name == "front-door" {
			result = "Result: pass, all thirteen\n"
		}
		record("2026-11-10-"+name+".md", "# "+name+"\n\n"+result)
	}
	var oob, hard string
	for i := 1; i <= 14; i++ {
		if i <= 8 {
			oob += fmt.Sprintf("%02d pass 2026-11-10 2026-11-10-out-of-band-%02d.md\n", i, i)
		}
		hard += fmt.Sprintf("%02d pass 2026-11-10 2026-11-10-hardening-%02d.md\n", i, i)
	}
	record("out-of-band.results", oob)
	record("hardening.results", hard)
	record("builder-gate.results", "builder-gate pass 2026-11-10 2026-11-10-builder-gate.md 6\n")
	if out, code := ready(); code != 0 || !strings.Contains(out, "all nine items are green") || strings.Count(out, ": green (") != 9 {
		t.Fatalf("with every record: exit %d\n%s", code, out)
	}
	for _, c := range []struct{ file, text, says string }{
		{"2026-11-11-front-door.md", "Result: 12 of thirteen passed in this run\n", `Ready 1, the Front door's thirteen tests: not green: 2026-11-11-front-door.md says "12 of thirteen`},
		{"2026-11-11-front-door.md", "Result: pass\n", "Ready 1, the Front door's thirteen tests: not green"},
		{"out-of-band.results", "01 pass 2026-11-10 x.md\n02 fail 2026-11-10 y.md\n", "Ready 2, Out-of-band wiring's eight tests: not green: out-of-band.results: 02:fail 03:missing"},
		{"2026-11-11-dead-man.md", "it fired\n", "Ready 3, operations: not green: 2026-11-11-dead-man.md has no Result line"},
		{"2026-11-11-lease.md", "Result: fail\n", "Ready 5, one Lease: not green"},
		{"hardening.results", "", "Ready 8, hardening's fourteen tests: not green: hardening.results: 01:missing"},
		{"builder-gate.results", "builder-gate stopped 2026-11-11 x.md -\n", "Ready 9, the Builder's gate test: not green: builder-gate.results: builder-gate:stopped"},
	} {
		was := read(t, filepath.Join(records, c.file))
		record(c.file, c.text)
		if out, code := ready(); code != 1 || !strings.Contains(out, c.says) || !strings.Contains(out, "8 of nine items are green") {
			t.Errorf("%s as %q: exit %d\n%s", c.file, c.text, code, out)
		}
		if was == "" {
			os.Remove(filepath.Join(records, c.file))
		} else {
			record(c.file, was)
		}
	}
}
