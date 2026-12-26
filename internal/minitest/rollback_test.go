package minitest

import (
	"bytes"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// twoDeployed is a mini that ran old and now runs next, each a build it
// still keeps, with both databases and a labd that says what it is told.
func twoDeployed(t *testing.T) (m *mini, o *ops, r *release, old, next string) {
	t.Helper()
	var k key
	m, k, r = deployed(t)
	o = m.ops()
	m.databases()
	old, next = "v0.2.0", "v0.2.1"
	bundle(t, k, filepath.Join(r.dir, old), old, true)
	bundle(t, k, filepath.Join(r.dir, next), next, true)
	m.ok("deploy", "--from", r.from(old), old)
	m.ok("deploy", "--from", r.from(next), next)
	m.sql("labd.db", "INSERT INTO seen VALUES('after')")
	o.set(func(o *ops) { o.lines = nil })
	os.Remove(m.log)
	return m, o, r, old, next
}

// noDownload has curl refuse a bundle or its signature, wherever from, and
// write down that it was asked for one.
func (m *mini) noDownload() {
	m.t.Helper()
	curl, err := exec.LookPath("curl")
	if err != nil {
		m.t.Skip("no curl")
	}
	write(m.t, m.bin+"/curl", `#!/bin/bash
if [[ "$*" == *`+bundleName+`* ]]; then
  echo "curl for a bundle: $*" >> "$STUB_LOG"
  exit 22
fi
exec `+curl+` "$@"
`, 0o755)
}

// downloaded reports whether a bundle was asked for since noDownload.
func (m *mini) downloaded() bool {
	return exists(m.log) && strings.Contains(m.calls(), "curl for a bundle")
}

// beforeHolds stands in for the auto-deploy of a build from before versions
// were held: it reads no hold.
const beforeHolds = "#!/bin/bash\n# asks GitHub, and Deploys what is newer\n"

// --rollback goes back to an earlier version from the build the mini kept:
// nothing is downloaded, and it goes through a Deploy's own steps.
func TestRollbackPutsAnEarlierVersionBackFromItsBuild(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	o.set(func(o *ops) { o.drain = []string{"1 0", "0 0"} })
	m.noDownload()

	out := m.ok("deploy", "--rollback", old)

	if m.current() != old || !m.loaded() {
		t.Fatalf("the mini runs %q (loaded %v), not %s\n%s", m.current(), m.loaded(), old, out)
	}
	if m.downloaded() {
		t.Errorf("going back asked for a bundle:\n%s", m.calls())
	}
	order(t, m.calls(),
		"ops POST /agents/line Deploy of "+old+" on the mini: started, going back from "+next,
		"ops POST /drain", "ops POST /drain",
		"launchctl bootout system/"+labdLabel,
		"as-lab sqlite3 "+m.path("var/lab/data/labd.db"),
		"as-lab sqlite3 "+m.path("var/lab/data/reports.db"),
		"launchctl bootstrap system "+m.path("Library/LaunchDaemons/"+labdLabel+".plist"),
		"ops GET /parts",
		"ops POST /agents/line Deployed "+old+" on the mini",
	)
	if !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Errorf("builds kept: %v", m.builds())
	}
	// Neither release says "No way back.": what arrived since stays.
	if got := m.sql("labd.db", "SELECT group_concat(what, ', ') FROM seen"); got != "before, after" {
		t.Errorf("labd.db holds %q after going back\n%s", got, out)
	}
}

// The version a Deploy went back from is held, and --holds lists it with
// when and why: "Agents" is told so, with the command that clears it.
func TestRollbackHoldsTheVersionItWentBackFrom(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	if out := m.holds(); !strings.Contains(out, noHold) {
		t.Fatalf("before any hold, --holds says:\n%s", out)
	}

	out := m.ok("deploy", "--rollback", old)

	holds := m.holds()
	if !regexp.MustCompile(regexp.QuoteMeta(next)+` is held since \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ: a Deploy went back from it to `+regexp.QuoteMeta(old)).MatchString(holds) || lines(holds) != 1 {
		t.Errorf("--holds after going back from %s says:\n%s", next, holds)
	}
	clear := "sudo scripts/mini/deploy --clear-hold " + next
	got := o.told()
	if len(got) != 2 || !strings.Contains(got[1], "Deployed "+old+" on the mini") || !strings.Contains(got[1], next+" is held") || !strings.Contains(got[1], clear) {
		t.Errorf("\"Agents\" was told %q\n%s", got, out)
	}
	if strings.Contains(got[1], "kept as the way back") {
		t.Errorf("the version it went back from is called the way back: %q", got[1])
	}
}

// A version the mini keeps no build of is refused before anything is
// asked of labd, with the builds it does keep named.
func TestRollbackRefusesAVersionTheMiniKeepsNoBuildOf(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	m.noDownload()

	out := m.refused("deploy", "--rollback", "v0.1.9")

	if !strings.Contains(out, "the mini keeps no build of v0.1.9") || !strings.Contains(out, "it keeps "+old+" and "+next) || !strings.Contains(out, "nothing was changed") {
		t.Errorf("the refusal says:\n%s", out)
	}
	if m.current() != next || !m.loaded() || !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Errorf("the mini runs %q (loaded %v), builds %v", m.current(), m.loaded(), m.builds())
	}
	if calls := m.calls(); strings.Contains(calls, "launchctl boot") || strings.Contains(calls, "ops ") || m.downloaded() || len(o.told()) != 0 {
		t.Errorf("a refused version reached labd or launchd, or was downloaded:\n%s", calls)
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("a refused version left a hold:\n%s", holds)
	}
	if exists(m.path("usr/local/lab/.deploying")) {
		t.Error("the Deploy's lock was left behind")
	}
}

// unwell makes a build the mini keeps one whose labd no longer answers.
func (m *mini) unwell(tag string) {
	m.t.Helper()
	labd := m.path("usr/local/lab/builds/" + tag + "/bin/labd")
	write(m.t, labd, read(m.t, labd)+"# unhealthy\n", 0o755)
}

