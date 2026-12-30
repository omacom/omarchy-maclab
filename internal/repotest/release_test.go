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

// The release workflow's rules (spec, section 11, "A Lab release"), read from
// the file: the environment's own rules are the owner's to set on GitHub.
func TestReleaseWorkflow(t *testing.T) {
	top := root(t)
	wf := read(t, top, ".github/workflows/release.yml")

	if !strings.Contains(wf, "on:\n  push:\n    branches: [\"main\"]\n    tags: [\"v*\"]\n    paths-ignore: [\"docs/site/**\"]\n\n") {
		t.Error("the trigger is not a push to main, but for one of the docs pages alone, or a v* tag")
	}
	for _, other := range []string{"pull_request", "workflow_dispatch", "schedule:"} {
		if strings.Contains(wf, other) {
			t.Errorf("a second trigger: %s", other)
		}
	}
	if strings.Contains(wf, "self-hosted") {
		t.Error("a self-hosted runner")
	}
	const (
		releaseMacOSRunner      = "${{ github.repository_owner == 'omacom' && 'namespace-profile-macos-15-4x7' || 'macos-15' }}"
		releaseArm64LinuxRunner = "${{ github.repository_owner == 'omacom' && 'namespace-profile-arm64-linux-apple-2x4' || 'ubuntu-24.04-arm' }}"
	)
	// One macOS runner, with a pinned Xcode, builds the reset tool, the
	// macOS benchmark programs and the web, and nothing else; one arm64
	// Linux runner builds every other file; and one macOS runner starts
	// the shipped web, which the Linux runners cannot. In omacom every job
	// runs on Namespace with GitHub-hosted fallbacks on external forks.
	mac, rest, ok := strings.Cut(wf, "\n  build:\n")
	if !ok || !strings.Contains(mac, "\n  macos:\n") {
		t.Fatal("no macos job before the build job")
	}
	if runs := regexp.MustCompile(`runs-on: *(.*)`).FindAllStringSubmatch(mac, -1); len(runs) != 1 || runs[0][1] != releaseMacOSRunner {
		t.Errorf("the macOS files are built on %v, want %q", runs, releaseMacOSRunner)
	}
	var steps []string
	for _, m := range regexp.MustCompile(`(?m)^ +run: *(.*)$`).FindAllStringSubmatch(mac, -1) {
		steps = append(steps, m[1])
	}
	if want := []string{
		`release/reset-tool.sh "$RUNNER_TEMP/reset-tool"`,
		`release/bench.sh darwin "$RUNNER_TEMP/bench/darwin-arm64"`,
		`tar -cf "$RUNNER_TEMP/bench-darwin.tar" -C "$RUNNER_TEMP/bench" darwin-arm64`,
		`release/web.sh "$RUNNER_TEMP/web"`,
		`tar --no-xattrs --no-mac-metadata -cf "$RUNNER_TEMP/web.tar" -C "$RUNNER_TEMP" web`,
	}; strings.Join(steps, "\n") != strings.Join(want, "\n") {
		t.Errorf("the macOS runner runs %q, want %q: the reset tool, the benchmark programs and the web alone", steps, want)
	}
	xcode := regexp.MustCompile(`(?m)^      DEVELOPER_DIR: /Applications/Xcode_(\d+\.\d+(?:\.\d+)?)\.app/Contents/Developer\n      BENCH_XCODE: Xcode (\S+)$`).FindStringSubmatch(mac)
	if xcode == nil || xcode[1] != xcode[2] {
		t.Errorf("the macOS runner doesn't pin one Xcode and check it is the one: %q", xcode)
	}
	for _, s := range []string{"setup-go", "setup-python", "setup-node", "npm ", "release/build.sh", "make ", "brew ", "secrets."} {
		if strings.Contains(mac, s) {
			t.Errorf("the macos job has %q: the macOS runner builds only the reset tool, the benchmark programs and the web, the web with the Node and Corepack release/node-pin pins", s)
		}
	}
	linux, web, ok := strings.Cut(rest, "\n  web:\n")
	if !ok {
		t.Fatal("no web job after the build job")
	}
	web, afterWeb, ok := strings.Cut(web, "\n  publish:\n")
	if !ok {
		t.Fatal("no publish job after the web job")
	}
	if runs := regexp.MustCompile(`runs-on: *(.*)`).FindAllStringSubmatch(web, -1); len(runs) != 1 || runs[0][1] != releaseMacOSRunner {
		t.Errorf("the shipped web is started on %v, want %q", runs, releaseMacOSRunner)
	}
	if runs := regexp.MustCompile(`runs-on: *(.*)`).FindAllStringSubmatch(linux, -1); len(runs) != 1 || runs[0][1] != releaseArm64LinuxRunner {
		t.Errorf("the build job runs on %v, want %q", runs, releaseArm64LinuxRunner)
	}
	if runs := regexp.MustCompile(`runs-on: *(.*)`).FindAllStringSubmatch(afterWeb, -1); len(runs) != 1 || runs[0][1] != releaseArm64LinuxRunner {
		t.Errorf("the publish job runs on %v, want %q", runs, releaseArm64LinuxRunner)
	}
	for _, s := range []string{
		"    needs: build\n",
		"          name: lab-release\n",
		`tar -xpzf "$RUNNER_TEMP/dist/lab-server-darwin-arm64.tar.gz" -C "$RUNNER_TEMP/unpacked" --no-same-owner`,
		`web_answers "$RUNNER_TEMP/unpacked/lab-server/node/bin/node" "$RUNNER_TEMP/unpacked/lab-server"`,
	} {
		if !strings.Contains(web, s) {
			t.Errorf("the web job lacks %q: it starts the shipped web, from the bundle as Deploy unpacks it", s)
		}
	}
	for _, s := range []string{"secrets.", "release/build.sh", "release/web.sh", "upload-artifact", "setup-"} {
		if strings.Contains(web, s) {
			t.Errorf("the web job has %q: it starts what the build job packed, and builds nothing", s)
		}
	}
	if strings.Contains(wf, "LAB_RELEASE_WITHOUT") {
		t.Error("the release workflow leaves out files: only a release made on one machine may")
	}
	for _, m := range regexp.MustCompile(`secrets\.(\w+)`).FindAllStringSubmatch(wf, -1) {
		if m[1] != "RELEASE_SIGNING_KEY" {
			t.Errorf("a second secret: %s", m[1])
		}
	}

	build, publish, ok := strings.Cut(wf, "\n  publish:\n")
	if !ok || !strings.Contains(build, "\n  build:\n") {
		t.Fatal("no build job followed by a publish job")
	}
	for _, s := range []string{"secrets.", "environment:", "contents: write", "release/sign.sh", "gh release"} {
		if strings.Contains(build, s) {
			t.Errorf("the build job has %q: it runs before the owner's approval", s)
		}
	}
	for _, s := range []string{
		"release/check.sh",
		`LAB_RELEASE="${{ steps.tag.outputs.tag }}" RESET_TOOL="$RUNNER_TEMP/reset-tool/macvdmtool" BENCH_PROGRAMS="$RUNNER_TEMP/bench" LAB_WEB="$RUNNER_TEMP/web" release/build.sh`,
		"name: web\n",
		`tar -xf "$RUNNER_TEMP/web.tar" -C "$RUNNER_TEMP"`,
		"          for f in node/bin/node web/server.mjs web/.next/BUILD_ID; do\n            grep -qx \"lab-server/$f\" \"$RUNNER_TEMP/bundle-files\"\n",
		"    needs: macos\n",
		"grep -qx lab-server/bin/macvdmtool",
		`release/bench.sh linux "$RUNNER_TEMP/bench/linux-arm64"`,
		"          CC: clang-18\n          CXX: clang++-18\n",
		"name: bench-darwin\n",
		`for a in "${RELEASE_BENCH[@]}"; do`,
		`git merge-base --is-ancestor HEAD origin/main`,
	} {
		if !strings.Contains(build, s) {
			t.Errorf("the build job lacks %q", s)
		}
	}
	for _, s := range []string{
		"    needs: [build, web]\n",
		"    environment: release\n",
		"secrets.RELEASE_SIGNING_KEY",
		"release/sign.sh",
		`release/verify.sh dist release/allowed_signers "$TAG"`,
	} {
		if !strings.Contains(publish, s) {
			t.Errorf("the publish job lacks %q", s)
		}
	}
	for _, s := range []string{"go build", "setup-go", "make ", "release/build.sh", "pip ", "npm "} {
		if strings.Contains(publish, s) {
			t.Errorf("the publish job has %q: the release key shares no job with a build", s)
		}
	}

	// A Release candidate is a pre-release and never latest; vX.Y.Z is latest.
	candidate, final, ok := strings.Cut(publish, "\n          if [[ \"$TAG\" == *-rc.* ]]; then\n")
	if !ok {
		t.Fatal("the publish step doesn't tell a Release candidate from a Lab release")
	}
	candidate, final, ok = strings.Cut(final, "\n          else\n")
	if !ok {
		t.Fatal("the publish step doesn't have an else branch for vX.Y.Z")
	}
	if !strings.Contains(candidate, "--prerelease --latest=false") {
		t.Error("a Release candidate is not published as a pre-release that is never latest")
	}
	if strings.Contains(strings.ReplaceAll(candidate, "--latest=false", ""), "--latest") || strings.Contains(candidate, "--generate-notes") {
		t.Error("a Release candidate is marked latest or gets release notes")
	}
	if !strings.Contains(final, "--latest") || strings.Contains(final, "--latest=false") || strings.Contains(final, "--prerelease") {
		t.Error("vX.Y.Z is not published as latest")
	}
	if !strings.Contains(final, "--generate-notes") {
		t.Error("vX.Y.Z gets no generated release notes")
	}

	if tests := read(t, top, ".github/workflows/tests.yml"); !strings.Contains(tests, "release/check.sh") {
		t.Error("the tests workflow doesn't build and check a Lab release's files")
	}
}

