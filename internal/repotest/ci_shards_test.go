package repotest

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// ciResultName is the result job's name: CI result only for a run whose Go
// jobs tested every package.
const ciResultName = "${{ needs.changes.outputs.affected == 'all' && 'CI result' || 'Draft result, affected packages only' }}"

// buildTool builds one of the Go programs under .github/scripts and returns
// its path.
func buildTool(t *testing.T, name string) string {
	t.Helper()
	bin := filepath.Join(t.TempDir(), name)
	cmd := exec.Command("go", "build", "-o", bin, "./.github/scripts/"+name)
	cmd.Dir = root(t)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("go build %s: %v\n%s", name, err, out)
	}
	return bin
}

func needTools(t *testing.T, tools ...string) {
	t.Helper()
	for _, tool := range tools {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
}

// A draft's run tests only the Go packages its change affects. The required
// check must still never pass on such a run: the result job is CI result
// only when the one value that narrows the Go jobs, the changes job's
// affected, is "all", and only a draft's run sets it to anything else.
func TestOnlyARunThatTestsEveryPackageReportsCIResult(t *testing.T) {
	workflow := read(t, root(t), testsWorkflow)
	_, text := testsWorkflowJobs(t)
	if !strings.Contains(text["result"], "    name: "+ciResultName+"\n") {
		t.Errorf("the result job is not named %s", ciResultName)
	}
	for _, want := range []string{
		"      affected: ${{ steps.affected.outputs.packages || 'all' }}\n",
		"      - id: affected\n        if: github.event.pull_request.draft\n        run: packages=$(go run ./.github/scripts/go-affected \"${{ github.event.pull_request.base.sha }}\") && echo \"packages=$packages\" | tee -a \"$GITHUB_OUTPUT\"\n",
	} {
		if !strings.Contains(text["changes"], want) {
			t.Errorf("the changes job lacks %q", want)
		}
	}
	if n := strings.Count(workflow, "go run ./.github/scripts/go-affected"); n != 1 {
		t.Errorf("the workflow runs go-affected %d times, want once, in the changes job", n)
	}
	// Every mention of GO_AFFECTED hands a step the changes job's answer.
	mentions := regexp.MustCompile(`GO_AFFECTED[^\n]*`).FindAllString(workflow, -1)
	if len(mentions) == 0 {
		t.Error("no Go job is told what a draft's change affects")
	}
	for _, m := range mentions {
		if m != "GO_AFFECTED: ${{ needs.changes.outputs.affected }}" {
			t.Errorf("the workflow says %q", m)
		}
	}
	if !strings.Contains(workflow, "  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]\n") {
		t.Error("marking a draft ready does not start a run that tests every package")
	}

}

// A new push to a pull request cancels the run of its earlier head; a push
// to main, a tag, the nightly and a manual run each have a group of their
// own, and nothing cancels them.
func TestOnlyAPullRequestsNewerPushCancelsARun(t *testing.T) {
	workflow := read(t, root(t), testsWorkflow)
	want := "\nconcurrency:\n  group: ${{ github.event_name == 'pull_request' && format('tests-pr-{0}', github.event.pull_request.number) || format('tests-{0}', github.run_id) }}\n  cancel-in-progress: true\n"
	if !strings.Contains(workflow, want) {
		t.Errorf("the workflow's concurrency is not %q", want)
	}
	if strings.Count(workflow, "concurrency:") != 1 {
		t.Error("a job has a concurrency of its own")
	}
}

// go-packages narrows the unit and mini lanes to a draft's affected
// packages, and nothing else: unset, empty or all, every package; the script
// suites always.
func TestGoPackagesNarrowsOnlyADraftsLanes(t *testing.T) {
	needTools(t, "bash", "go")
	lane := func(name, affected string, set bool) []string {
		cmd := exec.Command("bash", filepath.Join(root(t), ".github", "scripts", "go-packages"), name)
		cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool { return strings.HasPrefix(v, "GO_AFFECTED=") })
		if set {
			cmd.Env = append(cmd.Env, "GO_AFFECTED="+affected)
		}
		out, err := cmd.Output()
		if err != nil {
			t.Fatalf("go-packages %s with GO_AFFECTED=%q: %v", name, affected, err)
		}
		return strings.Fields(string(out))
	}
	const m = "github.com/omacom/omarchy-maclab/"
	for _, name := range []string{"unit", "mini", "scripts"} {
		all := lane(name, "", false)
		if len(all) == 0 {
			t.Fatalf("go-packages %s prints nothing", name)
		}
		for _, affected := range []string{"", "all"} {
			if got := lane(name, affected, true); !slices.Equal(got, all) {
				t.Errorf("go-packages %s with GO_AFFECTED=%q prints %d packages, want all %d", name, affected, len(got), len(all))
			}
		}
		narrowed := lane(name, m+"cmd/labd "+m+"internal/minitest "+m+"no/such", true)
		want := map[string][]string{"unit": {m + "cmd/labd"}, "mini": {m + "cmd/labd"}, "scripts": all}[name]
		if !slices.Equal(narrowed, want) {
			t.Errorf("go-packages %s, narrowed, prints %q, want %q", name, narrowed, want)
		}
	}
	if got := lane("unit", "github.com/omacom/omarchy-maclab/no/such", true); len(got) != 0 {
		t.Errorf("go-packages unit, narrowed to no package of its own, prints %q", got)
	}
}