// An earlier version that fails its check after the switch leaves things as
// they were: the version that ran runs again, the earlier build stays for
// another try, and nothing is held.
func TestARollbackWhoseCheckFailsLeavesThingsAsTheyWere(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	m.unwell(old)

	out := m.refused("deploy", "--rollback", old)

	if m.current() != next || !m.loaded() {
		t.Fatalf("the mini runs %q (loaded %v), not %s\n%s", m.current(), m.loaded(), next, out)
	}
	if got := read(t, m.path("Library/LaunchDaemons/"+labdLabel+".plist")); !strings.Contains(got, next) {
		t.Errorf("labd's LaunchDaemon file is not %s's: %q", next, got)
	}
	if !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Errorf("builds kept: %v, want the earlier one still there", m.builds())
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("a failed way back left a hold:\n%s", holds)
	}
	if got := m.sql("labd.db", "SELECT group_concat(what, ', ') FROM seen"); got != "before, after" {
		t.Errorf("labd.db holds %q\n%s", got, out)
	}
	if !strings.Contains(out, "labd of "+old+" failed its check") || !strings.Contains(out, next+" is back and answers") {
		t.Errorf("no word of what happened:\n%s", out)
	}
	got := o.told()
	if len(got) != 2 || !strings.Contains(got[1], "Deploy of "+old+" on the mini failed its check: "+next+" is back and answers") || strings.Contains(got[1], "is held") {
		t.Errorf("\"Agents\" was told %q", got)
	}
	if out, code := m.run("deploy", "--from", "file:///nowhere", next); code != 0 || !strings.Contains(out, "already") {
		t.Errorf("the version put back does not answer: exit %d\n%s", code, out)
	}
}

// Going back that stops before the switch, jobs still running after its
// wait, keeps the earlier build as well: it was not this Deploy's to remove.
func TestARollbackThatDoesNotGoOnKeepsTheEarlierBuild(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	o.set(func(o *ops) { o.drain = []string{"2 1"} })

	out := m.refused("deploy", "--wait", "0", "--rollback", old)

	if m.current() != next || !m.loaded() || !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Fatalf("the mini runs %q (loaded %v), builds %v\n%s", m.current(), m.loaded(), m.builds(), out)
	}
	if strings.Contains(m.calls(), "launchctl boot") {
		t.Errorf("a service was touched:\n%s", m.calls())
	}
	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], "did not go on") {
		t.Errorf("\"Agents\" was told %q", got)
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("going back that did not go on left a hold:\n%s", holds)
	}
}

// The same when it is cut off while it waits for jobs to end.
func TestARollbackCutOffDuringTheDrainKeepsTheEarlierBuild(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	o.set(func(o *ops) { o.drain = []string{"1 0"} })

	var out bytes.Buffer
	cmd := exec.Command(filepath.Join(m.tree, "scripts", "mini", "deploy"), "--rollback", old)
	cmd.Env = append(append([]string{}, m.env...), "LAB_DRAIN_STEP=1")
	cmd.Dir = filepath.Dir(m.tree)
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(30 * time.Second); !strings.Contains(m.calls(), "ops POST /drain"); time.Sleep(time.Millisecond) {
		if time.Now().After(end) {
			cmd.Process.Kill()
			t.Fatalf("the Deploy never drained\n%s", out.String())
		}
	}
	cmd.Process.Signal(syscall.SIGTERM)
	if err := cmd.Wait(); err == nil {
		t.Errorf("a Deploy cut off ended well\n%s", out.String())
	}

	if m.current() != next || !m.loaded() || !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Fatalf("the mini runs %q (loaded %v), builds %v\n%s", m.current(), m.loaded(), m.builds(), out.String())
	}
	order(t, m.calls(), "ops POST /drain", "ops DELETE /drain")
	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], "stopped before anything was switched: "+next+" runs as before") {
		t.Errorf("\"Agents\" was told %q", got)
	}
}

// --rollback only goes back: a version no older than the one that runs is
// refused though the mini keeps its build, and so is going back from nothing.
func TestRollbackRefusesAVersionThatIsNotOlderThanWhatRuns(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	m.ok("deploy", "--rollback", old)
	o.set(func(o *ops) { o.lines = nil })
	os.Remove(m.log)

	out := m.refused("deploy", "--rollback", next)

	if !strings.Contains(out, next+" is not older than "+old+", which runs") || !strings.Contains(out, "nothing was changed") {
		t.Errorf("the refusal says:\n%s", out)
	}
	if m.current() != old || !m.loaded() || strings.Contains(m.calls(), "launchctl boot") || len(o.told()) != 0 {
		t.Errorf("the mini runs %q (loaded %v) after the refusal:\n%s", m.current(), m.loaded(), m.calls())
	}

	// The version that runs is where the mini is already.
	if out := m.ok("deploy", "--rollback", old); !strings.Contains(out, old+" is already the running build") || strings.Contains(m.calls(), "launchctl boot") {
		t.Errorf("going back to the version that runs:\n%s", out)
	}

	// With no build running there is nothing to go back from.
	if err := os.Remove(m.path("usr/local/lab/current")); err != nil {
		t.Fatal(err)
	}
	out = m.refused("deploy", "--rollback", old)
	if !strings.Contains(out, "no build runs") || m.current() != "" || strings.Contains(m.calls(), "launchctl boot") {
		t.Errorf("with nothing running, the mini runs %q:\n%s", m.current(), out)
	}
	if holds := m.holds(); lines(holds) != 1 || !strings.Contains(holds, next+" is held") {
		t.Errorf("the refusals changed the holds:\n%s", holds)
	}
}

// The dry run says each step of going back and what it would hold, and
// changes nothing; it refuses what going back refuses.
func TestRollbackDryRunSaysItsStepsAndChangesNothing(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	m.noDownload()

	out := m.ok("deploy", "--dry-run", "--rollback", old)

	for _, want := range []string{
		"would go back to the build kept at " + m.path("usr/local/lab/builds/"+old) + ": nothing is downloaded",
		"would tell \"Agents\" and drain jobs",
		"would stop labd and copy",
		"would switch " + m.path("usr/local/lab/current") + " from " + next + " to " + old,
		"would restart " + labdLabel,
		"and put " + next + " back if it does not answer",
		"would hold " + next + ": the auto-deploy would not take it again until the hold is cleared",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the dry run doesn't say %q:\n%s", want, out)
		}
	}
	if strings.Contains(out, "would unpack") || strings.Contains(out, "signature") {
		t.Errorf("the dry run speaks of a bundle:\n%s", out)
	}
	if m.current() != next || !m.loaded() || !reflect.DeepEqual(m.builds(), []string{old, next}) || exists(m.log) || len(o.told()) != 0 {
		t.Errorf("a dry run changed the mini: current %q, builds %v, \"Agents\" told %q", m.current(), m.builds(), o.told())
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("a dry run left a hold:\n%s", holds)
	}

	out = m.refused("deploy", "--dry-run", "--rollback", "v0.1.9")
	if !strings.Contains(out, "the mini keeps no build of v0.1.9") {
		t.Errorf("the dry run of a version with no build says:\n%s", out)
	}
}

