package repotest

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// scripts/merge-main writes these again from the merged routes.
var generatedFiles = []string{"api/openapi.yaml", "internal/server/testdata/who-may-act.txt", "web/lib/labd/contract.ts"}

// GitHub folds the generated files away in a pull request's diff.
func TestTheGeneratedFilesAreMarkedGenerated(t *testing.T) {
	attrs := read(t, root(t), ".gitattributes")
	for _, f := range generatedFiles {
		if !strings.Contains("\n"+attrs, "\n"+f+" linguist-generated\n") {
			t.Errorf(".gitattributes does not mark %s linguist-generated", f)
		}
	}
}

// A made-up labd: each route is a file of its own under internal/server/routes,
// and two tests write the contract and the table of who may act from them
// under -update, as labd's do.
var mergeMainLabd = map[string]string{
	"go.mod":                    "module example.org/fake\n\ngo 1.22\n",
	"internal/server/server.go": "package server\n",
	"internal/server/gen_test.go": `package server

import (
	"flag"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

var update = flag.Bool("update", false, "write the generated files again")

func routes(t *testing.T) []string {
	names, err := filepath.Glob("routes/*")
	if err != nil {
		t.Fatal(err)
	}
	var r []string
	for _, n := range names {
		b, err := os.ReadFile(n)
		if err != nil {
			t.Fatal(err)
		}
		r = append(r, strings.TrimSpace(string(b)))
	}
	sort.Strings(r)
	return r
}

func check(t *testing.T, file, text string) {
	if *update {
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	if b, _ := os.ReadFile(file); string(b) != text {
		t.Errorf("%s is not what the routes make", file)
	}
}

func TestTheContractIsWhatLabdGives(t *testing.T) {
	text := "paths:\n"
	for _, r := range routes(t) {
		text += "  " + r + ":\n"
	}
	check(t, "../../api/openapi.yaml", text)
}

func TestWhoMayActOnAMac(t *testing.T) {
	text := "# who may act\n"
	for _, r := range routes(t) {
		text += r + " | Admin | 200\n"
	}
	check(t, "testdata/who-may-act.txt", text)
}
`,
	"internal/server/routes/a":                 "/a\n",
	"api/openapi.yaml":                         "paths:\n  /a:\n",
	"internal/server/testdata/who-may-act.txt": "# who may act\n/a | Admin | 200\n",
	"web/lib/labd/contract.ts":                 "client for /a\n",
	"notes.txt":                                "one\n",
}

// mergeMainRepo makes a remote whose main holds the made-up labd, and a
// clone of it on branch work. It returns the clone.
func mergeMainRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	seed, work := filepath.Join(dir, "seed"), filepath.Join(dir, "work")
	// Stand in for the web build, reading the contract the tests just wrote.
	writeFile(t, dir, "corepack", `#!/bin/sh
[ "$*" = "pnpm --filter web contract" ] || exit 1
sed '1s/paths:/client:/' api/openapi.yaml > web/lib/labd/contract.ts
`)
	if err := os.Chmod(filepath.Join(dir, "corepack"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, dir, "pnpm", "#!/bin/sh\nexit 127\n")
	if err := os.Chmod(filepath.Join(dir, "pnpm"), 0o755); err != nil {
		t.Fatal(err)
	}
	git(t, dir, "init", "--quiet", "--bare", "origin.git")
	git(t, dir, "init", "--quiet", "seed")
	for name, text := range mergeMainLabd {
		writeFile(t, seed, name, text)
	}
	git(t, seed, "add", ".")
	git(t, seed, "commit", "--quiet", "-m", "the base")
	git(t, seed, "push", "--quiet", filepath.Join(dir, "origin.git"), "HEAD:main")
	git(t, dir, "clone", "--quiet", "origin.git", "work")
	git(t, work, "switch", "--quiet", "-c", "work")
	return work
}

