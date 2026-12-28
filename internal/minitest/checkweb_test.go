package minitest

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// carriesTheWeb gives the build of tag on the mini the web's root build, its
// Node and its LaunchDaemon file, as a Lab release from ticket 147 on has
// them, and points the mini at it.
func (m *mini) carriesTheWeb(tag string) {
	m.t.Helper()
	build := m.path("usr/local/lab/builds/" + tag)
	write(m.t, build+"/node/bin/node", "#!/bin/sh\n", 0o755)
	write(m.t, build+"/web/server.mjs", "// the web's server\n", 0o644)
	write(m.t, build+"/deploy/"+webLabel+".plist", read(m.t, filepath.Join(repo(m.t), "deploy", webLabel+".plist")), 0o644)
	if !exists(m.path("usr/local/lab/current")) {
		if err := os.Symlink("builds/"+tag, m.path("usr/local/lab/current")); err != nil {
			m.t.Fatal(err)
		}
	}
}

// runsWeb has the web's root build run as a Deploy leaves it: its file
// installed, loaded, and its pid the web's account's.
func (m *mini) runsWeb() {
	m.t.Helper()
	write(m.t, m.path("Library/LaunchDaemons/"+webLabel+".plist"), read(m.t, filepath.Join(repo(m.t), "deploy", webLabel+".plist")), 0o644)
	state := filepath.Join(filepath.Dir(m.root), "state")
	write(m.t, filepath.Join(state, "loaded."+webLabel), "", 0o644)
	write(m.t, filepath.Join(state, "pid."+webLabel), "450", 0o644)
	m.set("user.450", "_labweb\n")
}

func (m *mini) stopWeb() {
	os.Remove(filepath.Join(filepath.Dir(m.root), "state", "loaded."+webLabel))
}

// The check looks at the web only on a mini set up for it: there it shows
// the web's job as a daemon of the lab, answering its page, with what only
// the web reads its account's alone; a stopped web, or a secret others may
// read, fails it. On a mini not set up for the web it says so and fails
// nothing of it.
func TestTheCheckWatchesTheWebOnAMiniSetUpForItOnly(t *testing.T) {
	t.Parallel()
	w := wholeMini(t)
	w.carriesTheWeb("v0.2.0-rc.1")
	w.ok("setup", w.flags...)
	w.running()

	out := w.ok("check")
	if !strings.Contains(out, "note  the mini is not set up for the web (") || strings.Contains(out, "FAIL") || strings.Contains(out, webLabel) {
		t.Errorf("on a mini not set up for the web the check says:\n%s", out)
	}
	out, _ = w.run("check", "services")
	if strings.Contains(out, webLabel) {
		t.Errorf("on a mini not set up for the web the services check names its job:\n%s", out)
	}

	w.ok("setup", "--web")
	w.runsWeb()
	w.web()
	write(t, w.path("var/lab-web/secrets/a-secret"), "made up\n", 0o600)
	write(t, w.path("var/lab-web/data/auth.db"), "made up\n", 0o600)

	// Show the link's macOS mode even where links have no mode.
	if err := os.Symlink("pages", w.path("var/lab-web/docs/current")); err != nil {
		t.Fatal(err)
	}
	write(t, w.bin+"/ls", `#!/bin/bash
if [[ "$*" == "-ld $LAB_SYSROOT/var/lab-web/docs/current" ]]; then
  echo "${LINK_MODE:-lrwxr-x---} 1 $(id -un) $(id -gn) 5 current -> pages"
  exit 0
fi
exec /bin/ls "$@"
`, 0o755)

	out = w.ok("check")
	for _, want := range []string{
		"ok    the mini is set up for the web: the ",
		"ok    /var/lab is ",
		"ok    /var/lab-web/docs/current is lrwxr-x---",
		"ok    /var/lab-web/secrets/a-secret is ",
		"ok    /var/lab-web/data/auth.db is ",
		"ok    " + webLabel + ": pid 450 as _labweb, /usr/local/lab/builds/v0.2.0-rc.1/node/bin/node, nothing of Homebrew's loaded",
		"ok    " + webLabel + " answers / on /var/lab-web/web/web.sock",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the check does not show: %s\n%s", want, out)
		}
	}
	if strings.Contains(out, "FAIL") || strings.Contains(out, webNextLabel) {
		t.Errorf("the check of a web that runs says:\n%s", out)
	}
	w.env = append(w.env, "LAB_SERVICE_TRIES=1")
	if out, _ := w.run("check", "services"); !strings.Contains(out, "ok    "+webLabel+" answers / on its socket") {
		t.Errorf("the services check does not show the web:\n%s", out)
	}

	w.env = append(w.env, "LINK_MODE=lrwx------")
	w.stopWeb()
	os.Chmod(w.path("var/lab-web/secrets/a-secret"), 0o644)
	out = w.refused("check")
	for _, want := range []string{
		"FAIL  /var/lab-web/docs/current is lrwx------",
		"FAIL  " + webLabel + " is installed and not loaded",
		"FAIL  " + webLabel + " does not answer / on /var/lab-web/web/web.sock: see /var/lab-web/data/web.log",
		"FAIL  /var/lab-web/secrets/a-secret is -rw-r--r--, ",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the check does not say: %s\n%s", want, out)
		}
	}
	if out, _ := w.run("check", "services"); !strings.Contains(out, "FAIL  "+webLabel+": the Deployed build carries it, and it is not loaded") {
		t.Errorf("the services check does not fail a stopped web:\n%s", out)
	}

	// Set up once, and no longer as the set-up left it, is no note.
	os.Chmod(w.path("var/lab-web/data"), 0o755)
	if out := w.refused("check"); !strings.Contains(out, "FAIL  the mini was set up for the web, and /var/lab-web/data is drwxr-xr-x") {
		t.Errorf("the check does not fail a mini whose set-up for the web was undone:\n%s", out)
	}
}