// go-affected names the packages whose folder a change touched and every
// package that imports one, in code or tests, directly or not, with
// internal/repotest always; and all whenever it cannot tell, as for a file
// outside every package's folder, which any test may read.
func TestGoAffectedFollowsTheImportGraph(t *testing.T) {
	needTools(t, "git", "go")
	tool := buildTool(t, "go-affected")
	repo := t.TempDir()
	const m = "example.org/fake/"
	for name, text := range map[string]string{
		"go.mod":                         "module example.org/fake\n\ngo 1.22\n",
		"a/a.go":                         "package a\n",
		"a/testdata/case.txt":            "a case\n",
		"b/b.go":                         "package b\n\nimport _ \"example.org/fake/a\"\n",
		"c/c.go":                         "package c\n",
		"c/c_test.go":                    "package c\n\nimport _ \"example.org/fake/b\"\n",
		"d/d.go":                         "package d\n",
		"e/e_test.go":                    "package e_test\n\nimport _ \"example.org/fake/d\"\n",
		"internal/repotest/repo_test.go": "package repotest\n",
		"deploy/thing.plist":             "a file in no package\n",
		"docs/page.md":                   "a page\n",
		"cli/tool.py":                    "print()\n",
	} {
		writeFile(t, repo, name, text)
	}
	git(t, repo, "init", "--quiet")
	git(t, repo, "add", ".")
	git(t, repo, "commit", "--quiet", "-m", "the base")
	for _, c := range []struct {
		files []string
		want  string
	}{
		{[]string{"a/a.go"}, m + "a " + m + "b " + m + "c " + m + "internal/repotest"},
		{[]string{"a/testdata/case.txt"}, m + "a " + m + "b " + m + "c " + m + "internal/repotest"},
		{[]string{"d/d.go"}, m + "d " + m + "e " + m + "internal/repotest"},
		{[]string{"c/c_test.go"}, m + "c " + m + "internal/repotest"},
		{[]string{"docs/page.md"}, "all"},
		{[]string{"cli/tool.py"}, "all"},
		{[]string{"deploy/thing.plist", "c/c.go"}, "all"},
		{[]string{"go.mod"}, "all"},
		{[]string{"newdir/x.go"}, m + "internal/repotest " + m + "newdir"},
	} {
		base := git(t, repo, "rev-parse", "HEAD")
		for _, f := range c.files {
			path := filepath.Join(repo, filepath.FromSlash(f))
			old, _ := os.ReadFile(path)
			if f == "newdir/x.go" {
				old = []byte("package newdir\n")
			}
			writeFile(t, repo, f, string(old)+"// "+base+"\n")
			git(t, repo, "add", f)
		}
		git(t, repo, "commit", "--quiet", "-m", "a change")
		cmd := exec.Command(tool, base)
		cmd.Dir = repo
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("go-affected after %q: %v\n%s", c.files, err, out)
		}
		if got := strings.TrimSpace(string(out)); got != c.want {
			t.Errorf("a change to %q affects %q, want %q", c.files, got, c.want)
		}
	}
	cmd := exec.Command(tool)
	cmd.Dir = repo
	if out, err := cmd.Output(); err != nil || strings.TrimSpace(string(out)) != "all" {
		t.Errorf("go-affected with no base said %q (%v), want all", out, err)
	}
}

// shardedJob is a sharded Go job of the tests workflow: its lane of
// go-packages and its number of shards.
type shardedJob struct{ id, lane string }