// The files of a Lab release, as release/lib.sh lists them for every
// script: the benchmark programs among them (spec, section 22, "Built by
// the lab"), and LAB_RELEASE_WITHOUT leaving out only those.
func TestReleaseFiles(t *testing.T) {
	top := root(t)
	list := func(without string) (string, error) {
		cmd := exec.Command("bash", "-c", `. "$1/release/lib.sh" && printf '%s\n' "${RELEASE_FILES[@]}"`, "files", top)
		cmd.Env = append(os.Environ(), "LAB_RELEASE_WITHOUT="+without)
		out, err := cmd.CombinedOutput()
		return string(out), err
	}
	out, err := list("")
	if err != nil {
		t.Fatalf("release/lib.sh: %v\n%s", err, out)
	}
	want := []string{
		"omarchy-m-test.tar.gz", "VERSION", "lab-darwin-arm64", "lab-linux-arm64", "lab-linux-amd64",
		"lab-server-darwin-arm64.tar.gz", "lab-macos-runner-darwin-arm64.tar.gz", "lab-controller-darwin-arm64.tar.gz",
		"bench-coremark-darwin-arm64.tar.gz", "bench-stream-darwin-arm64.tar.gz", "bench-clpeak-darwin-arm64.tar.gz",
		"bench-fio-darwin-arm64.tar.gz", "bench-ane-bench-darwin-arm64.tar.gz", "bench-smc-power-darwin-arm64.tar.gz",
		"bench-mlx-bench-darwin-arm64.tar.gz",
		"bench-coremark-linux-arm64.tar.gz", "bench-stream-linux-arm64.tar.gz", "bench-clpeak-linux-arm64.tar.gz",
		"bench-fio-linux-arm64.tar.gz",
	}
	if got := strings.Fields(out); strings.Join(got, " ") != strings.Join(want, " ") {
		t.Errorf("a Lab release's files are\n%q\nwant\n%q", got, want)
	}

	out, err = list("bench-mlx-bench-darwin-arm64.tar.gz bench-clpeak-linux-arm64.tar.gz")
	if err != nil {
		t.Fatalf("leaving out two benchmark archives: %v\n%s", err, out)
	}
	if got := strings.Fields(out); len(got) != len(want)-2 || strings.Contains(out, "mlx-bench") || strings.Contains(out, "clpeak-linux") {
		t.Errorf("LAB_RELEASE_WITHOUT left %q", got)
	}
	for _, other := range []string{"lab-linux-amd64", "VERSION", "bench-geekbench-darwin-arm64.tar.gz"} {
		if out, err := list(other); err == nil {
			t.Errorf("LAB_RELEASE_WITHOUT=%s was taken: %s", other, out)
		}
	}

	for _, rel := range []string{"release/build.sh", "release/check.sh", "release/verify.sh", "release/local.sh"} {
		if !strings.Contains(read(t, top, rel), "bench") {
			t.Errorf("%s doesn't know the benchmark programs", rel)
		}
	}
}

