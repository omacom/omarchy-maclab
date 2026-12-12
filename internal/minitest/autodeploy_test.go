package minitest

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

const autoDeployLabel = "org.omarchy-mac.lab.auto-deploy"

// github plays GitHub's answer for the latest Lab release, as it answers a
// caller that does not sign in: an ETag on each 200, 304 to an If-None-Match
// that names it, and 403 once the hour's questions are spent.
type github struct {
	mu       sync.Mutex
	tag      string
	etag     string
	limited  bool
	notJSON  bool
	asked    []string
	answered []int
}

func (g *github) set(f func(g *github)) {
	g.mu.Lock()
	defer g.mu.Unlock()
	f(g)
}

func (g *github) log() ([]string, []int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return append([]string{}, g.asked...), append([]int{}, g.answered...)
}

// autoDeployed is a mini that runs v0.2.22, whose Deploy only writes down
// the version it was asked for, and a GitHub whose latest is v0.2.22.
func autoDeployed(t *testing.T) (*mini, *github) {
	t.Helper()
	need(t, "jq")
	m := newMini(t)
	write(t, m.path("usr/local/lab/builds/v0.2.22/scripts/mini/deploy"), "#!/bin/bash\necho \"deploy $*\" >> \"$STUB_LOG\"\n", 0o755)
	if err := os.Symlink("builds/v0.2.22", m.path("usr/local/lab/current")); err != nil {
		t.Fatal(err)
	}
	g := &github{tag: "v0.2.22", etag: `W/"one"`}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		g.mu.Lock()
		defer g.mu.Unlock()
		g.asked = append(g.asked, r.Header.Get("If-None-Match"))
		status := http.StatusOK
		switch {
		case r.URL.Path != "/repos/omacom/omarchy-maclab/releases/latest":
			status = http.StatusNotFound
		case r.Header.Get("If-None-Match") == g.etag:
			status = http.StatusNotModified
		case g.limited:
			status = http.StatusForbidden
		}
		g.answered = append(g.answered, status)
		switch status {
		case http.StatusNotModified:
			w.Header().Set("ETag", g.etag)
			w.WriteHeader(status)
		case http.StatusForbidden:
			w.Header().Set("X-RateLimit-Limit", "60")
			w.Header().Set("X-RateLimit-Remaining", "0")
			w.Header().Set("X-RateLimit-Reset", "1765515600")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(status)
			fmt.Fprint(w, `{"message":"API rate limit exceeded for 203.0.113.7."}`)
		case http.StatusOK:
			w.Header().Set("ETag", g.etag)
			w.Header().Set("Content-Type", "application/json")
			if g.notJSON {
				fmt.Fprint(w, "<html>unicorn</html>")
				return
			}
			fmt.Fprintf(w, `{"tag_name":%q,"draft":false,"prerelease":false,"assets":[]}`, g.tag)
		default:
			w.WriteHeader(status)
		}
	}))
	t.Cleanup(srv.Close)
	m.env = append(m.env, "LAB_RELEASES_LATEST="+srv.URL+"/repos/omacom/omarchy-maclab/releases/latest")
	return m, g
}

func (m *mini) autoDeploys() []string {
	var out []string
	for _, line := range strings.Split(m.calls(), "\n") {
		if v := strings.TrimPrefix(line, "deploy "); v != line {
			out = append(out, v)
		}
	}
	return out
}

func lines(out string) int { return len(strings.Split(strings.TrimRight(out, "\n"), "\n")) }

func TestTheAutoDeployDeploysANewReleaseAndAsksWithItsETag(t *testing.T) {
	m, g := autoDeployed(t)
	g.set(func(g *github) { g.tag, g.etag = "v0.2.23", `W/"two"` })

	out := m.ok("auto-deploy")
	if !strings.Contains(out, "Deploying v0.2.23 over v0.2.22") || !same(m.autoDeploys(), []string{"v0.2.23"}) {
		t.Fatalf("a new release was not Deployed (%v):\n%s", m.autoDeploys(), out)
	}
	if got := read(t, m.path("usr/local/lab/auto-deploy.seen")); got != "v0.2.23\nW/\"two\"\n" {
		t.Errorf("what the auto-deploy keeps of the answer: %q", got)
	}

	// The Deploy went well: the next run asks with the ETag, and a 304
	// Deploys nothing and says nothing.
	os.Remove(m.path("usr/local/lab/current"))
	write(t, m.path("usr/local/lab/builds/v0.2.23/scripts/mini/deploy"), "#!/bin/bash\necho \"deploy $*\" >> \"$STUB_LOG\"\n", 0o755)
	if err := os.Symlink("builds/v0.2.23", m.path("usr/local/lab/current")); err != nil {
		t.Fatal(err)
	}
	if out := m.ok("auto-deploy"); out != "" {
		t.Errorf("a 304 for the release that runs said:\n%s", out)
	}
	asked, answered := g.log()
	if !same(asked, []string{"", `W/"two"`}) || fmt.Sprint(answered) != "[200 304]" {
		t.Errorf("GitHub was asked %q and answered %v", asked, answered)
	}
	if !same(m.autoDeploys(), []string{"v0.2.23"}) {
		t.Errorf("Deployed %v", m.autoDeploys())
	}
}