// Every Test, Fuzz and Example function of a lane lands in exactly one of its
// job's shards, and every other package of the lane in exactly one: none is
// run twice, and none is silently skipped. What the shards run is read from
// go-shard -n, and checked against the go command's own -list.
func TestEveryTestLandsInExactlyOneShard(t *testing.T) {
	needTools(t, "bash", "go")
	top := root(t)
	tool := buildTool(t, "go-shard")
	_, text := testsWorkflowJobs(t)
	for _, job := range []shardedJob{{"go-linux", "unit"}, {"go-scripts", "scripts"}} {
		t.Run(job.id, func(t *testing.T) {
			step := regexp.MustCompile(`          pkgs=\$\(\.github/scripts/go-packages ` + job.lane + `\)\n          go run \./\.github/scripts/go-shard \$\{\{ matrix\.shard \}\}/(\d+) .*-- \$pkgs\n`).FindStringSubmatch(text[job.id])
			if step == nil {
				t.Fatalf("%s does not run go-shard on the %s lane", job.id, job.lane)
			}
			n, _ := strconv.Atoi(step[1])
			var want []string
			for i := 1; i <= n; i++ {
				want = append(want, strconv.Itoa(i))
			}
			if !strings.Contains(text[job.id], "        shard: ["+strings.Join(want, ", ")+"]\n") || !strings.Contains(text[job.id], "      fail-fast: false\n") {
				t.Fatalf("%s's matrix is not shards 1 to %d, each run to its end", job.id, n)
			}

			cmd := exec.Command("bash", filepath.Join(top, ".github", "scripts", "go-packages"), job.lane)
			cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool { return strings.HasPrefix(v, "GO_AFFECTED=") })
			out, err := cmd.Output()
			if err != nil {
				t.Fatal(err)
			}
			pkgs := strings.Fields(string(out))

			whole := map[string]int{}
			runs := map[string][]*regexp.Regexp{} // a split package's patterns, one per shard that runs it
			for i := 1; i <= n; i++ {
				cmd := exec.Command(tool, append([]string{"-n", strconv.Itoa(i) + "/" + strconv.Itoa(n), "--"}, pkgs...)...)
				cmd.Dir = top
				out, err := cmd.Output()
				if err != nil {
					t.Fatalf("go-shard -n %d/%d: %v", i, n, err)
				}
				for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
					f := strings.Fields(line)
					if len(f) < 3 || f[0] != "go" || f[1] != "test" {
						t.Fatalf("go-shard -n %d/%d said %q", i, n, line)
					}
					if f[2] == "-run" {
						if len(f) != 5 {
							t.Fatalf("go-shard -n %d/%d runs %q", i, n, line)
						}
						runs[f[4]] = append(runs[f[4]], regexp.MustCompile(f[3]))
						continue
					}
					for _, p := range f[2:] {
						whole[p]++
					}
				}
			}
			if len(runs) == 0 {
				t.Fatal("no package of the lane is split by test")
			}
			for _, p := range pkgs {
				_, split := runs[p]
				if split && whole[p] > 0 || !split && whole[p] != 1 {
					t.Errorf("%s runs whole in %d shards, and split in %d", p, whole[p], len(runs[p]))
				}
			}
			var listed []string
			for p := range runs {
				listed = append(listed, p)
			}
			slices.Sort(listed)
			cmd = exec.Command("go", append([]string{"test", "-list", "."}, listed...)...)
			cmd.Dir = top
			out, err = cmd.Output()
			if err != nil {
				t.Fatalf("go test -list: %v", err)
			}
			pkg, seen := "", map[string]int{}
			var names []string
			for _, line := range strings.Split(string(out), "\n") {
				if f := strings.Fields(line); len(f) >= 2 && f[0] == "ok" {
					pkg = f[1]
					for _, name := range names {
						seen[pkg]++
						matched := 0
						for _, re := range runs[pkg] {
							if re.MatchString(name) {
								matched++
							}
						}
						if matched != 1 {
							t.Errorf("%s of %s is run by %d shards", name, pkg, matched)
						}
					}
					names = nil
				} else if len(strings.Fields(line)) == 1 && regexp.MustCompile(`^(Test|Fuzz|Example)`).MatchString(line) {
					names = append(names, line)
				}
			}
			for _, p := range listed {
				if seen[p] < 10 {
					t.Errorf("go test -list gave %d tests of %s: the check has gone blind", seen[p], p)
				}
			}
		})
	}
}