// Going back from a release that says "No way back." does to the databases
// what a Deploy of an older version over it does, and no more: they go back
// as they were before that release, and what arrived since is lost.
func TestRollbackFromANoWayBackReleasePutsTheDatabasesBack(t *testing.T) {
	m, o, _, old, mark := marked(t)
	m.sql("reports.db", "INSERT INTO seen VALUES('after')")

	out := m.ok("deploy", "--rollback", old)

	if m.current() != old || !m.loaded() {
		t.Fatalf("the mini runs %q (loaded %v)\n%s", m.current(), m.loaded(), out)
	}
	for _, db := range []string{"labd.db", "reports.db"} {
		if got := m.sql(db, "SELECT group_concat(what, ', ') FROM seen"); got != "before" {
			t.Errorf("%s holds %q, want what it held before %s\n%s", db, got, mark, out)
		}
	}
	got := strings.Join(o.told(), "\n")
	if !strings.Contains(got, "as they were before "+mark) || !strings.Contains(got, "what arrived since is lost") || !strings.Contains(got, mark+" is held") {
		t.Errorf("\"Agents\" was told %q", got)
	}
	if !m.daemonLoaded(litestreamLabel) {
		t.Error("Litestream does not run again")
	}
}

// When the earlier version then fails its check, the marked release runs
// again on the databases it had.
func TestARollbackThatFailsOverANoWayBackReleaseLeavesItItsDatabases(t *testing.T) {
	m, _, _, old, mark := marked(t)
	m.sql("reports.db", "INSERT INTO seen VALUES('after')")
	m.unwell(old)

	out := m.refused("deploy", "--rollback", old)

	if !strings.Contains(out, "labd of "+old+" failed its check") || !strings.Contains(out, "the databases go back as "+mark+" had them") {
		t.Fatalf("it did not go as far as the earlier version's check:\n%s", out)
	}
	if m.current() != mark || !m.loaded() {
		t.Fatalf("the mini runs %q (loaded %v)\n%s", m.current(), m.loaded(), out)
	}
	for _, db := range []string{"labd.db", "reports.db"} {
		if got := m.sql(db, "SELECT group_concat(what, ', ') FROM seen"); got != "before, after" {
			t.Errorf("%s holds %q, want what %s had\n%s", db, got, mark, out)
		}
		if exists(m.path("var/lab/data/" + db + ".restored")) {
			t.Errorf("%s.restored is left beside the databases", db)
		}
	}
	if !reflect.DeepEqual(m.builds(), []string{old, mark}) {
		t.Errorf("builds kept: %v", m.builds())
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("a failed way back left a hold:\n%s", holds)
	}
}

// With no copy of the databases from before the marked release there is no
// going back from it, by --rollback either: refused while labd still runs.
func TestRollbackFromANoWayBackReleaseWithNoCopyIsRefused(t *testing.T) {
	m, o, _, old, mark := marked(t)
	if err := os.RemoveAll(m.path("var/lab/before-deploy/" + mark)); err != nil {
		t.Fatal(err)
	}

	out := m.refused("deploy", "--rollback", old)

	theMarkedReleasesDatabases(t, m, mark, out)
	if exists(m.log) || len(o.told()) != 0 {
		t.Errorf("labd was drained or stopped, or \"Agents\" told %q", o.told())
	}
	if !strings.Contains(out, mark+` says "No way back."`) || !strings.Contains(out, "no copy") {
		t.Errorf("no word of why:\n%s", out)
	}
}

// Another Deploy that ends as this one starts can remove the build it goes
// back to: what the mini keeps is looked at again once it holds the lock.
func TestRollbackLooksForTheBuildAgainOnceItHoldsTheLock(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	write(t, m.bin+"/mkdir", `#!/bin/bash
if [[ "$*" == *"/.deploying" ]]; then rm -rf "`+m.path("usr/local/lab/builds/"+old)+`"; fi
exec /bin/mkdir "$@"
`, 0o755)

	out := m.refused("deploy", "--rollback", old)

	if !strings.Contains(out, "the mini keeps no build of "+old) || !strings.Contains(out, "nothing was changed") {
		t.Errorf("the refusal says:\n%s", out)
	}
	if m.current() != next || !m.loaded() || exists(m.log) || len(o.told()) != 0 || exists(m.path("usr/local/lab/.deploying")) {
		t.Errorf("the mini runs %q (loaded %v); \"Agents\" told %q\n%s", m.current(), m.loaded(), o.told(), out)
	}
}

// A build the mini keeps only part of is refused like a bundle with that
// part missing, before anything is asked of labd.
func TestRollbackRefusesABuildThatIsNotWhole(t *testing.T) {
	for _, c := range []struct{ gone, said string }{
		{"VERSION", "has no VERSION"},
		{"bin/labd", "has no bin/labd"},
		{"deploy/" + labdLabel + ".plist", "has no LaunchDaemon file for labd"},
		{"deploy/cloudflared.yml", "has no route file for the tunnel"},
	} {
		t.Run(c.gone, func(t *testing.T) {
			m, o, _, old, next := twoDeployed(t)
			if err := os.Remove(m.path("usr/local/lab/builds/" + old + "/" + c.gone)); err != nil {
				t.Fatal(err)
			}

			out := m.refused("deploy", "--rollback", old)

			if !strings.Contains(out, "the build kept of "+old+" "+c.said) {
				t.Errorf("the refusal says:\n%s", out)
			}
			calls := m.calls()
			if m.current() != next || !m.loaded() || strings.Contains(calls, "launchctl boot") || strings.Contains(calls, "ops ") || len(o.told()) != 0 || exists(m.path("usr/local/lab/.deploying")) {
				t.Errorf("the mini runs %q (loaded %v); \"Agents\" told %q\n%s", m.current(), m.loaded(), o.told(), calls)
			}
			if !reflect.DeepEqual(m.builds(), []string{old, next}) {
				t.Errorf("builds kept: %v", m.builds())
			}
		})
	}
}

