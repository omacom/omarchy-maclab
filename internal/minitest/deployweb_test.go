package minitest

import (
	"bytes"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// Deploy and the lab's web (ticket 147): on a mini set up for the web, the
// web's jobs go with labd's release, started, checked, rolled back and held
// with it, and are exactly those the running release carries.

const (
	webLabel     = "org.omarchy-mac.lab.web"
	webNextLabel = "org.omarchy-mac.lab.web-next"
	// webEnvironment is the one environment a LaunchDaemon file of the lab
	// sets: the web's, the folder labd publishes the docs pages into.
	webEnvironment = "  <key>EnvironmentVariables</key><dict><key>LAB_DOCS_DIR</key><string>/var/lab-web/docs/current</string></dict>"
)

// carry is what a test's release carries of the web.
type carry struct {
	// web and preview: the root build and the preview, each with its
	// LaunchDaemon file and the Node.
	web, preview bool
	// unwell: its web does not answer its page; truncated: it sends less of
	// it than it says.
	unwell, truncated bool
	// before: its Deploy is the one from before this ticket, which knows
	// nothing of the web. Otherwise it is this tree's.
	before bool
	// routes names the tunnel configuration to ship as cloudflared.yml.
	routes string
}

// beforeWeb is the Deploy installed on the mini when this ticket's first
// release comes: main's at eb1866ec, with the lib.sh it sources.
func beforeWeb(t *testing.T) map[string]string {
	t.Helper()
	dir := filepath.Join(repo(t), "internal", "minitest", "testdata", "before-web")
	return map[string]string{
		"scripts/mini/deploy": read(t, filepath.Join(dir, "deploy")),
		"scripts/mini/lib.sh": read(t, filepath.Join(dir, "lib.sh")),
	}
}

// webRelease writes the bundle of tag into dir: its scripts/mini, and what
// c says it carries of the web.
func webRelease(t *testing.T, k key, dir, tag string, c carry) {
	t.Helper()
	more := map[string]string{}
	if c.before {
		more = beforeWeb(t)
	} else {
		for _, f := range scripts(t) {
			more["scripts/mini/"+filepath.Base(f)] = read(t, f)
		}
	}
	if c.routes != "" {
		name := "deploy/" + labdLabel + ".plist"
		daemon := read(t, filepath.Join(repo(t), name))
		if c.routes != switchRoutes {
			daemon = strings.Replace(daemon, "<string>--pages=false</string>", "", 1)
		}
		more[name] = daemon
		more["deploy/cloudflared.yml"] = read(t, filepath.Join(repo(t), c.routes))
	}
	page := "// the web's server\n"
	if c.unwell {
		page += "// unhealthy\n"
	}
	if c.truncated {
		page += "// truncated\n"
	}
	if c.web || c.preview {
		more["node/bin/node"] = "#!/bin/sh\n# the Node the release pins\n"
	}
	if c.web {
		more["web/server.mjs"] = page
		more["deploy/"+webLabel+".plist"] = read(t, filepath.Join(repo(t), "deploy", webLabel+".plist"))
	}
	if c.preview {
		more["web-next/server.mjs"] = page
		more["deploy/"+webNextLabel+".plist"] = read(t, filepath.Join(repo(t), "deploy", webNextLabel+".plist"))
	}
	bundleWith(t, k, filepath.Join(dir, tag), tag, true, more)
}

// web plays the web's two jobs as launchd would run them: each answers its
// page on its socket while its LaunchDaemon is loaded and the Deployed
// build holds a healthy build of it. A build that says "truncated" sends
// less of its page than it said it would.
func (m *mini) web() {
	m.t.Helper()
	m.webAt(m.path("var/lab-web/web"))
}

// webAt is web with the sockets in dir.
func (m *mini) webAt(dir string) {
	m.t.Helper()
	for _, j := range []struct{ label, build, base string }{{webLabel, "web", "/"}, {webNextLabel, "web-next", "/next"}} {
		state := filepath.Join(filepath.Dir(m.root), "state", "loaded."+j.label)
		server := m.path("usr/local/lab/current/" + j.build + "/server.mjs")
		base := j.base
		ln, err := net.Listen("unix", filepath.Join(dir, j.build+".sock"))
		if err != nil {
			m.t.Fatal(err)
		}
		srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			page, err := os.ReadFile(server)
			if !exists(state) || err != nil || bytes.Contains(page, []byte("unhealthy")) || r.URL.Path != base {
				http.Error(w, "no", http.StatusServiceUnavailable)
				return
			}
			if bytes.Contains(page, []byte("truncated")) {
				cutShort(w, "cut:<!doctype html>")
				return
			}
			w.Write([]byte("<!doctype html>"))
		})}
		go srv.Serve(ln)
		m.t.Cleanup(func() { srv.Close() })
	}
}