func TestTheAutoDeployDeploysNothingForTheReleaseThatRuns(t *testing.T) {
	m, g := autoDeployed(t)
	if out := m.ok("auto-deploy"); out != "" {
		t.Errorf("the release that runs:\n%s", out)
	}
	if out := m.ok("auto-deploy"); out != "" {
		t.Errorf("its 304:\n%s", out)
	}
	if _, answered := g.log(); fmt.Sprint(answered) != "[200 304]" {
		t.Errorf("GitHub answered %v", answered)
	}
	if len(m.autoDeploys()) != 0 {
		t.Errorf("Deployed %v", m.autoDeploys())
	}

	// An older release than what runs, as after a Deploy of a newer one by hand.
	g.set(func(g *github) { g.tag, g.etag = "v0.2.21", `W/"older"` })
	if out := m.ok("auto-deploy"); out != "" || len(m.autoDeploys()) != 0 {
		t.Errorf("an older release (%v):\n%s", m.autoDeploys(), out)
	}
}

// A Deploy that failed leaves the older build running: the 304 that follows
// still names the newer release, which is tried again.
func TestTheAutoDeployTriesANewReleaseAgainAfterA304(t *testing.T) {
	m, g := autoDeployed(t)
	g.set(func(g *github) { g.tag, g.etag = "v0.2.23", `W/"two"` })
	m.ok("auto-deploy")
	m.ok("auto-deploy")
	if _, answered := g.log(); fmt.Sprint(answered) != "[200 304]" || !same(m.autoDeploys(), []string{"v0.2.23", "v0.2.23"}) {
		t.Errorf("GitHub answered %v; Deployed %v", answered, m.autoDeploys())
	}
}

// GitHub's 403 once the hour's 60 questions are spent is one line in the
// log, and nothing else is done: no traceback, no Deploy, nothing kept.
func TestTheAutoDeploySaysOneLineForA403(t *testing.T) {
	m, g := autoDeployed(t)
	g.set(func(g *github) { g.tag, g.etag, g.limited = "v0.2.23", `W/"two"`, true })
	out := m.ok("auto-deploy")
	if lines(out) != 1 || !strings.Contains(out, "auto-deploy: ") || !strings.Contains(out, "GitHub answered 403 for the latest release: no question is left this hour, until 05:00:00Z") {
		t.Errorf("a 403:\n%s", out)
	}
	if len(m.autoDeploys()) != 0 || exists(m.path("usr/local/lab/auto-deploy.seen")) {
		t.Error("a 403 Deployed something, or was kept")
	}

	// A 200 that is not JSON, and GitHub not reached at all: one line each.
	g.set(func(g *github) { g.limited, g.notJSON = false, true })
	if out := m.ok("auto-deploy"); lines(out) != 1 || !strings.Contains(out, "GitHub answered 200 for the latest release with what is not JSON") {
		t.Errorf("a 200 that is not JSON:\n%s", out)
	}
	m.env = append(m.env, "LAB_RELEASES_LATEST=http://127.0.0.1:1/repos/omacom/omarchy-maclab/releases/latest")
	if out := m.ok("auto-deploy"); lines(out) != 1 || !strings.Contains(out, "GitHub was not reached for the latest release") {
		t.Errorf("GitHub not reached:\n%s", out)
	}
	if len(m.autoDeploys()) != 0 {
		t.Errorf("Deployed %v", m.autoDeploys())
	}
}

func TestTheAutoDeployAsksNothingWhileADeployRuns(t *testing.T) {
	m, g := autoDeployed(t)
	if err := os.Mkdir(m.path("usr/local/lab/.deploying"), 0o755); err != nil {
		t.Fatal(err)
	}
	out := m.ok("auto-deploy")
	if asked, _ := g.log(); len(asked) != 0 || !strings.Contains(out, "a Deploy is running") {
		t.Errorf("GitHub was asked %d times while a Deploy ran:\n%s", len(asked), out)
	}
}