// go-shard runs its shard's commands to their end, and fails when one fails:
// a made-up module, split by test, with one test that fails.
func TestAShardFailsWhenATestOfItsShareFails(t *testing.T) {
	needTools(t, "go")
	tool := buildTool(t, "go-shard")
	mod := t.TempDir()
	for name, text := range map[string]string{
		"go.mod":                "module example.org/fake\n\ngo 1.22\n",
		".github/go-test-times": "split p\n9 p TestFails\n5 p TestPasses\n4 p TestAlsoPasses\n",
		"p/p_test.go":           "package p\n\nimport \"testing\"\n\nfunc TestFails(t *testing.T) { t.Fatal(\"as it should\") }\nfunc TestPasses(t *testing.T) {}\nfunc TestAlsoPasses(t *testing.T) {}\n",
		"q/q_test.go":           "package q\n\nimport \"testing\"\n\nfunc TestWhole(t *testing.T) {}\n",
	} {
		writeFile(t, mod, name, text)
	}
	status := map[string]int{}
	said := map[string]string{}
	for _, shard := range []string{"1/2", "2/2"} {
		cmd := exec.Command(tool, shard, "-count=1", "--", "./...")
		cmd.Dir = mod
		cmd.Env = append(os.Environ(), "GOFLAGS=-mod=mod", "GOTOOLCHAIN=local")
		out, err := cmd.CombinedOutput()
		if _, ended := err.(*exec.ExitError); err != nil && !ended {
			t.Fatal(err)
		}
		status[shard], said[shard] = cmd.ProcessState.ExitCode(), string(out)
	}
	// TestFails weighs most and goes to shard 1; the two that pass to shard 2.
	// The whole packages are shared on their own: q, the one, to shard 1.
	if status["1/2"] != 1 || !strings.Contains(said["1/2"], "as it should") || !strings.Contains(said["1/2"], "ok  \texample.org/fake/q") {
		t.Errorf("shard 1/2 ended with status %d:\n%s", status["1/2"], said["1/2"])
	}
	if status["2/2"] != 0 || !strings.Contains(said["2/2"], "ok  \texample.org/fake/p") || strings.Contains(said["2/2"], "fake/q") {
		t.Errorf("shard 2/2 ended with status %d:\n%s", status["2/2"], said["2/2"])
	}
}

// Each Go job's step of tests lists its packages first, on a line of its
// own: a go-packages that printed some packages and then failed fails the
// step, before any shard runs a share of too few. The step's lines are run
// here as GitHub runs them, with bash -e and stand-ins for go-packages and go.
func TestAGoStepFailsWhenItsPackagesCannotBeListed(t *testing.T) {
	needTools(t, "bash")
	_, text := testsWorkflowJobs(t)
	for _, id := range []string{"go-linux", "go-macos", "go-scripts"} {
		m := regexp.MustCompile(`(?m)^      (?:- |  )run: \|\n((?:          .*\n)*          go run \./\.github/scripts/go-shard .*\n)`).FindStringSubmatch(text[id])
		if m == nil {
			t.Errorf("%s has no step of lines that runs go-shard", id)
			continue
		}
		lines := regexp.MustCompile(`\$\{\{[^}]*\}\}`).ReplaceAllString(regexp.MustCompile(`(?m)^          `).ReplaceAllString(m[1], ""), "1")
		dir := t.TempDir()
		writeFile(t, dir, "step", lines)
		writeFile(t, dir, ".github/scripts/go-packages", "#!/bin/sh\necho example.org/a\nexit \"$LISTED\"\n")
		writeFile(t, dir, "bin/go", "#!/bin/sh\necho \"$@\" >> \"$RAN\"\n")
		for _, f := range []string{".github/scripts/go-packages", "bin/go"} {
			if err := os.Chmod(filepath.Join(dir, f), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		for _, listed := range []int{0, 1} {
			ran := filepath.Join(dir, "ran-"+strconv.Itoa(listed))
			cmd := exec.Command("bash", "-e", "step")
			cmd.Dir = dir
			cmd.Env = append(os.Environ(), "PATH="+filepath.Join(dir, "bin")+string(os.PathListSeparator)+os.Getenv("PATH"), "LISTED="+strconv.Itoa(listed), "RAN="+ran)
			out, err := cmd.CombinedOutput()
			if _, ended := err.(*exec.ExitError); err != nil && !ended {
				t.Fatal(err)
			}
			b, _ := os.ReadFile(ran)
			switch {
			case listed == 0 && (err != nil || !strings.Contains(string(b), "-- example.org/a")):
				t.Errorf("%s's step, with the packages listed, ended %v and ran %q:\n%s", id, err, b, out)
			case listed == 1 && (err == nil || len(b) > 0):
				t.Errorf("%s's step, with go-packages failing, ended %v and ran %q", id, err, b)
			}
		}
	}
}
