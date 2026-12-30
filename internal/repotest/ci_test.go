package repotest

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"testing"
)

const testsWorkflow = ".github/workflows/tests.yml"

// testsWorkflowJobs is the tests workflow's jobs in its order, and each
// job's text by its id.
func testsWorkflowJobs(t *testing.T) (ids []string, text map[string]string) {
	t.Helper()
	_, jobs, ok := strings.Cut(read(t, root(t), testsWorkflow), "\njobs:\n")
	if !ok {
		t.Fatal("the tests workflow has no jobs")
	}
	text = map[string]string{}
	starts := regexp.MustCompile(`(?m)^  ([a-z][a-z0-9-]*):\n`).FindAllStringSubmatchIndex(jobs, -1)
	for i, m := range starts {
		end := len(jobs)
		if i+1 < len(starts) {
			end = starts[i+1][0]
		}
		id := jobs[m[2]:m[3]]
		ids = append(ids, id)
		text[id] = jobs[m[0]:end]
	}
	return ids, text
}

// CI result is the one check main requires of a pull request. It waits for
// every other job of the tests workflow and fails when one of them did: a
// job it does not wait for could fail and the pull request still merge.
func TestCIResultWaitsForEveryOtherJob(t *testing.T) {
	ids, text := testsWorkflowJobs(t)
	result := text["result"]
	if !strings.Contains(result, "    name: "+ciResultName+"\n") || !strings.Contains(result, "    if: always()\n") {
		t.Fatal("the tests workflow has no CI result job that runs whatever the others did")
	}
	needs := regexp.MustCompile(`(?m)^    needs: \[(.*)\]$`).FindStringSubmatch(result)
	if needs == nil {
		t.Fatal("CI result names no job it waits for")
	}
	var want []string
	for _, id := range ids {
		if id != "result" {
			want = append(want, id)
		}
	}
	got := strings.Split(needs[1], ", ")
	sort.Strings(got)
	sort.Strings(want)
	if strings.Join(got, " ") != strings.Join(want, " ") {
		t.Errorf("CI result waits for %q, and the workflow's other jobs are %q", got, want)
	}
	if !strings.Contains(result, "RESULTS: ${{ join(needs.*.result, ' ') }}") || !strings.Contains(result, "case \"$r\" in success|skipped) ;; *) exit 1 ;; esac") {
		t.Error("CI result does not fail when a job it waits for failed or was cancelled")
	}
}

// No workflow needs Ruby since the Rails site went.
func TestNoWorkflowNeedsRuby(t *testing.T) {
	top := root(t)
	workflows, err := filepath.Glob(filepath.Join(top, ".github", "workflows", "*"))
	if err != nil || len(workflows) == 0 {
		t.Fatalf("no workflows (%v)", err)
	}
	for _, path := range workflows {
		rel, _ := filepath.Rel(top, path)
		text := strings.ToLower(read(t, top, filepath.ToSlash(rel)))
		for _, gone := range []string{"ruby", "rails"} {
			if strings.Contains(text, gone) {
				t.Errorf("%s still says %q", rel, gone)
			}
		}
	}
}

// What the Rails site's job ran that outlives it, the import's reader
// against a real Postgres, has a job of its own. That test is skipped when
// no Postgres is named, and a skip passes: so the job asks for the line
// that says the test ran.
func TestTheImportsReaderMeetsARealPostgresInCI(t *testing.T) {
	top := root(t)
	const test = "TestTheReaderReadsARealPostgres"
	_, text := testsWorkflowJobs(t)
	for _, want := range []string{
		"    if: needs.changes.outputs.import == 'true'\n",
		"        image: postgres:",
		"          LAB_TEST_POSTGRES: postgres://",
		"-run '^" + test + "$' ./internal/oldsite/pg",
		"grep -q '^--- PASS: " + test + " '",
	} {
		if !strings.Contains(text["import"], want) {
			t.Errorf("the import's job lacks %q", want)
		}
	}
	if !strings.Contains(read(t, top, "internal/oldsite/pg/pg_test.go"), "\nfunc "+test+"(t *testing.T) {\n") {
		t.Errorf("internal/oldsite/pg has no %s for the job to run", test)
	}
	if !strings.Contains(read(t, top, "scripts/ci-local"), "-run '^"+test+"$' ./internal/oldsite/pg") {
		t.Errorf("scripts/ci-local does not run %s as the job does", test)
	}
}