// One key, pinned in four places that must agree.
func TestReleaseKeyPins(t *testing.T) {
	top := root(t)
	signers := strings.TrimSpace(read(t, top, "release/allowed_signers"))
	if strings.Count(signers, "\n") != 0 || !strings.HasPrefix(signers, `release@omarchy-m-testing.org namespaces="omarchy-m-test-release" ssh-ed25519 `) {
		t.Fatalf("release/allowed_signers is not one ed25519 release key: %q", signers)
	}
	for _, rel := range []string{"installer/install.sh", "installer/install-lab.sh", "release/macos-runner/install.sh", "docs/lab-test.md"} {
		if !strings.Contains(read(t, top, rel), signers) {
			t.Errorf("%s doesn't pin the key of release/allowed_signers", rel)
		}
	}
	lib := read(t, top, "release/lib.sh")
	agent := read(t, top, "internal/agent/release.go")
	for _, name := range []string{"release@omarchy-m-testing.org", "omarchy-m-test-release"} {
		if !strings.Contains(lib, `"`+name+`"`) || !strings.Contains(agent, `"`+name+`"`) {
			t.Errorf("release/lib.sh and internal/agent/release.go don't both sign as %s", name)
		}
	}
}

// The web rides in the mini's bundle (spec, section 11, "The web rides in the
// server bundle"): its two builds, as release/lib.sh names them for every
// script, and the Node they run on, which release/node-pin pins by version
// and SHA-256 with the Corepack the web is built by. The Node is the one the
// web is tested on, and the Corepack the one the tests workflow installs.
func TestTheReleaseCarriesTheWebAndTheNodeItsPinNames(t *testing.T) {
	top := root(t)
	cmd := exec.Command("bash", "-c", `. "$1/release/lib.sh" && printf '%s\n' "${RELEASE_WEB_BUILDS[@]}" && pinned node && pinned corepack && node_version && echo "$RELEASE_WEB_BOUND"`, "web", top)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("release/lib.sh: %v\n%s", err, out)
	}
	said := strings.Split(strings.TrimSpace(string(out)), "\n")
	if len(said) != 5 {
		t.Fatalf("release/lib.sh says %q", said)
	}
	if builds := said[0]; builds != "web" {
		t.Errorf("the bundle carries the web's builds %q, want web (the root)", builds)
	}
	node := regexp.MustCompile(`^([0-9a-f]{64}) node-v(\d+\.\d+\.\d+)-darwin-arm64\.tar\.gz$`).FindStringSubmatch(said[1])
	if node == nil {
		t.Fatalf("release/node-pin pins %q, want the SHA-256 of one Node for macOS on arm64", said[1])
	}
	if tested := strings.TrimSpace(read(t, top, "web/.node-version")); node[2] != tested || said[3] != "v"+tested {
		t.Errorf("release/node-pin pins Node %s (%s) and the web is tested on %s", node[2], said[3], tested)
	}
	corepack := regexp.MustCompile(`^([0-9a-f]{64}) corepack-(\d+\.\d+\.\d+)\.tgz$`).FindStringSubmatch(said[2])
	tests := read(t, top, testsWorkflow)
	if corepack == nil || !strings.Contains(tests, "/corepack/-/corepack-"+corepack[2]+".tgz") || !strings.Contains(tests, `echo "`+corepack[1]+`  $f"`) {
		t.Errorf("release/node-pin pins Corepack %q, not the one the tests workflow installs", said[2])
	}
	if bound, err := strconv.Atoi(said[4]); err != nil || bound <= 0 {
		t.Errorf("RELEASE_WEB_BOUND is %q", said[4])
	}
	for rel, wants := range map[string][]string{
		"release/web.sh":   {`refused_pin "$1" "$3"`, "deploy --prod", "web_refused"},
		"release/build.sh": {"LAB_WEB", `refused_pin node "$web/$node_file"`, "web_refused"},
		"release/check.sh": {"refused_web", "web_refused", "web_answers", "tree_of"},
		"release/local.sh": {"release/web.sh", "LAB_WEB"},
	} {
		text := read(t, top, rel)
		for _, want := range wants {
			if !strings.Contains(text, want) {
				t.Errorf("%s lacks %q", rel, want)
			}
		}
	}
	// Node comes from nodejs.org alone, and only when a release is built:
	// nothing on the mini fetches or names it.
	if !strings.Contains(read(t, top, "release/web.sh"), `"https://nodejs.org/dist/$version/$node_file"`) {
		t.Error("release/web.sh does not fetch the pinned Node from nodejs.org")
	}
	if strings.Contains(read(t, top, "scripts/mini/deploy"), "nodejs.org") {
		t.Error("Deploy fetches Node")
	}
}