// A build from before versions were held has an auto-deploy that reads no
// hold, and would take the version left again within minutes: going back to
// one is refused while the auto-deploy runs, with the command that stops it.
func TestRollbackToABuildFromBeforeHoldsIsRefusedWhileTheAutoDeployRuns(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	write(t, m.path("usr/local/lab/builds/"+old+"/scripts/mini/auto-deploy"), beforeHolds, 0o755)
	m.load(autoDeployLabel)
	said := old + " is from before versions were held: its own auto-deploy reads no hold, and would take " + next + " again at its next run. Stop the auto-deploy (sudo launchctl bootout system/" + autoDeployLabel + "), then go back again: nothing was changed"

	for _, args := range [][]string{{"--dry-run", "--rollback", old}, {"--rollback", old}} {
		out := m.refused("deploy", args...)
		if !strings.Contains(out, said) {
			t.Errorf("deploy %v says:\n%s", args, out)
		}
	}

	calls := m.calls()
	if m.current() != next || !m.loaded() || strings.Contains(calls, "launchctl boot") || strings.Contains(calls, "ops ") || len(o.told()) != 0 {
		t.Errorf("the mini runs %q (loaded %v); \"Agents\" told %q\n%s", m.current(), m.loaded(), o.told(), calls)
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("a refusal left a hold:\n%s", holds)
	}
	if exists(m.path("usr/local/lab/.deploying")) {
		t.Error("the Deploy's lock was left behind")
	}
}

// A build with no auto-deploy at all, or one that cannot run, shows none
// that reads the versions held either: it is taken for no better.
func TestRollbackToABuildThatShowsNoAutoDeployIsRefusedWhileTheAutoDeployRuns(t *testing.T) {
	for _, c := range []struct {
		name string
		make func(t *testing.T, autoDeploy string)
	}{
		{"it has none", func(t *testing.T, autoDeploy string) {
			if err := os.Remove(autoDeploy); err != nil {
				t.Fatal(err)
			}
		}},
		{"its own cannot run", func(t *testing.T, autoDeploy string) {
			if err := os.Chmod(autoDeploy, 0o644); err != nil {
				t.Fatal(err)
			}
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			m, o, _, old, next := twoDeployed(t)
			c.make(t, m.path("usr/local/lab/builds/"+old+"/scripts/mini/auto-deploy"))
			m.load(autoDeployLabel)

			out := m.refused("deploy", "--rollback", old)

			if !strings.Contains(out, old+" is from before versions were held") || !strings.Contains(out, "nothing was changed") {
				t.Errorf("the refusal says:\n%s", out)
			}
			if calls := m.calls(); m.current() != next || !m.loaded() || strings.Contains(calls, "launchctl boot") || len(o.told()) != 0 {
				t.Errorf("the mini runs %q (loaded %v); \"Agents\" told %q\n%s", m.current(), m.loaded(), o.told(), calls)
			}
		})
	}
}

// With the auto-deploy stopped it goes back, holds the version left all the
// same, and says that the hold is not read while that build runs.
func TestRollbackToABuildFromBeforeHoldsGoesOnOnceTheAutoDeployIsStopped(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	write(t, m.path("usr/local/lab/builds/"+old+"/scripts/mini/auto-deploy"), beforeHolds, 0o755)

	if out := m.ok("deploy", "--dry-run", "--rollback", old); !strings.Contains(out, "would hold "+next+", a hold the auto-deploy of "+old+" would not read") || strings.Contains(out, "would not take it again") {
		t.Errorf("the dry run does not say it:\n%s", out)
	}
	out := m.ok("deploy", "--rollback", old)

	if m.current() != old || !m.loaded() {
		t.Fatalf("the mini runs %q (loaded %v)\n%s", m.current(), m.loaded(), out)
	}
	got := o.told()
	if len(got) != 2 || !strings.Contains(got[1], next+" is held, but "+old+" is from before versions were held: its own auto-deploy and Maintenance run read no hold, and take "+next+" again when they next run. To keep "+old+", keep the auto-deploy stopped (a restart of the mini or the set-up starts it again): sudo launchctl bootout system/"+autoDeployLabel) || strings.Contains(got[1], "does not take it again") {
		t.Errorf("\"Agents\" was told %q", got)
	}
	if holds := m.holds(); !strings.Contains(holds, next+" is held") {
		t.Errorf("the hold was not written all the same:\n%s", holds)
	}
}

// The command a script gives to clear a hold is of the Deploy beside it,
// which knows holds as it does. After going back to a build from before
// versions were held, the Deployed build's own Deploy does not.
func TestTheCommandThatClearsAHoldIsOfADeployThatKnowsHolds(t *testing.T) {
	m, _, _, old, next := twoDeployed(t)
	write(t, m.path("usr/local/lab/builds/"+old+"/scripts/mini/auto-deploy"), beforeHolds, 0o755)
	m.ok("deploy", "--rollback", old)

	// From a checkout, as the README writes it.
	if holds := m.holds(); !strings.Contains(holds, next+" is held since ") || !strings.HasSuffix(holds, "To clear it: sudo scripts/mini/deploy --clear-hold "+next+"\n") {
		t.Errorf("--holds from a checkout says:\n%s", holds)
	}

	// From the build kept of the version left, by that build's path.
	kept := m.path("usr/local/lab/builds/" + next + "/scripts/mini")
	for _, f := range []string{"deploy", "lib.sh"} {
		write(t, filepath.Join(kept, f), read(t, filepath.Join(m.tree, "scripts", "mini", f)), 0o755)
	}
	holds := m.inBuild("builds/"+next, "deploy", "--holds")
	clear := kept + "/deploy --clear-hold " + next
	if !strings.HasSuffix(holds, "To clear it: sudo "+clear+"\n") {
		t.Fatalf("--holds from the build kept of %s says:\n%s", next, holds)
	}
	args := strings.Fields(clear)
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Env = m.env
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%s: %v\n%s", clear, err, out)
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("the holds after the command it gave:\n%s", holds)
	}
}