// The import's step keeps what go test said by way of a pipe, and GitHub
// runs a step's lines with bash -e, under which a pipe ends as its last
// command did. So the step's lines are run here as GitHub runs them, with a
// stand-in for go: the step passes only when the test ran and passed.
func TestTheImportsStepPassesOnlyWhenItsTestRanAndPassed(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("needs bash")
	}
	_, text := testsWorkflowJobs(t)
	if strings.Contains(text["import"], "shell:") {
		t.Fatal("the import's job names a shell, and this test runs its step under GitHub's own choice")
	}
	runs := regexp.MustCompile(`(?m)^        run: \|\n((?:          .*\n)+)`).FindAllStringSubmatch(text["import"], -1)
	if len(runs) != 1 {
		t.Fatalf("the import's job has %d steps of lines to run, want its one", len(runs))
	}
	dir := t.TempDir()
	step, said := filepath.Join(dir, "step"), filepath.Join(dir, "said")
	lines := regexp.MustCompile(`(?m)^          `).ReplaceAllString(runs[0][1], "")
	if err := os.WriteFile(step, []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "go"), []byte("#!/bin/sh\ncat \"$GO_SAYS\"\nexit \"$GO_ENDS\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	const (
		test = "TestTheReaderReadsARealPostgres"
		ran  = "=== RUN   " + test + "\n"
		pkg  = "\tgithub.com/omacom/omarchy-maclab/internal/oldsite/pg\t0.255s\n"
	)
	for _, c := range []struct {
		when, says string
		ends       int
		passes     bool
	}{
		{"the test ran and passed", ran + "--- PASS: " + test + " (0.09s)\nPASS\nok  " + pkg, 0, true},
		{"the test was skipped", ran + "    pg_test.go:479: no Postgres\n--- SKIP: " + test + " (0.00s)\nPASS\nok  " + pkg, 0, false},
		{"the test failed", ran + "    pg_test.go:497: the reader read 19 reports, want 20\n--- FAIL: " + test + " (0.09s)\nFAIL\nFAIL" + pkg + "FAIL\n", 1, false},
		{"the test passed and go test failed all the same", ran + "--- PASS: " + test + " (0.09s)\nFAIL\nFAIL" + pkg + "FAIL\n", 1, false},
	} {
		if err := os.WriteFile(said, []byte(c.says), 0o644); err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command("bash", "-e", step)
		cmd.Env = append(os.Environ(), "PATH="+dir+string(os.PathListSeparator)+os.Getenv("PATH"), "RUNNER_TEMP="+dir, "GO_SAYS="+said, "GO_ENDS="+strconv.Itoa(c.ends))
		out, err := cmd.CombinedOutput()
		if _, ended := err.(*exec.ExitError); err != nil && !ended {
			t.Fatal(err)
		}
		if passed := err == nil; passed != c.passes {
			t.Errorf("when %s, the step ended with status %d:\n%s", c.when, cmd.ProcessState.ExitCode(), out)
		}
	}
}

// The changes job hands the script's answers to GitHub by way of a pipe,
// and under bash -e a pipe ends as its last command did. A script that
// failed would leave no answer, every job that asks for one would be
// skipped, and a skip passes. So the step's lines are run here as GitHub
// runs them, with a stand-in for the script: the step fails when the script
// does.
func TestTheChangesStepFailsWhenItsScriptDoes(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("needs bash")
	}
	_, text := testsWorkflowJobs(t)
	if strings.Contains(text["changes"], "shell:") {
		t.Fatal("the changes job names a shell, and this test runs its step under GitHub's own choice")
	}
	var lines string
	if m := regexp.MustCompile(`(?m)^        run: \|\n((?:          .*\n)+)`).FindAllStringSubmatch(text["changes"], -1); len(m) == 1 {
		lines = regexp.MustCompile(`(?m)^          `).ReplaceAllString(m[0][1], "")
	} else if m := regexp.MustCompile(`(?m)^        run: ([^|\n].*)\n`).FindAllStringSubmatch(text["changes"], -1); len(m) == 1 {
		lines = m[0][1] + "\n"
	} else {
		t.Fatal("the changes job does not have one step of lines to run")
	}
	if !strings.Contains(lines, ".github/scripts/changes ") || !strings.Contains(lines, `"$GITHUB_OUTPUT"`) {
		t.Fatalf("the changes job's step does not hand the script's answers to GitHub:\n%s", lines)
	}
	// GitHub puts its own values in before bash sees the lines.
	lines = regexp.MustCompile(`\$\{\{[^}]*\}\}`).ReplaceAllString(lines, "0000000")
	dir := t.TempDir()
	step, answers := filepath.Join(dir, "step"), filepath.Join(dir, "answers")
	if err := os.WriteFile(step, []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, ".github", "scripts"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".github", "scripts", "changes"), []byte("#!/bin/sh\nprintf '%s' \"$CHANGES_SAYS\"\nexit \"$CHANGES_ENDS\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		when, says string
		ends       int
		passes     bool
	}{
		{"the script answered", "go=true\nscripts=false\n", 0, true},
		{"the script failed with no answer", "", 128, false},
		{"the script failed after its first answer", "go=true\n", 1, false},
	} {
		if err := os.WriteFile(answers, nil, 0o644); err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command("bash", "-e", step)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GITHUB_OUTPUT="+answers, "CHANGES_SAYS="+c.says, "CHANGES_ENDS="+strconv.Itoa(c.ends))
		out, err := cmd.CombinedOutput()
		if _, ended := err.(*exec.ExitError); err != nil && !ended {
			t.Fatal(err)
		}
		if passed := err == nil; passed != c.passes {
			t.Errorf("when %s, the step ended with status %d:\n%s", c.when, cmd.ProcessState.ExitCode(), out)
		}
		if got := read(t, dir, "answers"); c.passes && got != c.says {
			t.Errorf("when %s, GitHub was handed %q, want %q", c.when, got, c.says)
		}
	}
}