// The Dead-man switch pings only while the web answers too, on a mini set
// up for it; on one that is not, the web is not asked.
func TestTheDeadManSwitchWatchesTheWebOnAMiniSetUpForItOnly(t *testing.T) {
	t.Run("not set up", func(t *testing.T) {
		m := newMini(t)
		o := m.withOutside()
		m.carriesTheWeb("v0.2.0")

		out := m.ok("dead-man")

		if got := o.pinged(); !same(got, []string{"dead-man"}) {
			t.Errorf("pinged %v\n%s", got, out)
		}
		if strings.Contains(m.calls(), "web.sock") {
			t.Errorf("the web was asked:\n%s", m.calls())
		}
	})
	t.Run("set up", func(t *testing.T) {
		m, _ := webMini(t)
		k := newKey(t)
		m.ok("setup", "--web", "--release-key", k.signers)
		o := m.withOutside()
		m.carriesTheWeb("v0.2.0")
		m.runsWeb()
		m.web()

		out := m.ok("dead-man")
		if got := o.pinged(); !same(got, []string{"dead-man"}) {
			t.Errorf("with the web up, pinged %v\n%s", got, out)
		}

		m.stopWeb()
		out = m.refused("dead-man")
		if got := o.pinged(); !same(got, []string{"dead-man"}) {
			t.Errorf("with the web stopped, pinged %v\n%s", got, out)
		}
		if !strings.Contains(out, "the web's web did not answer / on "+m.path("var/lab-web/web/web.sock")+": the check was not pinged") {
			t.Errorf("the switch does not say why:\n%s", out)
		}
	})
}