// webDeployed is a mini set up for the web, as setup --web leaves it, with
// a release server, a labd and the web's two jobs played.
func webDeployed(t *testing.T) (*mini, key, *release) {
	t.Helper()
	m, _ := webMini(t)
	k := newKey(t)
	m.ok("setup", "--web", "--release-key", k.signers)
	m.env = append(m.env, "STUB_LAB_CANNOT_READ="+m.tree)
	m.labd()
	m.web()
	os.Remove(m.log)
	return m, k, newRelease(t)
}

// webJobs is what the machine has of the web's jobs: those loaded, and
// those whose LaunchDaemon file is installed. A test wants the two the same.
func (m *mini) webJobs() (loaded, installed []string) {
	for _, label := range []string{webLabel, webNextLabel} {
		if exists(filepath.Join(filepath.Dir(m.root), "state", "loaded."+label)) {
			loaded = append(loaded, label)
		}
		if exists(m.path("Library/LaunchDaemons/" + label + ".plist")) {
			installed = append(installed, label)
		}
	}
	return loaded, installed
}

// runsTheWeb fails unless the web's jobs loaded and installed are want.
func (m *mini) runsTheWeb(want ...string) {
	m.t.Helper()
	loaded, installed := m.webJobs()
	if !reflect.DeepEqual(loaded, want) || !reflect.DeepEqual(installed, want) {
		m.t.Errorf("running %s, the mini has the web's jobs %v loaded and %v installed; want %v", m.current(), loaded, installed, want)
	}
}

// launchdOfTheWeb is each call to launchctl in calls that names the web.
func launchdOfTheWeb(calls string) string {
	var out []string
	for _, line := range strings.Split(calls, "\n") {
		if strings.HasPrefix(line, "launchctl ") && strings.Contains(line, "web") {
			out = append(out, line)
		}
	}
	return strings.Join(out, "\n")
}

// installed runs the Deploy the running build carries, as the auto-deploy
// does.
func (m *mini) installed(args ...string) (string, int) {
	m.t.Helper()
	cmd := exec.Command(m.path("usr/local/lab/current/scripts/mini/deploy"), args...)
	cmd.Env = m.env
	cmd.Dir = filepath.Dir(m.tree)
	out, err := cmd.CombinedOutput()
	if ee, ok := err.(*exec.ExitError); ok {
		return string(out), ee.ExitCode()
	} else if err != nil {
		m.t.Fatal(err)
	}
	return string(out), 0
}

func (m *mini) installedOK(args ...string) string {
	m.t.Helper()
	out, code := m.installed(args...)
	if code != 0 {
		m.t.Fatalf("the installed Deploy %s: exit %d\n%s", strings.Join(args, " "), code, out)
	}
	return out
}

// beforeDeployed is a mini set up for the web that runs v0.2.0, a release
// that carries the web's builds and whose Deploy is the one from before this
// ticket, as the live mini runs now; and releases up to v0.2.5 published,
// each from this tree on, with both of the web's builds.
func beforeDeployed(t *testing.T) (*mini, *release) {
	t.Helper()
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{before: true})
	carryTheWeb(t, k, filepath.Join(r.dir, "v0.2.0"))
	for _, tag := range []string{"v0.2.1", "v0.2.2", "v0.2.3", "v0.2.4", "v0.2.5"} {
		webRelease(t, k, r.dir, tag, carry{web: true, preview: true})
	}
	before := filepath.Join(filepath.Dir(m.tree), "before")
	for name, text := range beforeWeb(t) {
		write(t, filepath.Join(before, name), text, 0o755)
	}
	cmd := exec.Command(filepath.Join(before, "scripts", "mini", "deploy"), "--from", r.from("v0.2.0"), "v0.2.0")
	cmd.Env = m.env
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("the Deploy from before: %v\n%s", err, out)
	}
	m.runsTheWeb()
	return m, r
}

