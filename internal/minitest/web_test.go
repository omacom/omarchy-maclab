package minitest

import (
	"fmt"
	"os"
	"os/user"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"testing"
)

// The set-up for the web (setup --web): the web's account, and the folders
// labd and the lab's web share. On the made-up machine one account plays
// root, lab and the web's account, so a folder's owner shows nothing; a
// second group of that account plays the web's group, so a folder's group
// does.

// webGroup is the group that plays the web's: one the account running the
// tests is in beside its own, which it may therefore give a folder to. An
// account in one group has that one play both, and distinct is false.
func webGroup(t *testing.T) (name string, gid int, distinct bool) {
	t.Helper()
	own := os.Getgid()
	ids, err := os.Getgroups()
	if err != nil {
		t.Fatal(err)
	}
	sort.Ints(ids)
	probe := t.TempDir()
	for _, id := range ids {
		g, err := user.LookupGroupId(fmt.Sprint(id))
		if id == own || err != nil || strings.ContainsAny(g.Name, " \t:") {
			continue
		}
		if os.Chown(probe, -1, id) == nil {
			return g.Name, id, true
		}
	}
	g, err := user.LookupGroupId(fmt.Sprint(own))
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("the account running the tests is in one group only: %s plays the lab's group and the web's", g.Name)
	return g.Name, own, false
}

// webMini is a made-up machine whose web's group is webGroup's.
func webMini(t *testing.T) (m *mini, web int) {
	t.Helper()
	m = newMini(t)
	name, web, _ := webGroup(t)
	m.env = append(m.env, "LAB_WEB_GROUP="+name)
	return m, web
}

// accounts is what the directory holds: every account and group the set-up
// made, with each value it gave it.
func (m *mini) accounts() map[string]string {
	m.t.Helper()
	held := map[string]string{}
	root := filepath.Join(filepath.Dir(m.root), "state", "dscl")
	err := filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(root, p)
		held["/"+rel] = read(m.t, p)
		return nil
	})
	if err != nil && !os.IsNotExist(err) {
		m.t.Fatal(err)
	}
	return held
}

// owned is the owner, group and mode of every folder the lab and the web
// keep: /var/lab and /var/lab-web, and what is in each.
func (m *mini) owned() map[string]string {
	m.t.Helper()
	held := map[string]string{}
	for _, top := range []string{"var/lab", "var/lab-web"} {
		paths, _ := filepath.Glob(m.path(top + "/*"))
		for _, p := range append(paths, m.path(top)) {
			info, err := os.Lstat(p)
			if err != nil {
				m.t.Fatal(err)
			}
			st := info.Sys().(*syscall.Stat_t)
			rel, _ := filepath.Rel(m.root, p)
			held[rel] = fmt.Sprintf("uid %d gid %d %v", st.Uid, st.Gid, info.Mode())
		}
	}
	return held
}

// bothAccounts is what the directory holds once the set-up for the web has
// run on a machine that had neither account: the lab's and the web's, each
// whole.
var bothAccounts = map[string]string{
	"/Groups/lab/PrimaryGroupID":      "300",
	"/Groups/lab/RealName":            "Omarchy Mac Lab",
	"/Groups/lab/Password":            "*",
	"/Users/lab/UniqueID":             "300",
	"/Users/lab/PrimaryGroupID":       "300",
	"/Users/lab/UserShell":            "/usr/bin/false",
	"/Users/lab/NFSHomeDirectory":     "/var/lab",
	"/Users/lab/RealName":             "Omarchy Mac Lab",
	"/Users/lab/Password":             "*",
	"/Users/lab/IsHidden":             "1",
	"/Groups/_labweb/PrimaryGroupID":  "301",
	"/Groups/_labweb/RealName":        "Omarchy Mac Lab web",
	"/Groups/_labweb/Password":        "*",
	"/Users/_labweb/UniqueID":         "301",
	"/Users/_labweb/PrimaryGroupID":   "301",
	"/Users/_labweb/UserShell":        "/usr/bin/false",
	"/Users/_labweb/NFSHomeDirectory": "/var/empty",
	"/Users/_labweb/RealName":         "Omarchy Mac Lab web",
	"/Users/_labweb/Password":         "*",
	"/Users/_labweb/IsHidden":         "1",
}

func holds(t *testing.T, what string, got, want map[string]string) {
	t.Helper()
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: %s is %q, want %q", what, k, got[k], v)
		}
	}
	for k, v := range got {
		if _, ok := want[k]; !ok {
			t.Errorf("%s: %s (%q) is not expected", what, k, v)
		}
	}
}