// The auto-deploy of this tree reads the holds: going back to a build that
// carries it says nothing of the kind.
func TestRollbackToABuildWhoseAutoDeployReadsHoldsSaysTheVersionIsHeld(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	write(t, m.path("usr/local/lab/builds/"+old+"/scripts/mini/auto-deploy"), read(t, filepath.Join(m.tree, "scripts", "mini", "auto-deploy")), 0o755)

	out := m.ok("deploy", "--rollback", old)

	got := o.told()
	if len(got) != 2 || !strings.Contains(got[1], next+" is held: the auto-deploy does not take it again") || strings.Contains(out, "from before versions were held") {
		t.Errorf("\"Agents\" was told %q\n%s", got, out)
	}
}

// Going back that fails its check and is cut off on its way back runs the
// way back to its end: things are as they were.
func TestARollbackCutOffOnItsWayBackLeavesThingsAsTheyWere(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	m.unwell(old)
	m.onSwitch(next, waitsThere)

	out, code := m.stoppedThere("--rollback", old)

	if code != 1 || m.current() != next || !m.loaded() {
		t.Fatalf("exit %d; the mini runs %q (loaded %v), not %s\n%s", code, m.current(), m.loaded(), next, out)
	}
	if !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Errorf("builds kept: %v", m.builds())
	}
	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], "failed its check: "+next+" is back and answers") {
		t.Errorf("\"Agents\" was told %q\n%s", got, out)
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("the holds after it:\n%s", holds)
	}
	if exists(m.path("usr/local/lab/.deploying")) {
		t.Error("the Deploy's lock was left behind")
	}
}

// A stop that comes between the two databases' going back, on the way back
// over a release that says "No way back.", does not leave one of each: both
// are as that release had them, and it runs again. No more does a terminal
// that closes there.
func TestAStopBetweenTheDatabasesGoingBackLeavesBothAsTheyWere(t *testing.T) {
	for _, c := range []struct {
		name string
		cut  func(*mini, ...string) (string, int)
	}{
		{"a stop", (*mini).stoppedThere},
		{"its terminal closes", (*mini).leftThere},
	} {
		t.Run(c.name, func(t *testing.T) {
			m, o, _, old, mark := marked(t)
			m.sql("reports.db", "INSERT INTO seen VALUES('after')")
			m.unwell(old)
			// The copies this Deploy made are renamed back, labd.db first.
			write(t, m.bin+"/as-lab", `#!/bin/bash
echo "as-lab $*" >> "$STUB_LOG"
if [[ "$*" == *" into-place "*"/before-deploy/`+old+`/labd.db "* ]]; then
  `+waitsThere+`
fi
exec "$@"
`, 0o755)

			out, code := c.cut(m, "--rollback", old)

			if code != 1 || m.current() != mark || !m.loaded() {
				t.Fatalf("exit %d; the mini runs %q (loaded %v), not %s\n%s", code, m.current(), m.loaded(), mark, out)
			}
			for _, db := range []string{"labd.db", "reports.db"} {
				if got := m.sql(db, "SELECT group_concat(what, ', ') FROM seen"); got != "before, after" {
					t.Errorf("%s holds %q, want what %s had\n%s", db, got, mark, out)
				}
			}
			if got := o.told(); len(got) != 2 || !strings.Contains(got[1], mark+" is back and answers. The databases are as "+mark+" had them.") {
				t.Errorf("\"Agents\" was told %q\n%s", got, out)
			}
			if exists(m.path("usr/local/lab/.deploying")) {
				t.Error("the Deploy's lock was left behind")
			}
		})
	}
}

// A stop that comes as a Deploy makes its lock is heeded once the lock is
// noted: none is left behind to refuse every Deploy after it. A stop from
// the terminal reaches mkdir as well as the Deploy.
func TestADeployStoppedAsItMakesItsLockLeavesNone(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	write(t, m.bin+"/mkdir", `#!/bin/bash
/bin/mkdir "$@"
made=$?
[[ "$*" != *"/.deploying" ]] || kill -TERM "$PPID" "$$"
exit "$made"
`, 0o755)

	out, code := m.run("deploy", "--rollback", old)

	if code != 143 {
		t.Errorf("exit %d, want that of a Deploy that was stopped\n%s", code, out)
	}
	if exists(m.path("usr/local/lab/.deploying")) {
		t.Errorf("the Deploy's lock was left behind\n%s", out)
	}
	if m.current() != next || !m.loaded() || strings.Contains(m.calls(), "launchctl boot") || len(o.told()) != 0 {
		t.Errorf("the mini runs %q (loaded %v); \"Agents\" told %q\n%s", m.current(), m.loaded(), o.told(), m.calls())
	}
}

// Going back that fails once the earlier version answers and is held, as it
// lists the builds to remove the oldest, has gone back all the same:
// "Agents" is told so, with the hold.
func TestARollbackWhoseLastStepsFailIsToldWithItsHold(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	write(t, m.bin+"/ls", `#!/bin/bash
[[ "$*" != "-1t "*"/usr/local/lab/builds" ]] || { echo "ls: failed" >&2; exit 1; }
exec /bin/ls "$@"
`, 0o755)

	out := m.refused("deploy", "--rollback", old)

	if m.current() != old || !m.loaded() {
		t.Fatalf("the mini runs %q (loaded %v), not %s\n%s", m.current(), m.loaded(), old, out)
	}
	got := o.told()
	if len(got) != 2 || !strings.Contains(got[1], "Deployed "+old+" on the mini, and the Deploy ended before its last steps were done (exit 1). It went back from "+next+". "+next+" is held") {
		t.Errorf("\"Agents\" was told %q\n%s", got, out)
	}
	if holds := m.holds(); !strings.Contains(holds, next+" is held") {
		t.Errorf("the holds after it:\n%s", holds)
	}
	if !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Errorf("builds kept: %v", m.builds())
	}
}

// Going back that fails leaves the earlier build as old as it was: it is
// still the first to go when a fourth build comes, not the one between.
func TestARollbackThatFailsLeavesTheEarlierBuildTheFirstToGo(t *testing.T) {
	m, k, r := deployed(t)
	tags := []string{"v0.2.0", "v0.2.1", "v0.2.2", "v0.2.3"}
	for _, tag := range tags {
		bundle(t, k, filepath.Join(r.dir, tag), tag, true)
	}
	for _, tag := range tags[:3] {
		m.ok("deploy", "--from", r.from(tag), tag)
	}
	m.unwell(tags[0])
	out := m.refused("deploy", "--rollback", tags[0])
	if !strings.Contains(out, "labd of "+tags[0]+" failed its check") || !strings.Contains(out, tags[2]+" is back and answers") {
		t.Fatalf("it did not go as far as the earlier version's check:\n%s", out)
	}
	if m.current() != tags[2] || !reflect.DeepEqual(m.builds(), tags[:3]) {
		t.Fatalf("the mini runs %q, builds %v\n%s", m.current(), m.builds(), out)
	}

	m.ok("deploy", "--from", r.from(tags[3]), tags[3])

	if !reflect.DeepEqual(m.builds(), tags[1:]) {
		t.Errorf("builds kept: %v, want %v", m.builds(), tags[1:])
	}
}