// The Deploy installed when this ticket's first release comes has never
// heard of the web: it takes that release, labd answers and nothing of the
// web starts. The next Deploy, this ticket's, starts the web, after one
// release or a jump over several.
func TestADeployFromBeforeTheWebTakesItsFirstReleaseAndTheNextStartsTheWeb(t *testing.T) {
	for name, path := range map[string][]string{
		"the next release":         {"v0.2.1", "v0.2.2"},
		"a jump over several":      {"v0.2.1", "v0.2.5"},
		"a jump, then a jump more": {"v0.2.3", "v0.2.5"},
	} {
		t.Run(name, func(t *testing.T) {
			m, r := beforeDeployed(t)
			first, next := path[0], path[1]

			out := m.installedOK("--if-newer", "--from", r.from(first), first)
			if m.current() != first || !strings.Contains(out, "Deployed "+first) {
				t.Fatalf("the Deploy from before did not take %s:\n%s", first, out)
			}
			m.runsTheWeb()
			if asked := launchdOfTheWeb(m.calls()); asked != "" {
				t.Errorf("the Deploy from before asked launchd for something of the web:\n%s", asked)
			}

			out = m.installedOK("--if-newer", "--from", r.from(next), next)
			if m.current() != next {
				t.Fatalf("the mini runs %s, not %s\n%s", m.current(), next, out)
			}
			m.runsTheWeb(webLabel, webNextLabel)
			if !strings.Contains(out, "The web answers: web and web-next.") {
				t.Errorf("the Deploy does not say the web answers:\n%s", out)
			}
			for _, label := range []string{webLabel, webNextLabel} {
				if got := read(t, m.path("Library/LaunchDaemons/"+label+".plist")); got != read(t, filepath.Join(repo(t), "deploy", label+".plist")) {
					t.Errorf("%s's LaunchDaemon file is not the build's", label)
				}
			}
			order(t, m.calls(),
				"launchctl bootout system/"+labdLabel,
				"launchctl bootstrap system "+m.path("Library/LaunchDaemons/"+labdLabel+".plist"),
				"launchctl bootstrap system "+m.path("Library/LaunchDaemons/"+webLabel+".plist"),
				"launchctl bootstrap system "+m.path("Library/LaunchDaemons/"+webNextLabel+".plist"),
			)
		})
	}
}

// On a mini not set up for the web a Deploy says so and deploys labd as
// ever: nothing of the web is installed or asked for.
func TestADeployOnAMiniNotSetUpForTheWebSaysSoAndDeploysLabd(t *testing.T) {
	m, k, r := deployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true, preview: true})

	out := m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")

	if m.current() != "v0.2.0" || !m.loaded() || !strings.Contains(out, "Deployed v0.2.0 on the mini: labd answers") {
		t.Fatalf("labd of v0.2.0 was not Deployed:\n%s", out)
	}
	if !strings.Contains(out, "the mini is not set up for the web (") || !strings.Contains(out, "setup --web sets it up") ||
		!strings.Contains(out, "The mini is not set up for the web, so the web of v0.2.0 was not started.") {
		t.Errorf("the Deploy does not say the web is not set up:\n%s", out)
	}
	m.runsTheWeb()
	if asked := launchdOfTheWeb(m.calls()); asked != "" {
		t.Errorf("the Deploy asked launchd for something of the web:\n%s", asked)
	}
	if exists(m.path("var/lab-web")) {
		t.Error("the Deploy made /var/lab-web")
	}

	// The dry run says the same.
	webRelease(t, k, r.dir, "v0.2.1", carry{web: true})
	if out := m.ok("deploy", "--dry-run", "--from", r.from("v0.2.1"), "v0.2.1"); !strings.Contains(out, "the mini is not set up for the web (") || !strings.Contains(out, "would start nothing of the web of v0.2.1") {
		t.Errorf("the dry run does not say the web is not set up:\n%s", out)
	}
}