// The check shows what the set-up for the web made: the web's key with its
// public half in labd's file, its own secret, its copy of labd's GitHub
// values, and that the web's account, asked to list /var/lab, may not. It
// fails each that is lost or wrong, and a stopped web, and shows nothing of
// any secret.
func TestTheCheckShowsTheWebsKeysAndSecrets(t *testing.T) {
	t.Parallel()
	w := wholeMini(t)
	w.carriesTheWeb("v0.2.0-rc.1")
	w.ok("setup", w.flags...)
	w.running()
	w.ok("setup", "--web")
	w.runsWeb()
	w.web()
	const secret = "0123456789abcdef0123456789abcdef01234567"
	if out, code := w.answer("Ov23liAbCdEf\n" + secret + "\n4711\n"); code != 0 {
		t.Fatalf("sign-in: exit %d\n%s", code, out)
	}

	out := w.ok("check")
	for _, want := range []string{
		"account, asked to list /var/lab, may not",
		"ok    /var/lab/secrets/web-pass.pub, labd's, holds the web's public key",
		"ok    /var/lab-web/secrets/pass.key is ",
		"ok    /var/lab-web/secrets/auth-secret is ",
		"ok    the web's /var/lab-web/secrets/github-client-id is labd's",
		"ok    the web's /var/lab-web/secrets/github-client-secret is labd's",
		"ok    " + webLabel + " answers / on /var/lab-web/web/web.sock",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the check does not show: %s\n%s", want, out)
		}
	}
	if strings.Contains(out, "FAIL") || strings.Contains(out, secret) || strings.Contains(out, strings.TrimSpace(read(t, w.path("var/lab-web/secrets/auth-secret")))) {
		t.Errorf("the check of a web set up whole says:\n%s", out)
	}

	// Lost or wrong, and a stopped web: each fails.
	w.stopWeb()
	os.Remove(w.path("var/lab-web/secrets/pass.key"))
	write(t, w.path("var/lab/secrets/web-pass.pub"), "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PUBLIC KEY-----\n", 0o600)
	write(t, w.path("var/lab-web/secrets/github-client-secret"), "an older secret of twenty or more\n", 0o600)
	os.Chmod(w.path("var/lab"), 0o711)
	out = w.refused("check")
	for _, want := range []string{
		"FAIL  " + webLabel + " is installed and not loaded",
		"FAIL  " + webLabel + " does not answer / on /var/lab-web/web/web.sock",
		"FAIL  no /var/lab-web/secrets/pass.key: sudo scripts/mini/setup --web makes it",
		"FAIL  /var/lab/secrets/web-pass.pub does not hold the web's public key",
		"FAIL  the web's /var/lab-web/secrets/github-client-secret is not labd's",
		"FAIL  /var/lab is drwx--x--x",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the check does not say: %s\n%s", want, out)
		}
	}
	os.Chmod(w.path("var/lab"), 0o755)
	if out := w.refused("check"); !strings.Contains(out, "account lists /var/lab: the web may reach the lab's data and secrets") {
		t.Errorf("the check does not fail a /var/lab the web's account lists:\n%s", out)
	}
}

func TestCheckReportsLeftoverPreview(t *testing.T) {
	w := wholeMini(t)
	w.carriesTheWeb("v0.2.0-rc.1")
	w.ok("setup", w.flags...)
	w.running()
	w.ok("setup", "--web")
	w.runsWeb()
	w.web()
	plist := w.path("Library/LaunchDaemons/" + webNextLabel + ".plist")
	loaded := filepath.Join(filepath.Dir(w.root), "state", "loaded."+webNextLabel)
	for _, path := range []string{plist, loaded} {
		write(t, path, "", 0644)
		if out, code := w.run("check"); code == 0 || !strings.Contains(out, "FAIL  "+webNextLabel+" is installed or loaded") {
			t.Errorf("missed leftover %s", filepath.Base(path))
		}
		if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
	}
	write(t, w.path("usr/local/lab/current/deploy/"+webNextLabel+".plist"), "", 0644)
	write(t, plist, "", 0644)
	write(t, loaded, "", 0644)
	if out := w.ok("check"); strings.Contains(out, webNextLabel) {
		t.Errorf("check named the previous build's preview: %s", out)
	}
}
