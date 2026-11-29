package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// lab exec --with: the files go to the Mac for that one exec, checked by
// sha256, and the Exec record names them.

func TestLabExecWithSendsFilesForThatExecOnly(t *testing.T) {
	wallClock(t)
	l := newLab(t, true)
	l.baseline()
	ada := testMaintainer{Name: harnessMaintainer, Token: harnessToken}
	l.leaseAs(ada, 0)

	content := "stage2 " + strings.Repeat("x", 5000)
	sha := l.artifact(content)
	if s := sha256.Sum256([]byte(content)); hex.EncodeToString(s[:]) != sha {
		t.Fatalf("artifact sha %s", sha)
	}
	var dir string
	l.sim.OnExecArgs = func(a api.ExecArgs) (string, bool) {
		for _, e := range a.Env {
			if v, ok := strings.CutPrefix(e, "LAB_WITH="); ok {
				dir = v
				b, err := os.ReadFile(filepath.Join(v, "s2"))
				if err != nil {
					return "no file: " + err.Error(), true
				}
				return "got " + string(b[:6]), true
			}
		}
		return "", false
	}
	exec := func(a api.ExecArgs) (*http.Response, string) {
		return l.as(ada.Token, "POST", "/api/devices/"+l.name+"/exec", a)
	}

	r, body := exec(api.ExecArgs{Command: `cat "$LAB_WITH/s2"`, With: []api.PayloadFile{{Name: "s2", SHA256: sha}}})
	var res api.ExecResult
	if json.Unmarshal([]byte(body), &res); r.StatusCode != 200 || res.ExitCode != 0 || res.Stdout != "got stage2" {
		t.Fatalf("exec --with: %s %s", r.Status, body)
	}
	if _, err := os.Stat(dir); dir == "" || !os.IsNotExist(err) {
		t.Errorf("$LAB_WITH %q is still there after the command: %v", dir, err)
	}
	if resp, _ := l.agentGet(l.secret, sha, ""); resp.StatusCode != 404 {
		t.Errorf("after the exec the Mac still fetches its file: %s", resp.Status)
	}

	for name, c := range map[string]struct {
		with   []api.PayloadFile
		status int
		saying string
	}{
		"an unknown sha": {[]api.PayloadFile{{Name: "s2", SHA256: strings.Repeat("e", 64)}}, 404, "no artifact eeeeeeee "},
		"a path as name": {[]api.PayloadFile{{Name: "../s2", SHA256: sha}}, 400, "plain file name"},
		"a name twice":   {[]api.PayloadFile{{Name: "s2", SHA256: sha}, {Name: "s2", SHA256: sha}}, 400, "given twice"},
	} {
		if r, body := exec(api.ExecArgs{Command: "id " + name, With: c.with}); r.StatusCode != c.status || !strings.Contains(body, c.saying) {
			t.Errorf("%s: %s %s; want %d saying %q", name, r.Status, body, c.status, c.saying)
		}
	}

	v := l.s.dev(l.name)
	v.mu.Lock()
	v.d.Facts.AgentVersion = "0.12.0"
	v.mu.Unlock()
	if r, body := exec(api.ExecArgs{Command: "id old-agent", With: []api.PayloadFile{{Name: "s2", SHA256: sha}}}); r.StatusCode != 409 || !strings.Contains(body, "needs "+api.ExecWithMinAgent) {
		t.Errorf("an older lab-agent: %s %s", r.Status, body)
	}

	got := execLines(t, l.s, l.name)
	if len(got) == 0 || got[0].State != api.ExecRan || len(got[0].With) != 1 || got[0].With[0] != (api.PayloadFile{Name: "s2", SHA256: sha}) {
		t.Fatalf("the Exec record's first line: %+v", got)
	}
	if line := got[0].Line(); !strings.Contains(line, "(with s2="+sha[:12]+")") {
		t.Errorf("its line: %s", line)
	}
	for _, e := range got[1:] {
		if e.State != api.ExecRefused || len(e.With) == 0 {
			t.Errorf("a refused exec --with in the record: %+v", e)
		}
	}
}