// A web that does not answer its page fails the Deploy's check as labd
// would: labd and the web go back to the build before, which answers, and
// the version is held. labd answers throughout what follows.
func TestAWebThatFailsItsCheckTakesBothBackAndHoldsTheVersion(t *testing.T) {
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true, preview: true})
	webRelease(t, k, r.dir, "v0.2.1", carry{web: true, preview: true, unwell: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	m.runsTheWeb(webLabel, webNextLabel)

	out := m.refused("deploy", "--from", r.from("v0.2.1"), "v0.2.1")

	if m.current() != "v0.2.0" || !m.loaded() {
		t.Fatalf("the mini runs %q, labd loaded %v; want v0.2.0 back\n%s", m.current(), m.loaded(), out)
	}
	for _, want := range []string{
		"the web of v0.2.1 failed its check; labd answered",
		webLabel + " does not answer / on " + m.path("var/lab-web/web/web.sock"),
		"see its log, " + m.path("var/lab-web/data/web.log"),
		"v0.2.1 is held",
		"Deploy of v0.2.1 on the mini failed its check (labd answered; the web did not): v0.2.0 is back and answers.",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the Deploy does not say: %s\n%s", want, out)
		}
	}
	if strings.Contains(out, "The web of v0.2.0 does not answer either") {
		t.Errorf("the web of the build put back is said not to answer:\n%s", out)
	}
	m.runsTheWeb(webLabel, webNextLabel)
	if !exists(m.path("usr/local/lab/held-versions/v0.2.1")) {
		t.Error("v0.2.1 is not held")
	}
	if _, code := m.run("deploy", "--if-newer", "--from", r.from("v0.2.1"), "v0.2.1"); code == 0 {
		t.Error("the auto-deploy's Deploy took the held version")
	}

	// With no build before it, labd and the web stay stopped, and nothing of
	// the web stays installed.
	m2, k2, r2 := webDeployed(t)
	webRelease(t, k2, r2.dir, "v0.2.1", carry{web: true, unwell: true})
	out = m2.refused("deploy", "--from", r2.from("v0.2.1"), "v0.2.1")
	if m2.current() != "" || m2.loaded() {
		t.Errorf("a first Deploy whose web failed left %q running\n%s", m2.current(), out)
	}
	m2.runsTheWeb()
}

// A labd that fails its check is said as before, whatever the web does.
func TestALabdThatFailsItsCheckIsSaidAsBeforeOnAMiniSetUpForTheWeb(t *testing.T) {
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	more := map[string]string{"node/bin/node": "#!/bin/sh\n", "web/server.mjs": "//\n", "deploy/" + webLabel + ".plist": read(t, filepath.Join(repo(t), "deploy", webLabel+".plist"))}
	bundleWith(t, k, filepath.Join(r.dir, "v0.2.1"), "v0.2.1", false, more)

	out := m.refused("deploy", "--from", r.from("v0.2.1"), "v0.2.1")

	if !strings.Contains(out, "labd of v0.2.1 failed its check") || strings.Contains(out, "the web of v0.2.1 failed") {
		t.Errorf("the Deploy says:\n%s", out)
	}
	if m.current() != "v0.2.0" {
		t.Errorf("the mini runs %q, not v0.2.0", m.current())
	}
	m.runsTheWeb(webLabel)
}