func writeFile(t *testing.T, dir, name, text string) {
	t.Helper()
	path := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

// commitOn commits files on a branch of the clone; for main it pushes them to
// the remote and leaves the clone on work.
func commitOn(t *testing.T, work, branch string, files map[string]string) {
	t.Helper()
	if branch == "main" {
		git(t, work, "switch", "--quiet", "-c", "for-main", "origin/main")
	}
	for name, text := range files {
		writeFile(t, work, name, text)
		git(t, work, "add", name)
	}
	git(t, work, "commit", "--quiet", "-m", "a change on "+branch)
	if branch == "main" {
		git(t, work, "push", "--quiet", "origin", "HEAD:main")
		git(t, work, "switch", "--quiet", "work")
		git(t, work, "branch", "--quiet", "-D", "for-main")
	}
}

// mergeMain runs scripts/merge-main in the clone, away from whoever runs the
// test's own git settings.
func mergeMain(t *testing.T, work string, args ...string) (said string, status int) {
	t.Helper()
	cmd := exec.Command("bash", append([]string{filepath.Join(root(t), "scripts", "merge-main")}, args...)...)
	cmd.Dir = work
	cmd.Env = append(os.Environ(), "PATH="+filepath.Dir(work)+":"+os.Getenv("PATH"), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_NOSYSTEM=1", "GOFLAGS=-mod=mod", "GOTOOLCHAIN=local")
	out, err := cmd.CombinedOutput()
	if _, ended := err.(*exec.ExitError); err != nil && !ended {
		t.Fatal(err)
	}
	return string(out), cmd.ProcessState.ExitCode()
}

// Main and the branch each add a route: the contract and the table conflict,
// each where the other side's route went. merge-main takes either side, has
// the tests and the web write the files again from the merged routes, and commits the
// merge as the owner, with nothing stashed.
func TestMergeMainWritesTheGeneratedFilesAgain(t *testing.T) {
	for _, tool := range []string{"git", "bash", "go"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
	for _, c := range []struct {
		conflicts string
		main      map[string]string
		branch    map[string]string
	}{
		{"the contract", map[string]string{
			"internal/server/routes/m": "/m\n",
			"api/openapi.yaml":         "paths:\n  /a:\n  /m:\n",
		}, map[string]string{
			"internal/server/routes/b": "/b\n",
			"api/openapi.yaml":         "paths:\n  /a:\n  /b:\n",
		}},
		{"the table of who may act", map[string]string{
			"internal/server/routes/m":                 "/m\n",
			"internal/server/testdata/who-may-act.txt": "# who may act\n/a | Admin | 200\n/m | Admin | 200\n",
		}, map[string]string{
			"internal/server/routes/b":                 "/b\n",
			"internal/server/testdata/who-may-act.txt": "# who may act\n/a | Admin | 200\n/b | Admin | 200\n",
		}},
		{"the web client", map[string]string{
			"internal/server/routes/m": "/m\n",
			"web/lib/labd/contract.ts": "main\n",
		}, map[string]string{
			"internal/server/routes/b": "/b\n",
			"web/lib/labd/contract.ts": "branch\n",
		}},
		{"both", map[string]string{
			"internal/server/routes/m":                 "/m\n",
			"api/openapi.yaml":                         "paths:\n  /a:\n  /m:\n",
			"internal/server/testdata/who-may-act.txt": "# who may act\n/a | Admin | 200\n/m | Admin | 200\n",
		}, map[string]string{
			"internal/server/routes/b":                 "/b\n",
			"api/openapi.yaml":                         "paths:\n  /a:\n  /b:\n",
			"internal/server/testdata/who-may-act.txt": "# who may act\n/a | Admin | 200\n/b | Admin | 200\n",
		}},
	} {
		t.Run(c.conflicts, func(t *testing.T) {
			work := mergeMainRepo(t)
			commitOn(t, work, "main", c.main)
			commitOn(t, work, "work", c.branch)
			branchHead := git(t, work, "rev-parse", "HEAD")
			said, status := mergeMain(t, work)
			if status != 0 {
				t.Fatalf("merge-main ended with status %d:\n%s", status, said)
			}
			if got, want := git(t, work, "log", "-1", "--format=%P"), branchHead+" "+git(t, work, "rev-parse", "origin/main"); got != want {
				t.Errorf("the merge's parents are %q, want the branch and origin/main: %q", got, want)
			}
			if got, want := git(t, work, "log", "-1", "--format=%an <%ae>|%cn <%ce>"), "Marcelo Alcantara <maralc@gmail.com>|Marcelo Alcantara <maralc@gmail.com>"; got != want {
				t.Errorf("the merge is by %q, want the owner", got)
			}
			for file, want := range map[string]string{
				"web/lib/labd/contract.ts":                 "client:\n  /a:\n  /b:\n  /m:\n",
				"api/openapi.yaml":                         "paths:\n  /a:\n  /b:\n  /m:\n",
				"internal/server/testdata/who-may-act.txt": "# who may act\n/a | Admin | 200\n/b | Admin | 200\n/m | Admin | 200\n",
			} {
				if got := git(t, work, "show", "HEAD:"+file) + "\n"; got != want {
					t.Errorf("the merge's %s is\n%s\nwant\n%s", file, got, want)
				}
			}
			if st := git(t, work, "status", "--porcelain"); st != "" {
				t.Errorf("the clone is left with changes:\n%s", st)
			}
			if st := git(t, work, "stash", "list"); st != "" {
				t.Errorf("merge-main stashed:\n%s", st)
			}
		})
	}
}

// Another file in conflict is the person's to settle: merge-main has taken
// the generated files and stops, the merge still under way, naming the file.
// Settled and added, --continue writes the generated files and commits.
func TestMergeMainStopsAtAConflictThatIsNotGenerated(t *testing.T) {
	for _, tool := range []string{"git", "bash", "go"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
	work := mergeMainRepo(t)
	commitOn(t, work, "main", map[string]string{"notes.txt": "main's\n", "internal/server/routes/m": "/m\n", "api/openapi.yaml": "paths:\n  /a:\n  /m:\n"})
	commitOn(t, work, "work", map[string]string{"notes.txt": "the branch's\n", "internal/server/routes/b": "/b\n", "api/openapi.yaml": "paths:\n  /a:\n  /b:\n"})
	said, status := mergeMain(t, work)
	if status != 1 || !strings.Contains(said, "notes.txt") {
		t.Fatalf("merge-main ended with status %d and said:\n%s", status, said)
	}
	if _, err := os.Stat(filepath.Join(work, ".git", "MERGE_HEAD")); err != nil {
		t.Fatalf("the merge is no longer under way: %v", err)
	}
	if u := git(t, work, "diff", "--name-only", "--diff-filter=U"); u != "notes.txt" {
		t.Fatalf("the files left in conflict are %q, want notes.txt alone", u)
	}
	writeFile(t, work, "notes.txt", "both\n")
	git(t, work, "add", "notes.txt")
	if said, status := mergeMain(t, work, "--continue"); status != 0 {
		t.Fatalf("merge-main --continue ended with status %d:\n%s", status, said)
	}
	if got := git(t, work, "show", "HEAD:api/openapi.yaml") + "\n"; got != "paths:\n  /a:\n  /b:\n  /m:\n" {
		t.Errorf("the merge's contract is\n%s", got)
	}
	if got := git(t, work, "show", "HEAD:web/lib/labd/contract.ts") + "\n"; got != "client:\n  /a:\n  /b:\n  /m:\n" {
		t.Errorf("the merge's web client is\n%s", got)
	}
	if got := git(t, work, "log", "-1", "--format=%P"); len(strings.Fields(got)) != 2 {
		t.Errorf("HEAD is not a merge: parents %q", got)
	}
}

// merge-main never stashes: with uncommitted changes it refuses and leaves
// them as they were.
func TestMergeMainRefusesUncommittedChanges(t *testing.T) {
	for _, tool := range []string{"git", "bash"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
	work := mergeMainRepo(t)
	commitOn(t, work, "main", map[string]string{"internal/server/routes/m": "/m\n"})
	writeFile(t, work, "notes.txt", "not yet committed\n")
	head := git(t, work, "rev-parse", "HEAD")
	said, status := mergeMain(t, work)
	if status == 0 {
		t.Fatalf("merge-main merged over uncommitted changes:\n%s", said)
	}
	if got := read(t, work, "notes.txt"); got != "not yet committed\n" {
		t.Errorf("the uncommitted change is now %q", got)
	}
	if git(t, work, "rev-parse", "HEAD") != head || git(t, work, "stash", "list") != "" {
		t.Error("merge-main moved HEAD or stashed")
	}
	if strings.Contains(read(t, root(t), "scripts/merge-main"), "git stash") {
		t.Error("scripts/merge-main names git stash")
	}
}

// --continue finishes only a merge of origin/main whose settled files are
// all added; and merge-main refuses files git does not track under internal/
// or api/, which the tests would read and the merge commit would not hold.
func TestMergeMainContinuesOnlyWhatItCanCommitAsWritten(t *testing.T) {
	for _, tool := range []string{"git", "bash", "go"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
	conflict := func(t *testing.T) string {
		work := mergeMainRepo(t)
		commitOn(t, work, "main", map[string]string{"notes.txt": "main's\n"})
		commitOn(t, work, "work", map[string]string{"notes.txt": "the branch's\n"})
		if said, status := mergeMain(t, work); status != 1 {
			t.Fatalf("merge-main ended with status %d:\n%s", status, said)
		}
		return work
	}
	t.Run("a settled file not added", func(t *testing.T) {
		work := conflict(t)
		git(t, work, "add", "notes.txt")
		writeFile(t, work, "notes.txt", "both, after the add\n")
		if said, status := mergeMain(t, work, "--continue"); status == 0 || !strings.Contains(said, "not added") {
			t.Errorf("merge-main --continue ended with status %d:\n%s", status, said)
		}
	})
	t.Run("origin/main moved on meanwhile", func(t *testing.T) {
		work := conflict(t)
		writeFile(t, work, "notes.txt", "both\n")
		git(t, work, "add", "notes.txt")
		// Another clone pushes to main, and a fetch here sees it.
		other := filepath.Join(filepath.Dir(work), "other")
		git(t, filepath.Dir(work), "clone", "--quiet", "origin.git", "other")
		writeFile(t, other, "later.txt", "later\n")
		git(t, other, "add", "later.txt")
		git(t, other, "commit", "--quiet", "-m", "later on main")
		git(t, other, "push", "--quiet", "origin", "HEAD:main")
		git(t, work, "fetch", "--quiet", "origin")
		if said, status := mergeMain(t, work, "--continue"); status != 0 {
			t.Errorf("merge-main --continue ended with status %d:\n%s", status, said)
		}
	})
	t.Run("a merge of another branch", func(t *testing.T) {
		work := mergeMainRepo(t)
		git(t, work, "switch", "--quiet", "-c", "other")
		commitOn(t, work, "other", map[string]string{"notes.txt": "other's\n"})
		git(t, work, "switch", "--quiet", "work")
		commitOn(t, work, "work", map[string]string{"notes.txt": "the branch's\n"})
		cmd := exec.Command("git", "-C", work, "merge", "--quiet", "other")
		cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_AUTHOR_NAME=a", "GIT_AUTHOR_EMAIL=a@example.org", "GIT_COMMITTER_NAME=a", "GIT_COMMITTER_EMAIL=a@example.org")
		cmd.Run()
		writeFile(t, work, "notes.txt", "both\n")
		git(t, work, "add", "notes.txt")
		if said, status := mergeMain(t, work, "--continue"); status == 0 || !strings.Contains(said, "not of origin/main") {
			t.Errorf("merge-main --continue ended with status %d:\n%s", status, said)
		}
	})
	t.Run("a file git does not track", func(t *testing.T) {
		work := mergeMainRepo(t)
		commitOn(t, work, "main", map[string]string{"internal/server/routes/m": "/m\n"})
		writeFile(t, work, "internal/server/routes/z", "/z\n")
		if said, status := mergeMain(t, work); status == 0 || !strings.Contains(said, "internal/server/routes/z") {
			t.Errorf("merge-main ended with status %d:\n%s", status, said)
		}
		if _, err := os.Stat(filepath.Join(work, ".git", "MERGE_HEAD")); err == nil {
			t.Error("merge-main started the merge")
		}
	})
}