// changes runs .github/scripts/changes in dir against base and returns the
// names it answered true for, in its order, and every name it answered.
func changes(t *testing.T, dir, base string) (needed string, names []string) {
	t.Helper()
	cmd := exec.Command("bash", filepath.Join(root(t), ".github", "scripts", "changes"), base)
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf(".github/scripts/changes: %v", err)
	}
	var trues []string
	for _, line := range strings.Fields(string(out)) {
		name, value, _ := strings.Cut(line, "=")
		names = append(names, name)
		switch value {
		case "true":
			trues = append(trues, name)
		case "false":
		default:
			t.Fatalf(".github/scripts/changes answered %q", line)
		}
	}
	return strings.Join(trues, " "), names
}

// .github/scripts/changes says which jobs a pull request's files need. A
// job that asks for an answer the script does not give gets nothing and is
// skipped, and a skip passes: so the workflow asks for exactly the answers
// the script gives, and with no base, as on main, every answer is true.
func TestTheWorkflowAsksChangesOnlyForWhatItAnswers(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("needs bash")
	}
	needed, answered := changes(t, t.TempDir(), "")
	if needed != strings.Join(answered, " ") || len(answered) == 0 {
		t.Errorf("with no base the script answers true for %q of %q", needed, answered)
	}
	workflow := read(t, root(t), testsWorkflow)
	asked := map[string]bool{}
	for _, m := range regexp.MustCompile(`needs\.changes\.outputs\.([a-z]+)`).FindAllStringSubmatch(workflow, -1) {
		asked[m[1]] = true
	}
	passedOn := map[string]bool{}
	for _, m := range regexp.MustCompile(`(?m)^      ([a-z]+): \$\{\{ steps\.changes\.outputs\.([a-z]+) \}\}$`).FindAllStringSubmatch(workflow, -1) {
		if m[1] != m[2] {
			t.Errorf("the changes job passes on %s as %s", m[2], m[1])
		}
		passedOn[m[1]] = true
	}
	for _, name := range answered {
		if !asked[name] || !passedOn[name] {
			t.Errorf("the script answers %s: asked for by a job %v, passed on by the changes job %v", name, asked[name], passedOn[name])
		}
		delete(asked, name)
		delete(passedOn, name)
	}
	for name := range asked {
		t.Errorf("a job asks for %s, which the script does not answer", name)
	}
	for name := range passedOn {
		t.Errorf("the changes job passes on %s, which the script does not answer", name)
	}
}