// The clean-up release drops the preview: the Deploy unloads its job, and
// going back to a release that has it loads it again. A release from before
// the web runs none of it. Each Deploy, one after the other, by a jump over
// several or going back, ends with exactly the jobs the release that runs
// carries.
func TestTheWebsJobsAreThoseTheRunningReleaseCarries(t *testing.T) {
	both := []string{webLabel, webNextLabel}
	root := []string{webLabel}
	for name, steps := range map[string][]struct {
		args []string
		runs string
		want []string
	}{
		"one release at a time and back": {
			{[]string{"v0.2.0"}, "v0.2.0", both},
			{[]string{"v0.2.1"}, "v0.2.1", root},
			{[]string{"--rollback", "v0.2.0"}, "v0.2.0", both},
		},
		"a jump over several across the preview's end": {
			{[]string{"v0.2.0"}, "v0.2.0", both},
			{[]string{"v0.2.3"}, "v0.2.3", root},
			{[]string{"--rollback", "v0.2.0"}, "v0.2.0", both},
		},
		"a release with no web, and back to the web": {
			{[]string{"v0.1.9"}, "v0.1.9", nil},
			{[]string{"v0.2.0"}, "v0.2.0", both},
			{[]string{"v0.2.3"}, "v0.2.3", root},
			{[]string{"v0.1.9"}, "v0.1.9", nil},
			{[]string{"v0.2.3"}, "v0.2.3", root},
		},
	} {
		t.Run(name, func(t *testing.T) {
			m, k, r := webDeployed(t)
			webRelease(t, k, r.dir, "v0.1.9", carry{})
			webRelease(t, k, r.dir, "v0.2.0", carry{web: true, preview: true})
			for _, tag := range []string{"v0.2.1", "v0.2.2", "v0.2.3"} {
				webRelease(t, k, r.dir, tag, carry{web: true})
			}
			preview := false
			for _, s := range steps {
				args := s.args
				if args[0] != "--rollback" {
					args = []string{"--from", r.from(args[0]), args[0]}
				}
				out := m.ok("deploy", args...)
				if m.current() != s.runs {
					t.Fatalf("deploy %v: the mini runs %q, not %s\n%s", s.args, m.current(), s.runs, out)
				}
				m.runsTheWeb(s.want...)
				if preview && len(s.want) == 1 && !strings.Contains(out, "unloaded "+webNextLabel+": the build of "+s.runs+" does not carry it") {
					t.Errorf("deploy %v does not say the preview went:\n%s", s.args, out)
				}
				if len(s.want) == 1 && !strings.Contains(out, "The web answers: web.") {
					t.Errorf("deploy %v does not say the web answers:\n%s", s.args, out)
				}
				preview = len(s.want) == 2
			}
		})
	}
}

// The web's LaunchDaemon files: each runs the build's own server on the
// Node the release carries, never one of Homebrew's, as the web's account,
// on the socket and with the log the scripts look at, and with nothing in
// its environment.
func TestTheWebsLaunchDaemons(t *testing.T) {
	for _, j := range []struct{ label, build string }{{webLabel, "web"}, {webNextLabel, "web-next"}} {
		file := filepath.Join(repo(t), "deploy", j.label+".plist")
		values, arrays := plist(t, file)
		args := arrays["ProgramArguments"]
		want := []string{"/usr/local/lab/current/node/bin/node", "/usr/local/lab/current/" + j.build + "/server.mjs", "--socket", "/var/lab-web/web/" + j.build + ".sock"}
		if !reflect.DeepEqual(args, want) {
			t.Errorf("%s runs %v, want %v", j.label, args, want)
		}
		for key, want := range map[string]string{
			"Label": j.label, "UserName": "_labweb", "GroupName": "_labweb",
			"WorkingDirectory": "/var/lab-web/data", "Umask": "63",
			"StandardOutPath": "/var/lab-web/data/" + j.build + ".log", "StandardErrorPath": "/var/lab-web/data/" + j.build + ".log",
			"RunAtLoad": "true", "KeepAlive": "true",
		} {
			if values[key] != want {
				t.Errorf("%s: %s is %q, want %q", j.label, key, values[key], want)
			}
		}
		text := read(t, file)
		for _, never := range []string{"/opt/homebrew", "/var/lab/"} {
			if strings.Contains(text, never) {
				t.Errorf("%s names %s", j.label, never)
			}
		}
		if !strings.Contains(text, "\n"+webEnvironment+"\n") || strings.Count(text, "EnvironmentVariables") != 1 {
			t.Errorf("%s sets another environment than the docs pages' folder", j.label)
		}
		if got := shellIn(t, `. scripts/mini/lib.sh; web_socket `+j.label+`; web_log `+j.label); got != "/var/lab-web/web/"+j.build+".sock\n/var/lab-web/data/"+j.build+".log" {
			t.Errorf("scripts/mini/lib.sh has %s's socket and log at %q", j.label, got)
		}
	}
}