func TestTheSetUpForTheWebMakesItsAccountAndFoldersAndTwiceLeavesThemTheSame(t *testing.T) {
	m, web := webMini(t)
	k := newKey(t)

	m.ok("setup", "--web", "--release-key", k.signers)

	// The accounts: the web's is its own, with no password, no shell, no
	// home, and in no group but its own. Nobody is added to a group.
	accounts := m.accounts()
	holds(t, "the accounts", accounts, bothAccounts)
	if calls := m.calls(); strings.Contains(calls, "GroupMembership") || strings.Contains(calls, "-append") {
		t.Errorf("the set-up put an account into a group:\n%s", calls)
	}

	// The folders. /var/lab stays its owner's alone, so the web's account,
	// which is another account, cannot list it. Each of the web's has the
	// group that may enter it: the web's for labd's socket and the docs
	// pages, the lab's for the web's own socket, and the web's own data and
	// secrets are closed to every group.
	uid, lab := os.Getuid(), os.Getgid()
	is := func(gid int, mode os.FileMode) string {
		return fmt.Sprintf("uid %d gid %d %v", uid, gid, os.ModeDir|mode)
	}
	owned := m.owned()
	holds(t, "the folders", owned, map[string]string{
		"var/lab":             is(lab, 0o700),
		"var/lab/data":        is(lab, 0o700),
		"var/lab/secrets":     is(lab, 0o700),
		"var/lab/run":         is(lab, 0o700),
		"var/lab/log":         is(lab, 0o700),
		"var/lab-web":         is(lab, 0o755),
		"var/lab-web/run":     is(web, 0o750),
		"var/lab-web/web":     is(lab, 0o750),
		"var/lab-web/docs":    is(web, 0o750),
		"var/lab-web/data":    is(web, 0o700),
		"var/lab-web/secrets": is(web, 0o700),
	})

	// Run again, with the option or as a dry run: nothing changes, and
	// every account, owner and mode is as the first run left it.
	os.Remove(m.log)
	for _, args := range [][]string{{"--web"}, {"--web", "--release-key", k.signers}, {"--web", "--dry-run"}} {
		out := m.ok("setup", args...)
		if !strings.Contains(out, "nothing to change") {
			t.Errorf("a second run (%v) changed something:\n%s", args, out)
		}
	}
	if strings.Contains(m.calls(), "-create") {
		t.Errorf("a second run made an account again:\n%s", m.calls())
	}
	holds(t, "the accounts after a second run", m.accounts(), accounts)
	holds(t, "the folders after a second run", m.owned(), owned)

	// A folder that is no longer as it should be is put right, and only it.
	if err := os.Chmod(m.path("var/lab-web/secrets"), 0o755); err != nil {
		t.Fatal(err)
	}
	out := m.ok("setup", "--web")
	if !strings.Contains(out, "make "+m.path("var/lab-web/secrets")) || !strings.Contains(out, "1 changes made") {
		t.Errorf("the set-up did not put the one folder right:\n%s", out)
	}
	holds(t, "the folders once put right", m.owned(), owned)

	// The folders the set-up makes are the ones the mini's edge facts take
	// for right: with labd's socket there as labd makes it, they say ok.
	write(t, m.path("usr/local/lab/current/deploy/cloudflared.yml"), read(t, filepath.Join(repo(t), "deploy", "cloudflared.yml")), 0o644)
	m.socket("var/lab-web/run/labd.sock", 0o660, web)
	if out := m.ok("edge-facts", "origin"); !strings.Contains(out, "\nweb_socket=ok\n") {
		t.Errorf("the edge facts do not take the set-up's folders for right:\n%s", out)
	}
}

// A set-up that was stopped while it made an account is taken up by the
// next run, whichever value it was stopped at: both accounts end whole, and
// the run after that finds nothing to change.
func TestASetUpStoppedWhileItMadeAnAccountIsTakenUpByTheNextRun(t *testing.T) {
	t.Parallel()
	var stops []string
	for name := range bothAccounts {
		stops = append(stops, filepath.Dir(name)+" "+filepath.Base(name))
	}
	sort.Strings(stops)
	for _, at := range stops {
		t.Run(at, func(t *testing.T) {
			t.Parallel()
			m, _ := webMini(t)
			k := newKey(t)
			stop := filepath.Join(filepath.Dir(m.root), "state", "dscl.stops")
			write(t, stop, at, 0o644)

			out := m.refused("setup", "--web", "--release-key", k.signers)

			if err := os.Remove(stop); err != nil {
				t.Fatal(err)
			}
			if again := m.ok("setup", "--web", "--release-key", k.signers); strings.Contains(again, "nothing to change") {
				t.Fatalf("the run after the one that stopped found nothing to change:\n%s\nafter:\n%s", again, out)
			}
			holds(t, "the accounts once the set-up was run again", m.accounts(), bothAccounts)
			if third := m.ok("setup", "--web"); !strings.Contains(third, "nothing to change") {
				t.Errorf("a third run changed something:\n%s", third)
			}
		})
	}
}