// A merge that changes only the docs pages makes no Lab release: the
// release workflow ignores a push of them alone, and the pages go live
// through the docs hook. What it ignores is what the changes script calls a
// change to the docs pages alone, the one change that runs only the docs
// check, so no other change merges without a release. A tag is a release
// whatever it holds: GitHub reads no path filter for a tag.
func TestADocsOnlyMergeMakesNoRelease(t *testing.T) {
	for _, tool := range []string{"git", "bash"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("needs %s", tool)
		}
	}
	wf := read(t, root(t), ".github/workflows/release.yml")
	ignored := regexp.MustCompile(`(?m)^ +paths(?:-ignore)?:(.*)$`).FindAllStringSubmatch(wf, -1)
	if len(ignored) != 1 || strings.TrimSpace(ignored[0][1]) != `["docs/site/**"]` {
		t.Fatalf("the release workflow's path filters are %q, want paths-ignore: [\"docs/site/**\"] alone", ignored)
	}
	repo := t.TempDir()
	git(t, repo, "init", "--quiet")
	git(t, repo, "commit", "--quiet", "--allow-empty", "-m", "the base")
	for _, file := range []string{
		"docs/site/kernels/boot-once.html",
		"docs/site/nav.json",
		"docs/site/index.html",
		"docs/sitemap.html",
		"docs/spec/spec.md",
		"web/lib/docs/check.ts",
		"internal/server/server.go",
	} {
		base := git(t, repo, "rev-parse", "HEAD")
		path := filepath.Join(repo, filepath.FromSlash(file))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("changed\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		git(t, repo, "add", file)
		git(t, repo, "commit", "--quiet", "-m", file)
		needed, _ := changes(t, repo, base)
		docsOnly := !slices.Contains(strings.Fields(needed), "other")
		if released := !strings.HasPrefix(file, "docs/site/"); released == docsOnly {
			t.Errorf("a merge of %s alone is released %v, and the changes script calls it a change to the docs pages alone %v", file, released, docsOnly)
		}
	}
}