// shellIn runs a line of bash in the repository and returns what it printed.
func shellIn(t *testing.T, line string) string {
	t.Helper()
	cmd := exec.Command("bash", "-c", line)
	cmd.Dir = repo(t)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%s: %v\n%s", line, err, out)
	}
	return strings.TrimSpace(string(out))
}

// The backups run as the lab account and carry nothing of the web: no
// script or file of theirs names the web's folder, and the folders that
// hold what only the web reads are closed to the lab account.
func TestTheBackupsHaveNoWayIntoTheWebsFolder(t *testing.T) {
	for _, f := range []string{"scripts/mini/backup", "scripts/mini/restore-drill", "deploy/litestream.yml", "deploy/" + backupLabel + ".plist", "deploy/" + litestreamLabel + ".plist", "deploy/" + drillLabel + ".plist"} {
		text := read(t, filepath.Join(repo(t), f))
		for _, never := range []string{"lab-web", "LAB_WEB", "WEB_DATA", "WEB_SECRETS", "WEB_STORE"} {
			if strings.Contains(text, never) {
				t.Errorf("%s names %s", f, never)
			}
		}
	}
	if got := shellIn(t, `. scripts/mini/lib.sh; echo "$WEB_STORE"; echo "$WEB_SECRETS"`); got != "/var/lab-web/data/auth.db\n/var/lab-web/secrets" {
		t.Errorf("scripts/mini/lib.sh keeps the web's store and secrets at %q", got)
	}
	setup := read(t, filepath.Join(repo(t), "scripts", "mini", "setup"))
	for _, want := range []string{`folder "$LAB_WEB/data" "$WEB_OWNER" "$WEB_GROUP" 700`, `folder "$LAB_WEB/secrets" "$WEB_OWNER" "$WEB_GROUP" 700`} {
		if !strings.Contains(setup, want) {
			t.Errorf("the set-up does not make %s", want)
		}
	}
}

// A job of the web that does not stop at the switch fails the Deploy's
// check, since what answers on its socket may be the build before: both go
// back, and the version is held. The job keeps its file while it runs.
func TestAWebJobThatDoesNotStopFailsTheDeploy(t *testing.T) {
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true, preview: true})
	webRelease(t, k, r.dir, "v0.2.1", carry{web: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	write(t, filepath.Join(filepath.Dir(m.root), "state", "bootout.sticks."+webNextLabel), "", 0o644)

	out := m.refused("deploy", "--from", r.from("v0.2.1"), "v0.2.1")

	for _, want := range []string{
		webNextLabel + " did not stop (20 s): it stays installed",
		webNextLabel + " did not stop at the switch: what answers on its socket may be of the build before",
		"the web of v0.2.1 failed its check; labd answered",
		"v0.2.1 is held",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the Deploy does not say: %s\n%s", want, out)
		}
	}
	if strings.Contains(out, "unloaded "+webNextLabel) {
		t.Errorf("a job that did not stop is said unloaded:\n%s", out)
	}
	if m.current() != "v0.2.0" || !m.loaded() {
		t.Errorf("the mini runs %q; want v0.2.0 back with labd", m.current())
	}
	m.runsTheWeb(webLabel, webNextLabel)
}