// Going back that nobody reads any more while it waits for the jobs that
// run is cut off there, where no failed command would end it: labd is not
// stopped for a Deploy with nobody left to say it to, and jobs start again.
func TestARollbackNobodyReadsAnyMoreWhileItDrainsStopsBeforeTheSwitch(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	o.set(func(o *ops) { o.drain = []string{"1 0", "0 0"} })
	curl, err := exec.LookPath("curl")
	if err != nil {
		t.Skip("no curl")
	}
	// What labd answers the drain is said next: a job still runs.
	write(t, m.bin+"/curl", `#!/bin/bash
if [[ "$*" == *"-X POST "*"/drain" && ! -e $STUB_STATE/there ]]; then
  `+waitsThere+`
fi
exec `+curl+` "$@"
`, 0o755)

	out, code := m.unreadThere("--rollback", old)

	if code == 0 || m.current() != next || !m.loaded() {
		t.Fatalf("exit %d; the mini runs %q (loaded %v), not %s\n%s", code, m.current(), m.loaded(), next, out)
	}
	if strings.Contains(m.calls(), "launchctl bootout system/"+labdLabel) {
		t.Errorf("labd was stopped:\n%s", m.calls())
	}
	order(t, m.calls(), "ops POST /drain", "ops DELETE /drain")
	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], "stopped before anything was switched: "+next+" runs as before") {
		t.Errorf("\"Agents\" was told %q\n%s", got, out)
	}
	if exists(m.path("usr/local/lab/.deploying")) {
		t.Error("the Deploy's lock was left behind")
	}
}

// A Deploy stopped while it drains tells what its lift of the drain left,
// and asks for no lift after it told that.
func TestADeployStoppedWhileItDrainsTellsWhatItsLiftLeft(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	o.set(func(o *ops) { o.drain = []string{"1 0", "0 0"} })
	curl, err := exec.LookPath("curl")
	if err != nil {
		t.Skip("no curl")
	}
	write(t, m.bin+"/curl", `#!/bin/bash
if [[ "$*" == *"-X POST "*"/drain" && ! -e $STUB_STATE/there ]]; then
  `+waitsThere+`
fi
if [[ "$*" == *"-X DELETE "*"/drain" ]]; then
  n=$(( $(cat "$STUB_STATE/lifts" 2>/dev/null || echo 0) + 1 ))
  echo "$n" > "$STUB_STATE/lifts"
  (( n > 2 )) || exit 7
fi
exec `+curl+` "$@"
`, 0o755)

	out, _ := m.stoppedThere("--rollback", old)

	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], next+" runs as before, but labd did not answer either lift of the drain") {
		t.Errorf("\"Agents\" was told %q\n%s", got, out)
	}
	if strings.Contains(m.calls(), "ops DELETE /drain") {
		t.Errorf("the drain was lifted after \"Agents\" heard it may not be:\n%s", m.calls())
	}
}

// A lift of the drain that did not reach labd is asked for once more: labd
// is not left starting no job.
func TestALiftOfTheDrainThatDidNotReachLabdIsTriedAgain(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	o.set(func(o *ops) { o.drain = []string{"2 1"} })
	curl, err := exec.LookPath("curl")
	if err != nil {
		t.Skip("no curl")
	}
	write(t, m.bin+"/curl", `#!/bin/bash
if [[ "$*" == *"-X DELETE "*"/drain" && ! -f $STUB_STATE/lift-failed ]]; then
  touch "$STUB_STATE/lift-failed"
  exit 7
fi
exec `+curl+` "$@"
`, 0o755)

	out := m.refused("deploy", "--wait", "0", "--rollback", old)

	if !exists(filepath.Join(filepath.Dir(m.root), "state", "lift-failed")) {
		t.Fatalf("the drain was never lifted\n%s", out)
	}
	if n := strings.Count(m.calls(), "ops DELETE /drain"); n != 1 {
		t.Errorf("labd took the lift of the drain %d times, want once\n%s", n, m.calls())
	}
	if m.current() != next || !m.loaded() {
		t.Errorf("the mini runs %q (loaded %v)\n%s", m.current(), m.loaded(), out)
	}
	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], "did not go on") {
		t.Errorf("\"Agents\" was told %q", got)
	}
}

// A lift of the drain that labd takes neither time is not told as done:
// labd still starts no job, and "Agents" hears what clears it.
func TestALiftOfTheDrainThatLabdNeverTakesIsToldSo(t *testing.T) {
	m, o, _, old, _ := twoDeployed(t)
	o.set(func(o *ops) { o.drain = []string{"2 1"} })
	curl, err := exec.LookPath("curl")
	if err != nil {
		t.Skip("no curl")
	}
	write(t, m.bin+"/curl", `#!/bin/bash
[[ "$*" != *"-X DELETE "*"/drain" ]] || exit 7
exec `+curl+` "$@"
`, 0o755)

	m.refused("deploy", "--wait", "0", "--rollback", old)

	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], "did not go on") || strings.Contains(got[1], "jobs start again") ||
		!strings.Contains(got[1], "labd did not answer either lift of the drain: it may start no job until it restarts") || !strings.Contains(got[1], "kickstart -k system/"+labdLabel) {
		t.Errorf("\"Agents\" was told %q", got)
	}
}

