package repotest

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// What a change to the lab's web has to pass, in the order it is run.
const webCommands = `
corepack pnpm install --frozen-lockfile
corepack pnpm --filter web typecheck
corepack pnpm --filter web lint
corepack pnpm --filter web test
corepack pnpm --filter web build
corepack pnpm --filter web docs-check
`

// The lab's web has one job in the tests workflow, run when the changes
// script says a change needs it, and scripts/ci-local has a step that runs
// the same commands.
func TestTheWebsJobAndTheLocalStepRunTheSameCommands(t *testing.T) {
	_, text := testsWorkflowJobs(t)
	job := text["web"]
	for _, want := range []string{
		"    needs: changes\n",
		"    if: needs.changes.outputs.web == 'true' || needs.changes.outputs.go == 'true'\n",
	} {
		if !strings.Contains(job, want) {
			t.Errorf("the web's job lacks %q", want)
		}
	}
	want := strings.Join(lines(webCommands), "\n")
	commands := func(pattern, in string) string {
		var out []string
		for _, m := range regexp.MustCompile(pattern).FindAllStringSubmatch(in, -1) {
			out = append(out, m[1])
		}
		return strings.Join(out, "\n")
	}
	if got := commands(`(?m)^      - run: (corepack pnpm .*)$`, job); got != want {
		t.Errorf("the web's job runs:\n%s\nwant:\n%s", got, want)
	}
	_, step, _ := strings.Cut(read(t, root(t), "scripts/ci-local"), "\nstep_web() {\n")
	step, _, _ = strings.Cut(step, "\n}\n")
	if got := commands(`(?m)^  run "[^"]+" (corepack pnpm .*)$`, step); got != want {
		t.Errorf("the web step of scripts/ci-local runs:\n%s\nwant:\n%s", got, want)
	}
}

// The Node the web is tested on is named in one file, as one exact version,
// and pnpm in one, with the hash Corepack holds what it fetches to. Corepack
// comes with no Node any more: the job fetches one version of it and checks
// the file before it is installed.
func TestTheWebsToolsAreEachNamedOnceAndExactly(t *testing.T) {
	top := root(t)
	if v := read(t, top, "web/.node-version"); !regexp.MustCompile(`^\d+\.\d+\.\d+\n$`).MatchString(v) {
		t.Errorf("web/.node-version holds %q, want one exact version", v)
	}
	if !regexp.MustCompile(`(?m)^  "packageManager": "pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}"$`).MatchString(read(t, top, "package.json")) {
		t.Error("package.json does not name one exact pnpm with its SHA-512")
	}
	workflow := read(t, top, testsWorkflow)
	_, text := testsWorkflowJobs(t)
	job := text["web"]
	if !strings.Contains(job, "          node-version-file: web/.node-version\n") {
		t.Error("the web's job does not take its Node from web/.node-version")
	}
	for _, elsewhere := range []string{"node-version:", "pnpm@", "pnpm/action-setup"} {
		if strings.Contains(workflow, elsewhere) {
			t.Errorf("the tests workflow says %q: Node is named by web/.node-version and pnpm by package.json", elsewhere)
		}
	}
	fetched := regexp.MustCompile(`https://registry\.npmjs\.org/corepack/-/corepack-\d+\.\d+\.\d+\.tgz`).FindStringIndex(job)
	checked := regexp.MustCompile(`(?m)^          echo "[0-9a-f]{64}  \$f" \| shasum -a 256 -c -$`).FindStringIndex(job)
	installed := strings.Index(job, `npm install --global "$f"`)
	if fetched == nil || checked == nil || !(fetched[0] < checked[0] && checked[0] < installed) {
		t.Error("the web's job does not fetch one version of Corepack, check its SHA-256 and only then install it")
	}
}