func TestTheSetUpForTheWebsDryRunSaysWhatItWouldMakeAndMakesNothing(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)

	out := m.ok("setup", "--web", "--dry-run", "--release-key", k.signers)

	// The lab's account is not there yet either: each gets an id of its own.
	for _, want := range []string{
		"would make the group /Groups/lab (300)",
		"would make the account /Users/lab (300): no password, no shell, home /var/lab",
		"would make the group /Groups/_labweb (301)",
		"would make the account /Users/_labweb (301): no password, no shell, home /var/empty",
		"would make " + m.path("var/lab-web") + " (",
		"would make " + m.path("var/lab-web/run") + " (",
		"would make " + m.path("var/lab-web/web") + " (",
		"would make " + m.path("var/lab-web/docs") + " (",
		"would make " + m.path("var/lab-web/data") + " (",
		"would make " + m.path("var/lab-web/secrets") + " (",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the dry run doesn't say %q:\n%s", want, out)
		}
	}
	if exists(m.path("var/lab-web")) || len(m.accounts()) != 0 {
		t.Errorf("a dry run made something of the web's: %v", m.accounts())
	}
}

// Without --web the set-up makes nothing of the web's, and says nothing of
// it: the live mini is set up for the web by a run that asks for it.
func TestWithoutItsOptionTheSetUpMakesNothingOfTheWebs(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)

	said := m.ok("setup", "--dry-run", "--release-key", k.signers)
	said += m.ok("setup", "--release-key", k.signers)
	said += m.ok("setup")

	nothingOfTheWebs(t, m, said)
}

// nothingOfTheWebs fails when the made-up machine holds, or a script said or
// asked for, anything of the web's.
func nothingOfTheWebs(t *testing.T, m *mini, said string) {
	t.Helper()
	if exists(m.path("var/lab-web")) {
		t.Error("/var/lab-web was made")
	}
	for name := range m.accounts() {
		if strings.Contains(name, "_labweb") {
			t.Errorf("the directory holds %s", name)
		}
	}
	for what, text := range map[string]string{"what was said": said, "what was asked of the machine": m.calls()} {
		for _, word := range []string{"_labweb", "lab-web"} {
			if strings.Contains(text, word) {
				t.Errorf("%s names %s:\n%s", what, word, text)
			}
		}
	}
}

// A Deploy runs no set-up, so it makes nothing of the web's either.
func TestADeployMakesNothingOfTheWebs(t *testing.T) {
	m, k, r := deployed(t)
	tag := "v0.2.0-rc.1"
	bundle(t, k, filepath.Join(r.dir, tag), tag, true)

	out := m.ok("deploy", "--from", r.from(tag), tag)

	if m.current() != tag {
		t.Fatalf("the mini runs %q, not %s\n%s", m.current(), tag, out)
	}
	nothingOfTheWebs(t, m, out)
}

// A Maintenance run runs the set-up in each of its halves, with no option.
func TestAMaintenanceRunMakesNothingOfTheWebs(t *testing.T) {
	t.Parallel()
	r := maintained(t)

	out := r.went()
	out += r.went("--after-restart")

	if n := strings.Count(r.report(), "setup: "); n == 0 {
		t.Fatalf("the Maintenance run ran no set-up:\n%s", r.report())
	}
	nothingOfTheWebs(t, r.mini, out+r.report())
}

// Only root writes in /var/lab-web, so a link in a folder's place is root's
// own mistake: the set-up refuses it before it changes anything.
func TestTheSetUpForTheWebRefusesALinkInAFoldersPlace(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	elsewhere := m.path("elsewhere")
	for _, d := range []string{elsewhere, m.path("var/lab-web")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(elsewhere, m.path("var/lab-web/secrets")); err != nil {
		t.Fatal(err)
	}

	out := m.refused("setup", "--web", "--release-key", k.signers)

	if !strings.Contains(out, m.path("var/lab-web/secrets")+" is a symbolic link") {
		t.Errorf("the refusal doesn't name the link:\n%s", out)
	}
	if got := mode(t, elsewhere); got != 0o755 {
		t.Errorf("the folder the link leads to was changed: %v", got)
	}
	if len(m.accounts()) != 0 || exists(m.path("var/lab")) || exists(m.path("var/lab-web/run")) {
		t.Errorf("the set-up changed something before it refused: %v", m.accounts())
	}
}