// A lift of the drain that a stop cuts off on its way is done again before
// the Deploy ends: labd is not left starting no job.
func TestALiftOfTheDrainThatAStopCutsOffIsDoneAgain(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	o.set(func(o *ops) { o.drain = []string{"2 1"} })
	curl, err := exec.LookPath("curl")
	if err != nil {
		t.Skip("no curl")
	}
	// The first lift never reaches labd, as one the stop ended as well.
	write(t, m.bin+"/curl", `#!/bin/bash
if [[ "$*" == *"-X DELETE "*"/drain" && ! -e $STUB_STATE/there ]]; then
  `+waitsThere+`
  exit 7
fi
exec `+curl+` "$@"
`, 0o755)

	out, code := m.stoppedThere("--wait", "0", "--rollback", old)

	if code != 143 || m.current() != next || !m.loaded() {
		t.Fatalf("exit %d; the mini runs %q (loaded %v)\n%s", code, m.current(), m.loaded(), out)
	}
	if !strings.Contains(m.calls(), "ops DELETE /drain") {
		t.Errorf("labd never took the lift of the drain\n%s", m.calls())
	}
	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], "stopped before anything was switched") {
		t.Errorf("\"Agents\" was told %q", got)
	}
	if exists(m.path("usr/local/lab/.deploying")) {
		t.Error("the Deploy's lock was left behind")
	}
}

// Going back whose terminal closes once labd of the running version is
// stopped leaves things as they were all the same.
func TestARollbackWhoseTerminalClosesLeavesThingsAsTheyWere(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	m.onSwitch(old, waitsThere)

	out, code := m.leftThere("--rollback", old)

	if code == 0 || m.current() != next || !m.loaded() {
		t.Fatalf("exit %d; the mini runs %q (loaded %v), not %s\n%s", code, m.current(), m.loaded(), next, out)
	}
	if !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Errorf("builds kept: %v", m.builds())
	}
	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], next+" is back and answers") {
		t.Errorf("\"Agents\" was told %q\n%s", got, out)
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("the holds after it:\n%s", holds)
	}
	if exists(m.path("usr/local/lab/.deploying")) {
		t.Error("the Deploy's lock was left behind")
	}
}

// Going back that says what it does into a pipe, as over ssh with no
// terminal, is not ended where it stands when the pipe closes, with labd
// stopped and its lock left to refuse every Deploy after: it leaves things
// as they were then too.
func TestARollbackNobodyReadsAnyMoreLeavesThingsAsTheyWere(t *testing.T) {
	m, o, _, old, next := twoDeployed(t)
	// labd is stopped by then, and each database's copy is said next.
	write(t, m.bin+"/as-lab", `#!/bin/bash
echo "as-lab $*" >> "$STUB_LOG"
if [[ "$*" == "rm -rf "*"/before-deploy/`+old+`" ]]; then
  `+waitsThere+`
fi
exec "$@"
`, 0o755)

	out, code := m.unreadThere("--rollback", old)

	if code == 0 || m.current() != next || !m.loaded() {
		t.Fatalf("exit %d; the mini runs %q (loaded %v), not %s\n%s", code, m.current(), m.loaded(), next, out)
	}
	if !reflect.DeepEqual(m.builds(), []string{old, next}) {
		t.Errorf("builds kept: %v", m.builds())
	}
	if got := o.told(); len(got) != 2 || !strings.Contains(got[1], next+" is back and answers") {
		t.Errorf("\"Agents\" was told %q\n%s", got, out)
	}
	if holds := m.holds(); !strings.Contains(holds, noHold) {
		t.Errorf("the holds after it:\n%s", holds)
	}
	if exists(m.path("usr/local/lab/.deploying")) {
		t.Error("the Deploy's lock was left behind")
	}
}