// Run the two archive checks on listings much larger than a pipe, with
// the file they look for first. Both producers must finish under pipefail.
func TestReleaseChecksLargeBenchmarkArchives(t *testing.T) {
	check := read(t, root(t), "release/check.sh")
	_, rest, ok := strings.Cut(check, "|| fail \"no benchmark archive was checked\"\n")
	checks, _, end := strings.Cut(rest, "# The fixed lines of the release notes.")
	if !ok || !end || strings.TrimSpace(checks) == "" {
		t.Fatal("cannot find the benchmark archive checks")
	}
	cmd := exec.Command("bash", "-c", `set -euo pipefail
t=$1
if command -v gtar >/dev/null; then tar() { gtar "$@"; }; fi
fail() { echo "$*" >&2; exit 1; }
mkdir -p "$t/dist"
cd "$t"
for p in mlx-bench ane-bench; do
  case $p in
    mlx-bench) file=bench-mlx-bench/bin/mlx.metallib ;;
    ane-bench) file=bench-ane-bench/MobileNetV1.mlmodelc/coremldata.bin ;;
  esac
  mkdir -p "$(dirname "$file")"
  touch "$file"
  # Repeat one trailing name to avoid making thousands of files.
  touch bench-$p/another-file-in-the-archive
  echo "$file" > names
  awk -v p="$p" 'BEGIN { for(i=0;i<8192;i++) print "bench-" p "/another-file-in-the-archive" }' >> names
  tar -czf "dist/bench-$p-darwin-arm64.tar.gz" -T names
done
`+checks, "check", t.TempDir())
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("large benchmark archives: %v\n%s", err, out)
	}
}