func TestTheAutoDeploysDryRunKeepsNothing(t *testing.T) {
	m, g := autoDeployed(t)
	g.set(func(g *github) { g.tag = "v0.2.23" })
	out := m.ok("auto-deploy", "--dry-run")
	if !strings.Contains(out, "would Deploy v0.2.23 over v0.2.22") || len(m.autoDeploys()) != 0 || exists(m.path("usr/local/lab/auto-deploy.seen")) {
		t.Errorf("the dry run (%v):\n%s", m.autoDeploys(), out)
	}
}

func TestTheAutoDeploysLaunchDaemon(t *testing.T) {
	values, arrays := plist(t, filepath.Join(repo(t), "deploy", autoDeployLabel+".plist"))
	if !same(arrays["ProgramArguments"], []string{"/usr/local/lab/current/scripts/mini/auto-deploy"}) {
		t.Errorf("the auto-deploy runs %v, want the Deployed build's script and no argument", arrays["ProgramArguments"])
	}
	// 12 questions an hour at most, of GitHub's 60.
	if values["StartInterval"] != "300" || values["UserName"] != "" || values["KeepAlive"] != "" {
		t.Errorf("the auto-deploy does not run every five minutes as root: %v", values)
	}
	// Root's log is not in /var/lab, which the lab account can write.
	if values["StandardOutPath"] != "/var/log/lab-auto-deploy.log" || values["StandardErrorPath"] != values["StandardOutPath"] {
		t.Errorf("the auto-deploy logs to %q and %q", values["StandardOutPath"], values["StandardErrorPath"])
	}
	if got := shell(t, "AUTO_DEPLOY_LABEL"); got != autoDeployLabel {
		t.Errorf("scripts/mini/lib.sh: AUTO_DEPLOY_LABEL is %q", got)
	}
	if strings.Contains(read(t, filepath.Join(repo(t), "scripts", "mini", "auto-deploy")), "python") {
		t.Error("scripts/mini/auto-deploy runs python")
	}
}

func TestSetupStartsTheAutoDeployAndRemovesTheScriptItRanBefore(t *testing.T) {
	m, k := watched(t)
	old := m.path("usr/local/lab/auto-deploy.sh")
	write(t, old, "#!/bin/bash\n/usr/bin/python3\n", 0o755)

	// A build older than the auto-deploy: nothing is started, nothing removed.
	out := m.ok("setup", "--release-key", k.signers)
	if m.daemonLoaded(autoDeployLabel) || !exists(old) || !strings.Contains(out, "the auto-deploy is not started: the Deployed build has no scripts/mini/auto-deploy") {
		t.Fatalf("with a build older than the auto-deploy:\n%s", out)
	}

	write(t, m.path("usr/local/lab/builds/v0.2.0-rc.1/scripts/mini/auto-deploy"), "#!/bin/bash\n", 0o755)
	// While it runs, a Deploy maybe, it is not stopped.
	write(t, m.path("Library/LaunchDaemons/"+autoDeployLabel+".plist"), "<plist><!-- the one by hand --></plist>\n", 0o644)
	state := filepath.Join(filepath.Dir(m.root), "state")
	write(t, filepath.Join(state, "loaded."+autoDeployLabel), "", 0o644)
	write(t, filepath.Join(state, "pid."+autoDeployLabel), "4242", 0o644)
	out = m.ok("setup")
	if !strings.Contains(out, "the auto-deploy is not replaced now: it runs (pid 4242)") || !exists(old) || strings.Contains(m.calls(), "bootout system/"+autoDeployLabel) {
		t.Fatalf("while it runs:\n%s", out)
	}

	os.Remove(filepath.Join(state, "pid."+autoDeployLabel))
	out = m.ok("setup", "--dry-run")
	if !strings.Contains(out, "would start the auto-deploy ("+autoDeployLabel+")") || !strings.Contains(out, "would remove "+old) || !exists(old) {
		t.Errorf("the dry run:\n%s", out)
	}
	out = m.ok("setup")
	if !m.daemonLoaded(autoDeployLabel) || exists(old) {
		t.Errorf("the auto-deploy is not started, or its old script is left:\n%s", out)
	}
	if read(t, m.path("Library/LaunchDaemons/"+autoDeployLabel+".plist")) != read(t, filepath.Join(repo(t), "deploy", autoDeployLabel+".plist")) {
		t.Error("the auto-deploy's file is not the repository's")
	}
	if out := m.ok("setup"); !strings.Contains(out, "setup: nothing to change") {
		t.Errorf("a second run:\n%s", out)
	}
}