// Rolling back from a release whose Signal sender LaunchDaemon runs
// signal-daemon to an earlier build that carries none: refused before
// switching if that build has no fallback LaunchDaemon file; disclosed on a
// dry run; restores that build's file and reloads the sender on success; and
// puts the original signal-daemon file back on way_back if the rollback fails
// its check or if reloading the sender fails.
func TestRollbackToABuildWithoutSignalDaemonRestoresItsSenderPlist(t *testing.T) {
	oldPlist := "<plist><string>/usr/local/lab/tools/current/signal-cli/bin/signal-cli</string></plist>\n"
	newPlist := read(t, filepath.Join(repo(t), "deploy", signalLabel+".plist"))
	wrapperSrc := read(t, filepath.Join(repo(t), "scripts", "mini", "signal-daemon"))

	setupRollback := func(t *testing.T, withOldPlist bool) (*mini, *ops, string, string) {
		t.Helper()
		m, o, _, old, next := twoDeployed(t)
		write(t, m.path("usr/local/lab/builds/"+next+"/scripts/mini/signal-daemon"), wrapperSrc, 0o755)
		if withOldPlist {
			write(t, m.path("usr/local/lab/builds/"+old+"/deploy/"+signalLabel+".plist"), oldPlist, 0o644)
		}
		write(t, m.path(signalPlist), newPlist, 0o644)
		write(t, filepath.Join(filepath.Dir(m.root), "state", "loaded."+signalLabel), "", 0o644)
		return m, o, old, next
	}

	// 1. Target build has no signal-daemon and no fallback plist: refused
	// before switching and nothing changes.
	t.Run("missing fallback plist refused", func(t *testing.T) {
		m, _, old, next := setupRollback(t, false)
		out := m.refused("deploy", "--rollback", old)
		if !strings.Contains(out, "has no deploy/"+signalLabel+".plist") || m.current() != next {
			t.Fatalf("missing fallback plist: current=%q\n%s", m.current(), out)
		}
		if got := read(t, m.path(signalPlist)); got != newPlist {
			t.Errorf("installed sender plist changed on refused rollback")
		}
	})

	// 2. Dry run discloses restoring the sender's plist; real rollback
	// restores it and reloads the sender.
	t.Run("dry run and successful rollback", func(t *testing.T) {
		m, _, old, _ := setupRollback(t, true)
		dry := m.ok("deploy", "--dry-run", "--rollback", old)
		if !strings.Contains(dry, "put "+signalLabel+" back on "+old+"'s LaunchDaemon file") || strings.Contains(dry, "and no tool") {
			t.Errorf("dry run did not disclose restoring %s:\n%s", signalLabel, dry)
		}
		os.Remove(m.log)
		out := m.ok("deploy", "--rollback", old)
		if got := read(t, m.path(signalPlist)); got != oldPlist {
			t.Errorf("the sender's LaunchDaemon file was not restored:\n%s", got)
		}
		if got := mode(t, m.path(signalPlist)); got != 0o644 {
			t.Errorf("the restored LaunchDaemon file mode is %v, want 644", got)
		}
		calls := m.calls()
		if outIdx, inIdx := strings.Index(calls, "launchctl bootout system/"+signalLabel), strings.Index(calls, "launchctl bootstrap system "+m.path(signalPlist)); outIdx < 0 || inIdx < outIdx || !m.senderLoaded() {
			t.Errorf("the sender was not reloaded with %s's LaunchDaemon file:\n%s\n%s", old, calls, out)
		}
	})

	// 3. Rollback fails verification: way_back switches back to next and
	// restores next's original signal-daemon LaunchDaemon file.
	t.Run("failed verification restores original signal-daemon plist", func(t *testing.T) {
		m, _, old, next := setupRollback(t, true)
		m.unwell(old)
		out := m.refused("deploy", "--rollback", old)
		if m.current() != next {
			t.Fatalf("way_back did not return to %s (got %q):\n%s", next, m.current(), out)
		}
		if got := read(t, m.path(signalPlist)); got != newPlist {
			t.Errorf("way_back did not restore the original signal-daemon plist:\n%s", got)
		}
		if !m.senderLoaded() {
			t.Errorf("way_back left %s unloaded:\n%s", signalLabel, out)
		}
	})

	// 4. Reloading the sender fails on the older plist: deploy fails (does
	// not leave Signal offline on success) and way_back restores next's
	// original signal-daemon plist and brings the sender back up.
	t.Run("sender reload failure rolls back and restores sender", func(t *testing.T) {
		m, _, old, next := setupRollback(t, true)
		// Fail the first bootstrap of signalPlist (oldPlist), then allow
		// way_back's bootstrap of signalPlist (newPlist).
		origLaunchctl := read(t, m.bin+"/launchctl")
		write(t, m.bin+"/launchctl", `#!/bin/bash
if [[ "$1" == bootstrap && "$3" == *"`+signalLabel+`.plist" && ! -f "$STUB_STATE/signal-boot-failed" ]]; then
  echo "launchctl $*" >> "$STUB_LOG"
  : > "$STUB_STATE/signal-boot-failed"
  exit 1
fi
`+strings.TrimPrefix(origLaunchctl, "#!/bin/bash\n"), 0o755)
		out := m.refused("deploy", "--rollback", old)
		if m.current() != next {
			t.Fatalf("failed sender reload did not roll back to %s (got %q):\n%s", next, m.current(), out)
		}
		if got := read(t, m.path(signalPlist)); got != newPlist {
			t.Errorf("way_back did not restore original signal-daemon plist:\n%s", got)
		}
		if !m.senderLoaded() {
			t.Errorf("way_back did not bring %s back up:\n%s", signalLabel, out)
		}
	})

	// 5. If restoring the sender's plist fails during way_back, labd is
	// still brought back up and the sender failure is reported.
	t.Run("failed plist restoration still recovers labd", func(t *testing.T) {
		m, o, old, next := setupRollback(t, true)
		m.unwell(old)
		// Fail the second cp to signalPlist (way_back restoring the saved copy).
		cpPath, err := exec.LookPath("cp")
		if err != nil {
			t.Fatal(err)
		}
		write(t, m.bin+"/cp", `#!/bin/bash
if [[ "$2" == *"`+signalLabel+`.plist" ]]; then
  if [[ -f "$STUB_STATE/signal-cp-once" ]]; then
    echo "cp: permission denied" >&2
    exit 1
  fi
  : > "$STUB_STATE/signal-cp-once"
fi
exec `+cpPath+` "$@"
`, 0o755)
		out := m.refused("deploy", "--rollback", old)
		if m.current() != next || !m.loaded() {
			t.Fatalf("way_back did not recover labd on %s (current=%q loaded=%v):\n%s", next, m.current(), m.loaded(), out)
		}
		if got := o.told(); len(got) < 2 || !strings.Contains(got[len(got)-1], next+" is back and answers") || !strings.Contains(got[len(got)-1], signalLabel+" of "+next+" did not start either") {
			t.Errorf("\"Agents\" was told %q\n%s", got, out)
		}
	})

	// 6. If the sender was answering before rollback and does not answer
	// after reload on the older plist, rollback fails and way_back restores
	// the original signal-daemon plist.
	t.Run("unresponsive sender socket fails rollback", func(t *testing.T) {
		need(t, "nc")
		m, _, old, next := setupRollback(t, true)
		if err := os.MkdirAll(m.path("var/lab/run"), 0o700); err != nil {
			t.Fatal(err)
		}
		sock := m.path("var/lab/run/signal-cli.sock")
		ln, err := net.Listen("unix", sock)
		if err != nil {
			t.Fatal(err)
		}
		var closeOnce sync.Once
		closeListener := func() { closeOnce.Do(func() { ln.Close() }) }
		// Stop answering synchronously during launchctl bootout so the
		// listener is guaranteed closed before reload_sender_plist probes it.
		origLaunchctl := read(t, m.bin+"/launchctl")
		flagFile := filepath.Join(filepath.Dir(m.root), "state", "sender-booted-out")
		closedFile := filepath.Join(filepath.Dir(m.root), "state", "sender-closed")
		write(t, m.bin+"/launchctl", `#!/bin/bash
if [[ "$1" == bootout && "$2" == "system/`+signalLabel+`" && ! -f "`+closedFile+`" ]]; then
  : > "`+flagFile+`"
  for (( i = 0; i < 500; i++ )); do
    [[ -f "`+closedFile+`" ]] && break
    sleep 0.01
  done
fi
`+strings.TrimPrefix(origLaunchctl, "#!/bin/bash\n"), 0o755)
		stop := make(chan struct{})
		done := make(chan struct{})
		go func() {
			defer close(done)
			for {
				if exists(flagFile) {
					closeListener()
					_ = os.WriteFile(closedFile, nil, 0o644)
					return
				}
				select {
				case <-stop:
					closeListener()
					return
				case <-time.After(5 * time.Millisecond):
				}
			}
		}()
		t.Cleanup(func() {
			close(stop)
			<-done
			closeListener()
		})
		m.env = append(m.env, "LAB_SENDER_WAIT=1")
		out := m.refused("deploy", "--rollback", old)
		if m.current() != next {
			t.Fatalf("unresponsive sender did not roll back to %s (got %q):\n%s", next, m.current(), out)
		}
		if !strings.Contains(out, "does not answer after") {
			t.Errorf("rollback did not report unresponsive sender socket:\n%s", out)
		}
		if got := read(t, m.path(signalPlist)); got != newPlist {
			t.Errorf("way_back did not restore original signal-daemon plist:\n%s", got)
		}
	})
}