// A web that sends less of its page than it said fails the check.
func TestAWebThatCutsItsPageShortFailsTheDeploy(t *testing.T) {
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	webRelease(t, k, r.dir, "v0.2.1", carry{web: true, truncated: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")

	out := m.refused("deploy", "--from", r.from("v0.2.1"), "v0.2.1")

	if m.current() != "v0.2.0" || !strings.Contains(out, "the web of v0.2.1 failed its check") {
		t.Errorf("a web that cut its page short passed:\n%s", out)
	}
}

// A release whose LaunchDaemon file for the web has nothing to run is
// refused before anything is switched, as one with no labd is: it is not
// taken for a release without the web.
func TestAReleaseWhoseWebCannotRunIsRefused(t *testing.T) {
	for name, more := range map[string]map[string]string{
		"no Node":   {"web/server.mjs": "//\n"},
		"no server": {"node/bin/node": "#!/bin/sh\n"},
	} {
		t.Run(name, func(t *testing.T) {
			m, k, r := webDeployed(t)
			webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
			m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
			more["deploy/"+webLabel+".plist"] = read(t, filepath.Join(repo(t), "deploy", webLabel+".plist"))
			bundleWith(t, k, filepath.Join(r.dir, "v0.2.1"), "v0.2.1", true, more)
			os.Remove(m.log)

			out := m.refused("deploy", "--from", r.from("v0.2.1"), "v0.2.1")

			if !strings.Contains(out, "the bundle has a LaunchDaemon file for "+webLabel+" and no ") || !strings.Contains(out, "nothing was changed") {
				t.Errorf("the Deploy says:\n%s", out)
			}
			if m.current() != "v0.2.0" || strings.Contains(m.calls(), "bootout") || exists(m.path("usr/local/lab/held-versions/v0.2.1")) {
				t.Errorf("something was switched or held:\n%s", m.calls())
			}
			m.runsTheWeb(webLabel)
		})
	}
}

// A mini set up for the web once, and no longer as the set-up left it, is
// not taken for one never set up: Deploy switches nothing, the check fails
// and the Dead-man switch is silent.
func TestAMiniSetUpForTheWebThatNoLongerIsSwitchesNothing(t *testing.T) {
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	webRelease(t, k, r.dir, "v0.2.1", carry{web: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	if err := os.Chmod(m.path("var/lab-web/data"), 0o755); err != nil {
		t.Fatal(err)
	}
	os.Remove(m.log)

	out := m.refused("deploy", "--from", r.from("v0.2.1"), "v0.2.1")

	if !strings.Contains(out, "the mini was set up for the web, and /var/lab-web/data is drwxr-xr-x") || !strings.Contains(out, "nothing was changed") {
		t.Errorf("the Deploy says:\n%s", out)
	}
	if m.current() != "v0.2.0" || strings.Contains(m.calls(), "bootout") {
		t.Errorf("something was switched:\n%s", m.calls())
	}
	m.runsTheWeb(webLabel)

	o := m.withOutside()
	out = m.refused("dead-man")
	if len(o.pinged()) != 0 || !strings.Contains(out, "the mini was set up for the web, and /var/lab-web/data is drwxr-xr-x") {
		t.Errorf("the Dead-man switch pinged %v:\n%s", o.pinged(), out)
	}
}

// The set-up for the web may finish while a Deploy downloads: the Deploy
// reads it again under its lock, and starts the web.
func TestADeployReadsTheSetUpForTheWebAgainUnderItsLock(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	m.pinned(k)
	m.labd()
	r := newRelease(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	elsewhere, err := os.MkdirTemp("/tmp", "labweb")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(elsewhere) })
	m.webAt(elsewhere)
	curl, err := exec.LookPath("curl")
	if err != nil {
		t.Skip("no curl")
	}
	write(t, m.bin+"/curl", `#!/bin/bash
if [[ "$*" == *`+bundleName+` ]] && [[ ! -d $LAB_SYSROOT/var/lab-web ]]; then
  "`+m.tree+`/scripts/mini/setup" --web >/dev/null 2>&1
  ln -s "`+elsewhere+`/web.sock" "$LAB_SYSROOT/var/lab-web/web/web.sock"
fi
exec `+curl+` "$@"
`, 0o755)

	out := m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")

	if !exists(m.path("var/lab-web")) {
		t.Fatal("the set-up did not run during the download")
	}
	if !strings.Contains(out, "The web answers: web.") {
		t.Errorf("the Deploy did not start the web the set-up readied meanwhile:\n%s", out)
	}
	m.runsTheWeb(webLabel)
}

// Deploying the release that runs asks the web too.
func TestDeployingTheRunningReleaseAsksTheWebToo(t *testing.T) {
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	os.Remove(filepath.Join(filepath.Dir(m.root), "state", "loaded."+webLabel))

	out := m.refused("deploy", "--from", r.from("v0.2.0"), "v0.2.0")

	if !strings.Contains(out, "v0.2.0 is already the running build, and labd answers; the web does not") {
		t.Errorf("the Deploy says:\n%s", out)
	}
}

// A job of the web that does not stop on the way back runs from the build
// of the failed release: that build stays, and the Deploy says so.
func TestAWebJobThatDoesNotStopOnTheWayBackKeepsItsBuild(t *testing.T) {
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	webRelease(t, k, r.dir, "v0.2.1", carry{web: true, preview: true, unwell: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	write(t, filepath.Join(filepath.Dir(m.root), "state", "bootout.sticks."+webNextLabel), "", 0o644)

	out := m.refused("deploy", "--from", r.from("v0.2.1"), "v0.2.1")

	if m.current() != "v0.2.0" || !strings.Contains(out, webNextLabel+" did not stop, so the build of v0.2.1 stays at ") {
		t.Errorf("the Deploy says:\n%s", out)
	}
	if !exists(m.path("usr/local/lab/builds/v0.2.1/web-next/server.mjs")) {
		t.Error("the build a running job of the web runs from was removed")
	}

	// With no build before it, labd stays stopped and the build stays.
	m2, k2, r2 := webDeployed(t)
	webRelease(t, k2, r2.dir, "v0.2.1", carry{web: true, unwell: true})
	write(t, filepath.Join(filepath.Dir(m2.root), "state", "bootout.sticks."+webLabel), "", 0o644)
	out = m2.refused("deploy", "--from", r2.from("v0.2.1"), "v0.2.1")
	if m2.loaded() || !strings.Contains(out, webLabel+" did not stop: the way back is incomplete") {
		t.Errorf("the Deploy says:\n%s", out)
	}
	if !exists(m2.path("usr/local/lab/builds/v0.2.1/web/server.mjs")) || !exists(m2.path("usr/local/lab/current")) {
		t.Error("the build a running job of the web runs from was removed")
	}
}

// A mini never set up for the web takes a bundle that carries the web's
// LaunchDaemon files and not the web, as a local release built off macOS
// on arm64 is.
func TestAMiniNotSetUpForTheWebTakesABundleWithItsFilesAndNotTheWeb(t *testing.T) {
	m, k, r := deployed(t)
	more := map[string]string{}
	for _, label := range []string{webLabel, webNextLabel} {
		more["deploy/"+label+".plist"] = read(t, filepath.Join(repo(t), "deploy", label+".plist"))
	}
	bundleWith(t, k, filepath.Join(r.dir, "v0.2.0"), "v0.2.0", true, more)

	out := m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")

	if m.current() != "v0.2.0" || !strings.Contains(out, "the mini is not set up for the web") {
		t.Errorf("the Deploy says:\n%s", out)
	}
	m.runsTheWeb()
}

// A mini whose /var/lab-web went while its web's jobs are installed was set
// up for the web: it is not taken for one never set up.
func TestAMiniWhoseWebFolderWentIsNotTakenForOneNeverSetUp(t *testing.T) {
	m, k, r := webDeployed(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	webRelease(t, k, r.dir, "v0.2.1", carry{web: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	if err := os.RemoveAll(m.path("var/lab-web")); err != nil {
		t.Fatal(err)
	}

	out := m.refused("deploy", "--from", r.from("v0.2.1"), "v0.2.1")

	if m.current() != "v0.2.0" || !strings.Contains(out, "the mini was set up for the web, and there is no /var/lab-web") {
		t.Errorf("the Deploy says:\n%s", out)
	}
	o := m.withOutside()
	if out := m.refused("dead-man"); len(o.pinged()) != 0 {
		t.Errorf("the Dead-man switch pinged:\n%s", out)
	}
}