// With a base, as in a pull request, a change runs what its files can break
// and no more: the import's real Postgres only for the import's reader, the
// golden reports its corpus is made of, the modules or the workflow. The
// answer web is for the web, the contract its types are made from, the
// design its stylesheet is held to, pnpm's files and the workflow; the web's
// job runs for the answer go too. The docs check's job runs for the
// docs pages, docs/site/, alone (the web's job runs the check too); every
// other job runs for anything but the docs pages, as it did for every change
// before the docs lane.
func TestAPullRequestRunsWhatItsFilesCanBreak(t *testing.T) {
	for _, tool := range []string{"git", "bash"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
	repo := t.TempDir()
	git(t, repo, "init", "--quiet")
	git(t, repo, "commit", "--quiet", "--allow-empty", "-m", "the base")
	for _, c := range []struct{ file, needs string }{
		{"internal/server/server.go", "go other"},
		{"internal/server/edge.go", "go other"},
		{"internal/oldsite/pg/pg.go", "go import other"},
		{"internal/oldsite/oldsitetest/oldsitetest.go", "go import other"},
		{"schema/golden/production/reports.json", "go import other"},
		{"go.sum", "go scripts import other"},
		{".github/workflows/tests.yml", "go scripts import web other"},
		{"web/app/page.tsx", "go web other"},
		{"web/lib/docs/check.ts", "go web other"},
		{"web/.node-version", "go web other"},
		{"api/openapi.yaml", "go web other"},
		{"package.json", "go web other"},
		{"pnpm-lock.yaml", "go web other"},
		{"pnpm-workspace.yaml", "go web other"},
		{"cmd/labd/import.go", "go scripts other"},
		{"scripts/mini/deploy", "go scripts other"},
		{"cli/omarchy_m_test/network.py", "cli other"},
		{"docs/spec/spec.md", "other"},
		{"docs/plans/lab-web.md", "other"},
		{"docs/adr/0007-the-lab-web-in-nextjs.md", "other"},
		{"docs/design/DESIGN.md", "web other"},
		{"README.md", "other"},
		{"AGENTS.md", "other"},
		// The docs pages, and nothing else, are the docs lane's.
		{"docs/site/kernels/boot-once.html", "docs"},
		{"docs/site/nav.json", "docs"},
		{"docs/site/index.html", "docs"},
		{"docs/sitemap.html", "other"},
		{"docs/site.html", "other"},
		{"site/docs/site/boot-once.html", "go other"},
		// A name Git would print in quotes counts as any other, and a name
		// with a newline in it is one name.
		{"web/app/café/page.tsx", "go web other"},
		{"docs/guía.md", "other"},
		{"docs/note\npackage.json", "other"},
		{"docs/site/guía/página.html", "docs"},
		{"docs/site/a\nweb/b.ts", "docs"},
		{"web/a\ndocs/site/b.html", "go web other"},
		{"docs/a\ndocs/site/b.html", "other"},
	} {
		base := git(t, repo, "rev-parse", "HEAD")
		path := filepath.Join(repo, filepath.FromSlash(c.file))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("changed\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		git(t, repo, "add", c.file)
		git(t, repo, "commit", "--quiet", "-m", c.file)
		if needed, _ := changes(t, repo, base); needed != c.needs {
			t.Errorf("a change to %q needs %q, want %q", c.file, needed, c.needs)
		}
	}
	// A file that moves is a change where it was as well as where it is; a
	// file that goes is a change where it was; and a change of several files
	// needs what each does.
	for _, c := range []struct {
		what  string
		git   [][]string
		needs string
	}{
		{"moving web/app/page.tsx to docs/page.md", [][]string{{"mv", "web/app/page.tsx", "docs/page.md"}}, "go web other"},
		{"moving a docs page within docs/site", [][]string{{"mv", "docs/site/kernels/boot-once.html", "docs/site/kernels/boot-twice.html"}}, "docs"},
		{"moving Go code into docs/site", [][]string{{"mv", "internal/server/server.go", "docs/site/kernels/server.html"}}, "go docs other"},
		{"moving a docs page out of docs/site", [][]string{{"mv", "docs/site/index.html", "docs/index.html"}}, "docs other"},
		{"deleting a docs page", [][]string{{"rm", "--quiet", "docs/site/nav.json"}}, "docs"},
		{"deleting Go code", [][]string{{"rm", "--quiet", "internal/server/edge.go"}}, "go other"},
		{"making a docs page executable", [][]string{{"update-index", "--chmod=+x", "docs/site/kernels/boot-twice.html"}}, "docs"},
		{"a docs page and Go code at once", [][]string{{"mv", "docs/site/kernels/boot-twice.html", "docs/site/kernels/boot-once.html"}, {"rm", "--quiet", "go.sum"}}, "go scripts import docs other"},
	} {
		base := git(t, repo, "rev-parse", "HEAD")
		for _, args := range c.git {
			git(t, repo, args...)
		}
		git(t, repo, "commit", "--quiet", "-m", c.what)
		if needed, _ := changes(t, repo, base); needed != c.needs {
			t.Errorf("%s needs %q, want %q", c.what, needed, c.needs)
		}
	}
	// A change of no file at all runs what any change ran before.
	base := git(t, repo, "rev-parse", "HEAD")
	git(t, repo, "commit", "--quiet", "--allow-empty", "-m", "nothing")
	if needed, _ := changes(t, repo, base); needed != "go other" {
		t.Errorf("a change of no file needs %q, want %q", needed, "go other")
	}
}

// jobRuns says whether a job of the tests workflow runs for the changes
// script's answers. Every job but changes and CI result waits for changes
// and asks it for one or more answers, joined by ||: a job with any other
// condition, or with none, fails here, so none can run for a docs-only
// pull request unseen.
func jobRuns(t *testing.T, id, job string, answers map[string]bool) bool {
	t.Helper()
	if !strings.Contains(job, "    needs: changes\n") {
		t.Fatalf("%s does not wait for what the change needs", id)
	}
	cond := regexp.MustCompile(`(?m)^    if: (.*)$`).FindStringSubmatch(job)
	if cond == nil {
		t.Fatalf("%s runs whatever the change needs", id)
	}
	runs := false
	for _, term := range strings.Split(cond[1], " || ") {
		m := regexp.MustCompile(`^needs\.changes\.outputs\.([a-z]+) == 'true'$`).FindStringSubmatch(term)
		if m == nil {
			t.Fatalf("%s runs when %s, which this test cannot read", id, cond[1])
		}
		runs = runs || answers[m[1]]
	}
	return runs
}

// A pull request that changes only the docs pages runs the docs check
// alone, and CI result after it; one that changes anything else runs every
// job it ran before the docs lane, the docs check too where the pages are
// among its files. With no base, as on main, every job runs.
func TestEveryJobRunsOnlyForWhatTheChangeNeeds(t *testing.T) {
	for _, tool := range []string{"git", "bash"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
	ids, text := testsWorkflowJobs(t)
	if text["changes"] == "" || strings.Count(text["changes"], "\n    if:") != 1 || !strings.Contains(text["changes"], "\n    if: "+notADraft+"\n") {
		t.Fatal("the changes job does not run for every change but a draft's")
	}
	running := func(dir, base string) string {
		needed, _ := changes(t, dir, base)
		answers := map[string]bool{}
		for _, name := range strings.Fields(needed) {
			answers[name] = true
		}
		var jobs []string
		for _, id := range ids {
			if id != "changes" && id != "result" && jobRuns(t, id, text[id], answers) {
				jobs = append(jobs, id)
			}
		}
		return strings.Join(jobs, " ")
	}
	if got, want := running(t.TempDir(), ""), strings.Join(slices.DeleteFunc(slices.Clone(ids), func(id string) bool { return id == "changes" || id == "result" }), " "); got != want {
		t.Errorf("with no base the workflow runs %q, want every job: %q", got, want)
	}

	// A change to the web also starts the shipped web on macOS, in the
	// workflow's order of jobs.
	withReleaseWeb := func(jobs string) string { return strings.Replace(jobs, "checks", "checks release-web", 1) }

	// A change to Go code runs the web's job, whose tests ask a labd built
	// from it: a change to labd alone once left them failing on main.
	//
	// What a change of anything but the docs pages ran before the docs lane,
	// whatever its files: these jobs asked nothing of changes.
	const always = "python gpu-native checks"
	repo := t.TempDir()
	git(t, repo, "init", "--quiet")
	git(t, repo, "commit", "--quiet", "--allow-empty", "-m", "the base")
	for _, c := range []struct {
		files []string
		jobs  string
	}{
		{[]string{"docs/site/kernels/boot-once.html"}, "docs"},
		{[]string{"docs/site/nav.json", "docs/site/index.html", "docs/site/kernels/boot-twice.html"}, "docs"},
		{[]string{"docs/spec/spec.md"}, always},
		{[]string{"README.md"}, always},
		{[]string{"docs/design/DESIGN.md"}, withReleaseWeb(always) + " web"},
		{[]string{"cli/omarchy_m_test/network.py"}, "lab-wire " + always},
		{[]string{"internal/server/server.go"}, "go-linux go-macos lab-wire " + always + " web"},
		{[]string{"docs/site/kernels/boot-once.html", "internal/server/server.go"}, "go-linux go-macos lab-wire " + always + " web docs"},
		{[]string{"web/lib/docs/check.ts"}, "go-linux go-macos lab-wire " + withReleaseWeb(always) + " web"},
	} {
		base := git(t, repo, "rev-parse", "HEAD")
		for _, file := range c.files {
			path := filepath.Join(repo, filepath.FromSlash(file))
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, []byte(base+"\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			git(t, repo, "add", file)
		}
		git(t, repo, "commit", "--quiet", "-m", "a change")
		if got := running(repo, base); got != c.jobs {
			t.Errorf("a change to %q runs %q, want %q", c.files, got, c.jobs)
		}
	}
}

// CI result's step is run here as GitHub runs it, with the results of the
// jobs it waits for: it passes when the docs check alone ran and passed,
// and fails when any job failed or was cancelled.
func TestCIResultPassesTheDocsLaneAloneAndNoFailure(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("needs bash")
	}
	ids, text := testsWorkflowJobs(t)
	m := regexp.MustCompile(`(?m)^        run: \|\n((?:          .*\n)+)`).FindAllStringSubmatch(text["result"], -1)
	if len(m) != 1 {
		t.Fatal("CI result does not have one step of lines to run")
	}
	step := filepath.Join(t.TempDir(), "step")
	if err := os.WriteFile(step, []byte(regexp.MustCompile(`(?m)^          `).ReplaceAllString(m[0][1], "")), 0o644); err != nil {
		t.Fatal(err)
	}
	results := func(docs, others string) string {
		var r []string
		for _, id := range ids {
			switch id {
			case "result":
			case "changes":
				r = append(r, "success")
			case "docs":
				r = append(r, docs)
			default:
				r = append(r, others)
			}
		}
		return strings.Join(r, " ")
	}
	for _, c := range []struct {
		when, results string
		passes        bool
	}{
		{"the docs check alone ran and passed", results("success", "skipped"), true},
		{"the docs check alone ran and failed", results("failure", "skipped"), false},
		{"the docs check was cancelled", results("cancelled", "skipped"), false},
		{"every job ran and passed", results("success", "success"), true},
		{"every job but the docs check ran, and one failed", results("skipped", "success") + " failure", false},
		{"changes failed and every other job was skipped", "failure " + results("skipped", "skipped"), false},
	} {
		cmd := exec.Command("bash", "-e", step)
		cmd.Env = append(os.Environ(), "RESULTS="+c.results)
		out, err := cmd.CombinedOutput()
		if _, ended := err.(*exec.ExitError); err != nil && !ended {
			t.Fatal(err)
		}
		if passed := err == nil; passed != c.passes {
			t.Errorf("when %s, CI result ended with status %d:\n%s", c.when, cmd.ProcessState.ExitCode(), out)
		}
	}
}

// scripts/ci-local runs what the workflow runs: it has no step for the
// Rails site any more, and one for the import, which it skips, saying what
// it needs, where no Postgres is named.
func TestTheLocalRunHasAStepForTheImportAndNoneForRails(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("needs bash")
	}
	top := root(t)
	local := func(step string) (said string, status int) {
		cmd := exec.Command("bash", filepath.Join(top, "scripts", "ci-local"), step)
		for _, v := range os.Environ() {
			if !strings.HasPrefix(v, "LAB_TEST_POSTGRES=") {
				cmd.Env = append(cmd.Env, v)
			}
		}
		out, err := cmd.CombinedOutput()
		if _, ended := err.(*exec.ExitError); err != nil && !ended {
			t.Fatal(err)
		}
		return string(out), cmd.ProcessState.ExitCode()
	}
	if said, status := local("site"); status != 2 || !strings.Contains(said, "unknown step: site") {
		t.Errorf("scripts/ci-local site ended with status %d and said:\n%s", status, said)
	}
	said, status := local("import")
	if status != 0 || !regexp.MustCompile(`(?m)^skip  import .*LAB_TEST_POSTGRES`).MatchString(said) || !strings.Contains(said, "ci-local: 0 passed, 1 skipped") {
		t.Errorf("scripts/ci-local import, with no Postgres named, ended with status %d and said:\n%s", status, said)
	}
}

// The Postgres a developer names is the import's step's alone, as only the
// import's job has one in the workflow. The steps run side by side and the
// test makes its tables anew: two runs of it in one database break each
// other.
func TestTheLocalRunGivesThePostgresToTheImportsStepAlone(t *testing.T) {
	var unit []string
	for _, line := range strings.Split(read(t, root(t), "scripts/ci-local"), "\n") {
		if strings.Contains(line, "$(.github/scripts/go-packages unit)") {
			unit = append(unit, line)
		}
	}
	if len(unit) != 1 || !strings.Contains(unit[0], " env -u LAB_TEST_POSTGRES go test ") {
		t.Errorf("scripts/ci-local tests the packages, the import's reader among them, with the Postgres still named: %q", unit)
	}
}

// ciResultName is the result job's name: CI result, but for a draft.
const ciResultName = "${{ github.event.pull_request.draft && 'Draft, tested once ready' || 'CI result' }}"

// notADraft is the changes job's condition: it runs for all but a draft.
const notADraft = "${{ !github.event.pull_request.draft }}"

// A draft pull request runs no job but the result: the changes job runs for
// all but a draft, and every other job waits for it, so is skipped with it.
// The result runs, since a skipped CI result would pass, and reports under
// another name, so a draft never passes the required check; a head that is
// not a draft's has CI result only from a run of its jobs. Making a pull
// request a draft cancels its run; marking it ready starts one.
func TestADraftRunsNothingAndNeverPassesTheRequiredCheck(t *testing.T) {
	workflow := read(t, root(t), testsWorkflow)
	ids, text := testsWorkflowJobs(t)
	if !strings.Contains(workflow, "\non:\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review, converted_to_draft]\n") {
		t.Error("making a pull request a draft or marking it ready does not start a run")
	}
	if !strings.Contains(text["changes"], "\n    if: "+notADraft+"\n") {
		t.Errorf("the changes job does not run only for all but a draft")
	}
	for _, id := range ids {
		if id == "changes" || id == "result" {
			continue
		}
		cond := regexp.MustCompile(`(?m)^    if: (.*)$`).FindStringSubmatch(text[id])
		if !strings.Contains(text[id], "    needs: changes\n") || cond == nil || regexp.MustCompile(`always\(\)|cancelled\(\)|failure\(\)`).MatchString(cond[1]) {
			t.Errorf("%s can run without the changes job", id)
		}
	}
	if !strings.Contains(text["result"], "    name: "+ciResultName+"\n") || !strings.Contains(text["result"], "    if: always()\n") {
		t.Errorf("the result job does not run for a draft under its own name, %s", ciResultName)
	}
}

// The changes script fails when grep does, rather than answer false: with no
// answers every job would be skipped, and a skip passes.
func TestTheChangesScriptFailsWhenGrepDoes(t *testing.T) {
	for _, tool := range []string{"git", "bash"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
	repo := t.TempDir()
	git(t, repo, "init", "--quiet")
	git(t, repo, "commit", "--quiet", "--allow-empty", "-m", "the base")
	base := git(t, repo, "rev-parse", "HEAD")
	if err := os.WriteFile(filepath.Join(repo, "README.md"), []byte("changed\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, repo, "add", "README.md")
	git(t, repo, "commit", "--quiet", "-m", "a change")
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "grep"), []byte("#!/bin/sh\necho 'grep: out of memory' >&2\nexit 2\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("bash", filepath.Join(root(t), ".github", "scripts", "changes"), base)
	cmd.Dir = repo
	cmd.Env = append(os.Environ(), "PATH="+bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	out, err := cmd.Output()
	if err == nil || strings.Contains(string(out), "=") {
		t.Errorf("with grep failing the script ended %v and answered %q", err, out)
	}
}

// A new push to a pull request cancels the run of its earlier head; a push
// to main, a tag, the nightly and a manual run each have a group of their
// own, so nothing cancels them, nor drops one that waits.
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

// Every workflow runs on Namespace in omacom (with GitHub-hosted fallbacks
// when workflows run inside external forks), never on self-hosted runners,
// and never on pull_request_target. Pull-request Linux amd64 and arm64 jobs
// isolate external fork PRs onto the restricted untrusted profiles.
func TestWorkflowsRunOnNamespaceInOmacomWithHostedFallback(t *testing.T) {
	const (
		prLinuxAMD64  = "${{ github.repository_owner == 'omacom' && ((github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && 'namespace-profile-linux-amd64-4x16' || 'namespace-profile-untrusted-amd64-4x16') || 'ubuntu-latest' }}"
		testsMacOS    = "${{ github.repository_owner == 'omacom' && 'namespace-profile-macos-26-4x7' || 'macos-26' }}"
		goScriptsRun  = "${{ matrix.os == 'macos' && (github.repository_owner == 'omacom' && 'namespace-profile-macos-26-4x7' || 'macos-26') || (github.repository_owner == 'omacom' && ((github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && 'namespace-profile-linux-amd64-4x16' || 'namespace-profile-untrusted-amd64-4x16') || 'ubuntu-latest') }}"
		gpuNativeRun  = "${{ matrix.arch == 'arm64' && (github.repository_owner == 'omacom' && ((github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && 'namespace-profile-arm64-linux-apple-2x4' || 'namespace-profile-untrusted-arm64-apple-12x32') || 'ubuntu-24.04-arm') || (github.repository_owner == 'omacom' && ((github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && 'namespace-profile-linux-amd64-4x16' || 'namespace-profile-untrusted-amd64-4x16') || 'ubuntu-24.04') }}"
		driftLinuxRun = "${{ github.repository_owner == 'omacom' && 'namespace-profile-linux-amd64-4x16' || 'ubuntu-latest' }}"
	)
	workflowJobIDs := func(wf string) []string {
		_, jobs, ok := strings.Cut(wf, "\njobs:\n")
		if !ok {
			return nil
		}
		var out []string
		for _, line := range strings.Split(jobs, "\n") {
			if line != "" && !strings.HasPrefix(line, " ") && !strings.HasPrefix(line, "#") {
				break
			}
			if m := regexp.MustCompile(`^  ([A-Za-z_][A-Za-z0-9_-]*):\s*(?:#.*)?$`).FindStringSubmatch(line); m != nil {
				out = append(out, m[1])
			}
		}
		return out
	}
	yamlBlock := func(text string, keyIndent int, key string) (lines []string, found bool) {
		prefix := strings.Repeat(" ", keyIndent) + key + ":"
		all := strings.Split(text, "\n")
		for i, line := range all {
			if !strings.HasPrefix(line, prefix) {
				continue
			}
			rest := strings.TrimSpace(strings.SplitN(strings.TrimPrefix(line, prefix), "#", 2)[0])
			if rest != "" {
				return []string{rest}, true
			}
			for _, sub := range all[i+1:] {
				trimmed := strings.TrimSpace(sub)
				if trimmed == "" || strings.HasPrefix(trimmed, "#") {
					continue
				}
				indent := len(sub) - len(strings.TrimLeft(sub, " "))
				if indent <= keyIndent {
					break
				}
				clean := strings.TrimSpace(strings.SplitN(sub, "#", 2)[0])
				if clean != "" {
					lines = append(lines, clean)
				}
			}
			return lines, true
		}
		return nil, false
	}
	assertReadOnlyPerms := func(name, wf string) {
		t.Helper()
		perms := regexp.MustCompile(`(?m)^ *permissions:`).FindAllString(wf, -1)
		if len(perms) != 1 {
			t.Errorf("%s has %d permissions blocks, want exactly one top-level read-only block", name, len(perms))
		}
		lines, found := yamlBlock(wf, 0, "permissions")
		if !found || len(lines) != 1 || lines[0] != "contents: read" {
			t.Errorf("%s top-level permissions are %q, want only contents: read", name, lines)
		}
		for _, forbidden := range []string{"secrets.", "environment:"} {
			if strings.Contains(wf, forbidden) {
				t.Errorf("%s references %q", name, forbidden)
			}
		}
	}

	top := root(t)
	for _, wfName := range []string{".github/workflows/tests.yml", ".github/workflows/release.yml", ".github/workflows/catalogue-drift.yml"} {
		wf := read(t, top, wfName)
		if strings.Contains(wf, "self-hosted") {
			t.Errorf("%s references self-hosted", wfName)
		}
		if strings.Contains(wf, "pull_request_target") {
			t.Errorf("%s uses pull_request_target", wfName)
		}
	}

	testsWf := read(t, top, testsWorkflow)
	assertReadOnlyPerms("tests.yml", testsWf)
	wantTests := map[string]string{
		"changes":     prLinuxAMD64,
		"go-linux":    prLinuxAMD64,
		"go-macos":    testsMacOS,
		"lab-wire":    prLinuxAMD64,
		"go-scripts":  goScriptsRun,
		"python":      prLinuxAMD64,
		"gpu-native":  gpuNativeRun,
		"checks":      prLinuxAMD64,
		"release-web": testsMacOS,
		"import":      prLinuxAMD64,
		"web":         prLinuxAMD64,
		"docs":        prLinuxAMD64,
		"result":      prLinuxAMD64,
	}
	ids, text := testsWorkflowJobs(t)
	allTestIDs := workflowJobIDs(testsWf)
	if len(allTestIDs) != len(wantTests) || len(ids) != len(wantTests) {
		t.Errorf("tests.yml has jobs %v (parsed %v), want %d", allTestIDs, ids, len(wantTests))
	}
	for id, want := range wantTests {
		body, ok := text[id]
		if !ok {
			t.Errorf("tests.yml is missing expected job %q", id)
			continue
		}
		runs := regexp.MustCompile(`(?m)^    runs-on: *(.*)$`).FindAllStringSubmatch(body, -1)
		if len(runs) != 1 || runs[0][1] != want {
			t.Errorf("tests.yml job %s runs-on %v, want %q", id, runs, want)
		}
	}
	for _, id := range allTestIDs {
		if _, ok := wantTests[id]; !ok {
			t.Errorf("unexpected job %q in tests.yml: add its expected Namespace runner", id)
		}
	}
	if lines, found := yamlBlock(text["go-scripts"], 6, "matrix"); !found || len(lines) != 1 || lines[0] != "os: [linux, macos]" {
		t.Errorf("tests.yml go-scripts matrix is %q, want only os: [linux, macos]", lines)
	}
	if lines, found := yamlBlock(text["gpu-native"], 6, "matrix"); !found || len(lines) != 1 || lines[0] != "arch: [amd64, arm64]" {
		t.Errorf("tests.yml gpu-native matrix is %q, want only arch: [amd64, arm64]", lines)
	}

	releaseWf := read(t, top, ".github/workflows/release.yml")
	if got := strings.Join(workflowJobIDs(releaseWf), " "); got != "macos build web publish" {
		t.Errorf("release.yml jobs are %q, want %q", got, "macos build web publish")
	}

	driftWf := read(t, top, ".github/workflows/catalogue-drift.yml")
	assertReadOnlyPerms("catalogue-drift.yml", driftWf)
	if strings.Contains(driftWf, "pull_request") {
		t.Error("catalogue-drift.yml triggers on pull_request")
	}
	if got := strings.Join(workflowJobIDs(driftWf), " "); got != "drift" {
		t.Errorf("catalogue-drift.yml jobs are %q, want %q", got, "drift")
	}
	if runs := regexp.MustCompile(`(?m)^    runs-on: *(.*)$`).FindAllStringSubmatch(driftWf, -1); len(runs) != 1 || runs[0][1] != driftLinuxRun {
		t.Errorf("catalogue-drift.yml runs-on %v, want %q", runs, driftLinuxRun)
	}
}