// A machine with no Node runs every other step: the local run skips the
// web's and says what it needs. The step is run here with nothing to be
// found but what the script itself calls, so no Go test needs Node.
func TestTheLocalRunSkipsTheWebsStepWhereThereIsNoNode(t *testing.T) {
	bin := t.TempDir()
	for _, tool := range []string{"bash", "dirname", "mktemp", "uname", "mkdir", "cat", "grep", "rm"} {
		path, err := exec.LookPath(tool)
		if err != nil {
			t.Skipf("needs %s", tool)
		}
		if err := os.Symlink(path, filepath.Join(bin, tool)); err != nil {
			t.Fatal(err)
		}
	}
	cmd := exec.Command(filepath.Join(bin, "bash"), filepath.Join(root(t), "scripts", "ci-local"), "web")
	cmd.Env = []string{"PATH=" + bin, "HOME=" + t.TempDir(), "TMPDIR=" + t.TempDir()}
	out, err := cmd.CombinedOutput()
	if _, ended := err.(*exec.ExitError); err != nil && !ended {
		t.Fatal(err)
	}
	said := string(out)
	if cmd.ProcessState.ExitCode() != 0 || !regexp.MustCompile(`(?m)^skip  web .*needs Node `).MatchString(said) || !strings.Contains(said, "ci-local: 0 passed, 1 skipped") {
		t.Errorf("scripts/ci-local web, with no Node, ended with status %d and said:\n%s", cmd.ProcessState.ExitCode(), said)
	}
}

// What installing and building the web leaves in a checkout is not offered
// for a commit; the web's own files, and pnpm's at the root, are.
func TestWhatBuildingTheWebLeavesIsNotOfferedForACommit(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("needs git")
	}
	left := []string{
		"node_modules/.modules.yaml",
		"web/node_modules/next/package.json",
		"web/.next/BUILD_ID",
		"web/next-env.d.ts",
		"web/tsconfig.tsbuildinfo",
	}
	kept := []string{
		"package.json",
		"pnpm-lock.yaml",
		"pnpm-workspace.yaml",
		"web/package.json",
		"web/next.config.ts",
		"web/app/page.tsx",
		"web/app/fonts/Geist-Variable.woff2",
		"web/lib/utils.ts",
	}
	repo := t.TempDir()
	git(t, repo, "init", "--quiet")
	for _, name := range append(append([]string{}, left...), kept...) {
		path := filepath.Join(repo, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("left\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(repo, ".gitignore"), []byte(read(t, root(t), ".gitignore")), 0o644); err != nil {
		t.Fatal(err)
	}
	offered := "\n" + git(t, repo, "status", "--porcelain", "--untracked-files=all") + "\n"
	for _, name := range left {
		if strings.Contains(offered, name) {
			t.Errorf("%s would be offered for a commit", name)
		}
	}
	for _, name := range kept {
		if !strings.Contains(offered, "\n?? "+name+"\n") {
			t.Errorf("%s is not offered for a commit:\n%s", name, offered)
		}
	}
}

// The docs pages' job runs the web's docs check as the web's job and the
// local step do, on the same Node and pnpm, and nothing more: a change to
// the pages alone needs no build of the web.
func TestTheDocsJobRunsTheWebsDocsCheckAlone(t *testing.T) {
	_, text := testsWorkflowJobs(t)
	job := text["docs"]
	for _, want := range []string{
		"    needs: changes\n",
		"    if: needs.changes.outputs.docs == 'true'\n",
		"          node-version-file: web/.node-version\n",
		`          npm install --global "$f"` + "\n",
	} {
		if !strings.Contains(job, want) {
			t.Errorf("the docs pages' job lacks %q", want)
		}
	}
	var runs []string
	for _, m := range regexp.MustCompile(`(?m)^      - run: (corepack pnpm .*)$`).FindAllStringSubmatch(job, -1) {
		runs = append(runs, m[1])
	}
	if want := "corepack pnpm install --frozen-lockfile\ncorepack pnpm --filter web docs-check"; strings.Join(runs, "\n") != want {
		t.Errorf("the docs pages' job runs:\n%s\nwant:\n%s", strings.Join(runs, "\n"), want)
	}
	corepack := regexp.MustCompile(`(?m)^          echo "[0-9a-f]{64}  \$f" \| shasum -a 256 -c -$`)
	if a, b := corepack.FindString(job), corepack.FindString(text["web"]); a == "" || a != b {
		t.Error("the docs pages' job does not check the Corepack it installs against the web job's sum")
	}
}
