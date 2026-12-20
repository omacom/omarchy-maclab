package cloudtest

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

// scripts/cutover/web-owner, the owner's part of the move to the lab's web
// (#149, #165), played through: Cloudflare is this package's stand-in, the
// mini a folder reached by a stand-in for ssh, GitHub a stand-in for gh that
// keeps its webhooks in files, and dig and the browser stand-ins too. The
// owner's own lines are typed by the test, as he would in another terminal,
// while the guided run waits. Nothing here reaches Cloudflare, GitHub or the
// mini.

const (
	docsHost     = "docs.omarchy-mac.org"
	nextCallback = "https://lab.omarchy-mac.org/next/auth/callback/github"
	docsHookURL  = "https://lab.omarchy-mac.org/api/docs/hook"
	tunnelID     = "11111111-2222-4333-8444-555555555555"
)

// ownerSSH plays the mini: only the three things web-owner asks of it, in
// a folder that stands in for its /.
const ownerSSH = `#!/bin/bash
echo "ssh $*" >> "$OWNER_LOG"
while [[ $1 == -* ]]; do [[ $1 == -o ]] && shift; shift; done
host="$1" cmd="$2"
[[ $host == lab-mini ]] || { echo "ssh: Could not resolve hostname $host" >&2; exit 255; }
f="$MINI_ROOT/var/lab/secrets/docs-hook-secret"
case "$cmd" in
  "sudo -n -u lab /bin/sh -s")
    script="$(cat)"
    exec /bin/sh -c "${script//\/var\/lab\//$MINI_ROOT/var/lab/}" ;;
  "sudo -n -u lab cat /var/lab/secrets/docs-hook-secret") exec cat "$f" ;;
  "sudo -n stat -f '%HT %Su %Lp %z' /var/lab/secrets/docs-hook-secret")
    if [[ -L $f ]]; then kind="Symbolic Link"; elif [[ -f $f ]]; then kind="Regular File"
    else echo "stat: /var/lab/secrets/docs-hook-secret: stat: No such file or directory" >&2; exit 1; fi
    if [[ $(uname) == Darwin ]]; then perm=$(/usr/bin/stat -f %Lp "$f"); else perm=$(stat -c %a "$f"); fi
    echo "$kind ${MINI_OWNER:-lab} $perm $(wc -c < "$f" | tr -d ' ')" ;;
  *) echo "ssh stand-in: not asked of the mini: $cmd" >&2; exit 64 ;;
esac
`

// ownerGH plays GitHub's webhooks of the repository: one webhook at most,
// id 7, which keeps its secret and shows it back as GitHub does, masked. A
// delivery answers what the file answer says (200 when there is none).
const ownerGH = `#!/bin/bash
echo "gh $*" >> "$OWNER_LOG"
s="$GH_STATE" r=repos/omacom/omarchy-maclab
deliver() {
  printf '[{"id":%s,"guid":"g","status_code":%s,"event":"ping","delivered_at":"2026-12-20T00:00:00Z"}]\n' \
    "$RANDOM" "$(cat "$s/answer" 2>/dev/null || echo 200)" > "$s/deliveries.json"
}
keep() {
  cat > "$s/sent.json"
  jq -c '[{id: 7, active, events, config: (.config + {secret: "********"})}]' "$s/sent.json" > "$s/hooks.json"
}
case "$*" in
  "api $r/hooks?per_page=100") cat "$s/hooks.json" 2>/dev/null || echo '[]' ;;
  "api $r/hooks/7/deliveries?per_page=1") cat "$s/deliveries.json" 2>/dev/null || echo '[]' ;;
  "api -X POST $r/hooks --input -") keep; deliver; jq -c '.[0]' "$s/hooks.json" ;;
  "api -X PATCH $r/hooks/7 --input -") keep; jq -c '.[0]' "$s/hooks.json" ;;
  "api -X POST $r/hooks/7/pings") deliver ;;
  *) echo "gh stand-in: not asked of GitHub: $*" >&2; exit 64 ;;
esac
`

const ownerDig = `#!/bin/bash
echo "dig $*" >> "$OWNER_LOG"
cat "$OWNER_STATE/dig.txt" 2>/dev/null
exit 0
`

const ownerOpen = `#!/bin/bash
echo "open $*" >> "$OWNER_LOG"
`

type owner struct {
	t     *testing.T
	f     *fake
	tree  string // the repository's copy: scripts/cutover/web-owner and scripts/cloud
	mini  string
	gh    string
	state string // the folder of the stand-ins' own state
	log   string
	token string // the stand-in's token file
	rec   string // web-owner's record of the steps done
	env   []string
	said  []string // all any run printed, to look for a secret in
}

func newOwner(t *testing.T, f *fake) *owner {
	t.Helper()
	need(t, "bash", "curl", "jq", "openssl")
	o := &owner{t: t, f: f, tree: t.TempDir(), mini: t.TempDir(), gh: t.TempDir(), state: t.TempDir()}
	o.log = filepath.Join(o.state, "calls")
	o.token = f.tokenFile()
	o.rec = filepath.Join(o.state, "web-owner")
	src := repo(t)
	copyFile(t, filepath.Join(src, "scripts", "cutover", "web-owner"), filepath.Join(o.tree, "scripts", "cutover", "web-owner"))
	for _, name := range append([]string{"lib.sh", "edge.json"}, runnable...) {
		copyFile(t, filepath.Join(src, "scripts", "cloud", name), filepath.Join(o.tree, "scripts", "cloud", name))
	}
	if err := os.MkdirAll(filepath.Join(o.mini, "var", "lab", "secrets"), 0o700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(o.state, "bin")
	os.MkdirAll(bin, 0o755)
	for name, text := range map[string]string{"ssh": ownerSSH, "gh": ownerGH, "dig": ownerDig, "open": ownerOpen, "xdg-open": ownerOpen} {
		if err := os.WriteFile(filepath.Join(bin, name), []byte(text), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	os.WriteFile(o.log, nil, 0o644)
	o.env = append(os.Environ(), "PATH="+bin+":"+os.Getenv("PATH"), "HOME="+t.TempDir(),
		"LAB_CLOUD_API="+f.url(), "OWNER_LOG="+o.log, "OWNER_STATE="+o.state, "MINI_ROOT="+o.mini, "GH_STATE="+o.gh)
	// The tunnel that is there: connected, the Lab address pointing at it.
	f.tunnels = []map[string]any{{"id": tunnelID, "name": tunnelName, "config_src": "local", "status": "healthy"}}
	f.records = []map[string]any{{"id": "rec0", "type": "CNAME", "name": labHost, "content": tunnelID + ".cfargotunnel.com", "proxied": true}}
	return o
}

func copyFile(t *testing.T, from, to string) {
	t.Helper()
	b, err := os.ReadFile(from)
	if err != nil {
		t.Fatal(err)
	}
	info, _ := os.Stat(from)
	os.MkdirAll(filepath.Dir(to), 0o755)
	if err := os.WriteFile(to, b, info.Mode().Perm()); err != nil {
		t.Fatal(err)
	}
}

// teachDocs makes the copy's tunnel.sh one that knows the Docs address, as
// #149 will: here it simply checks and makes the Docs address's record in
// place of the Lab address's.
func (o *owner) teachDocs() {
	file := filepath.Join(o.tree, "scripts", "cloud", "tunnel.sh")
	b, _ := os.ReadFile(file)
	text := strings.Replace(string(b), "parse_mode \"$@\"\n", "parse_mode \"$@\"\nLAB_HOST=\""+docsHost+"\"\n", 1)
	if text == string(b) {
		o.t.Fatal("tunnel.sh has no parse_mode line to follow")
	}
	os.WriteFile(file, []byte(text), 0o755)
}

func (o *owner) script() string { return filepath.Join(o.tree, "scripts", "cutover", "web-owner") }

// run is web-owner with no terminal, its answers given at once.
func (o *owner) run(answers string, args ...string) (string, int) {
	o.t.Helper()
	cmd := exec.Command(o.script(), args...)
	cmd.Env = o.env
	cmd.Stdin = strings.NewReader(answers)
	b, err := cmd.CombinedOutput()
	o.said = append(o.said, string(b))
	if ee, ok := err.(*exec.ExitError); ok {
		return string(b), ee.ExitCode()
	} else if err != nil {
		o.t.Fatal(err)
	}
	return string(b), 0
}

// types is the owner typing one of web-owner's own lines in another terminal.
func (o *owner) types(args ...string) string {
	o.t.Helper()
	out, code := o.run("", args...)
	if code != 0 {
		o.t.Fatalf("web-owner %s: exit %d\n%s", strings.Join(args, " "), code, out)
	}
	return out
}

// cloud is the owner typing a cloud script's line, with the token file.
func (o *owner) cloud(name string, args ...string) string {
	o.t.Helper()
	cmd := exec.Command(filepath.Join(o.tree, "scripts", "cloud", name), append(args, "--token-file", o.token)...)
	cmd.Env = o.env
	b, err := cmd.CombinedOutput()
	if err != nil {
		o.t.Fatalf("%s: %v\n%s", name, err, b)
	}
	return string(b)
}

func (o *owner) secret() string {
	b, _ := os.ReadFile(filepath.Join(o.mini, "var", "lab", "secrets", "docs-hook-secret"))
	return strings.TrimSpace(string(b))
}

func (o *owner) calls() string { b, _ := os.ReadFile(o.log); return string(b) }

func (o *owner) recorded() string { b, _ := os.ReadFile(o.rec); return string(b) }

// sentSecret is the secret gh was last given for the webhook.
func (o *owner) sentSecret() string {
	var sent struct {
		Config struct{ Secret, URL, ContentType string } `json:"config"`
	}
	b, err := os.ReadFile(filepath.Join(o.gh, "sent.json"))
	if err != nil {
		return ""
	}
	if err := json.Unmarshal(b, &sent); err != nil {
		o.t.Fatalf("gh was given %s", b)
	}
	return sent.Config.Secret
}

// neverShown: no run printed the secret or the token, and neither is in
// a command line any stand-in was given.
func (o *owner) neverShown() {
	o.t.Helper()
	secret, token := o.secret(), o.f.token
	for _, out := range append(o.said, o.calls()) {
		if secret != "" && strings.Contains(out, secret) {
			o.t.Errorf("the secret was shown:\n%s", out)
		}
		if strings.Contains(out, token) {
			o.t.Errorf("the token was shown:\n%s", out)
		}
	}
}

// session is a guided run the test answers as it goes.
type session struct {
	o    *owner
	in   io.WriteCloser
	mu   sync.Mutex
	out  bytes.Buffer
	seen int
	done chan struct{}
	code int
}

func (s *session) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.out.Write(p)
}

func (s *session) text() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.out.String()
}

func (o *owner) start(args ...string) *session {
	o.t.Helper()
	cmd := exec.Command(o.script(), args...)
	cmd.Env = o.env
	s := &session{o: o, done: make(chan struct{})}
	cmd.Stdout, cmd.Stderr = s, s
	var err error
	if s.in, err = cmd.StdinPipe(); err != nil {
		o.t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		o.t.Fatal(err)
	}
	go func() {
		err := cmd.Wait()
		if ee, ok := err.(*exec.ExitError); ok {
			s.code = ee.ExitCode()
		}
		close(s.done)
	}()
	o.t.Cleanup(func() {
		cmd.Process.Kill()
		<-s.done
	})
	return s
}

// expect waits until the run has said text, after what was expected before.
func (s *session) expect(text string) {
	s.o.t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for {
		all := s.text()
		if i := strings.Index(all[s.seen:], text); i >= 0 {
			s.seen += i + len(text)
			return
		}
		select {
		case <-s.done:
			if all = s.text(); strings.Contains(all[s.seen:], text) {
				continue
			}
			s.o.t.Fatalf("the run ended (exit %d) without saying %q:\n%s", s.code, text, all[s.seen:])
		default:
		}
		if time.Now().After(deadline) {
			s.o.t.Fatalf("waited for %q; it said:\n%s", text, all[s.seen:])
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func (s *session) answer(line string) { io.WriteString(s.in, line+"\n") }

func (s *session) end() (string, int) {
	s.o.t.Helper()
	s.in.Close()
	select {
	case <-s.done:
	case <-time.After(30 * time.Second):
		s.o.t.Fatalf("the run did not end:\n%s", s.text())
	}
	s.o.said = append(s.o.said, s.text())
	return s.text(), s.code
}

func TestWebOwnerDryRunSaysEachStepAndTouchesNothing(t *testing.T) {
	o := newOwner(t, newFake(t))
	out, code := o.run("")
	if code != 0 {
		t.Fatalf("exit %d\n%s", code, out)
	}
	for _, want := range []string{"1/4", "4/4", nextCallback, "https://lab.omarchy-mac.org/auth/github/callback", docsHookURL,
		"you: scripts/cutover/web-owner secret", "you: scripts/cutover/web-owner hook", "scripts/cloud/tunnel.sh --apply", "/var/lab/secrets/docs-hook-secret"} {
		if !strings.Contains(out, want) {
			t.Errorf("the dry run does not say %q:\n%s", want, out)
		}
	}
	if c := o.calls(); c != "" {
		t.Errorf("a dry run asked something:\n%s", c)
	}
	if sent := o.f.sent(); len(sent) != 0 {
		t.Errorf("a dry run called Cloudflare:\n%s", describe(sent))
	}
	if _, err := os.Stat(o.rec); err == nil {
		t.Error("a dry run wrote a record")
	}
	// The lines it gives can be typed as they are, in the repository's folder.
	cmd := exec.Command(o.script(), "--token-file", "token")
	cmd.Env, cmd.Dir = o.env, o.state
	where, _ := filepath.EvalSymlinks(o.state)
	if b, _ := cmd.CombinedOutput(); !strings.Contains(string(b), "--token-file "+filepath.Join(where, "token")) {
		t.Errorf("a token file named from elsewhere is not named whole:\n%s", b)
	}
	if out, _ := o.run("", "--token-file", "/a folder/token", "--mini", "me@mini"); !strings.Contains(out, `tunnel.sh --apply --token-file /a\ folder/token`) ||
		!strings.Contains(out, "scripts/cutover/web-owner secret --mini me@mini") {
		t.Errorf("the lines are not typeable:\n%s", out)
	}
}

func TestWebOwnerRefusesWhatItWasNotMeantToDo(t *testing.T) {
	o := newOwner(t, newFake(t))
	for _, c := range []struct {
		args []string
		code int
	}{
		{[]string{"--run", "--where"}, 2},
		{[]string{"--dry-run", "--where"}, 2},
		{[]string{"--where", "--dry-run"}, 2},
		{[]string{"--nameservers"}, 2},
		{[]string{"secret", "--run"}, 1},
		{[]string{"--dry-run", "secret"}, 1},
		{[]string{"hook", "--dry-run"}, 1},
		{[]string{"--mini", "a host; rm -rf /"}, 1},
	} {
		if out, code := o.run("", c.args...); code != c.code {
			t.Errorf("web-owner %s: exit %d, want %d\n%s", strings.Join(c.args, " "), code, c.code, out)
		}
	}
	if c := o.calls(); c != "" {
		t.Errorf("a refused run asked something:\n%s", c)
	}
}

// The whole way, as it will go: first with #149 and a Lab release with the
// docs hook still to come, so two steps wait; then once both have landed,
// from where it stopped; then once more with nothing left.
func TestWebOwnerWalksTheOwnersPartAndResumes(t *testing.T) {
	f := newFake(t)
	o := newOwner(t, f)
	args := []string{"--run", "--token-file", o.token, "--state", o.rec}

	s := o.start(args...)
	s.expect("Ready to start?")
	s.answer("")
	s.expect("Add a second one: " + nextCallback)
	s.expect("Is the second callback URL saved? [y/N]")
	s.answer("y")
	s.expect("Press Enter for the next step.")
	s.answer("")
	s.expect("waits: scripts/cloud/tunnel.sh does not make " + docsHost + "'s record yet")
	s.expect("Press Enter for the next step.")
	s.answer("")
	s.expect("web-owner secret")
	s.expect("Press Enter once it has run.")
	if out := o.types("secret"); !strings.Contains(out, "made the docs hook's secret") {
		t.Errorf("web-owner secret:\n%s", out)
	}
	s.answer("")
	s.expect("ok /var/lab/secrets/docs-hook-secret on lab-mini: a plain file, lab's, mode 600, 65 bytes")
	s.expect("Press Enter for the next step.")
	s.answer("")
	s.expect("web-owner hook")
	s.expect("Press Enter once it has run.")
	os.WriteFile(filepath.Join(o.gh, "answer"), []byte("404"), 0o644) // labd has no docs hook yet
	if out := o.types("hook"); !strings.Contains(out, "webhook 7 points at "+docsHookURL) {
		t.Errorf("web-owner hook:\n%s", out)
	}
	s.answer("")
	out, code := s.end()
	if code != 4 || !strings.Contains(out, "issues/192") || !strings.Contains(out, "issues/149. Run this again once it has merged") {
		t.Fatalf("exit %d, want 4 naming both waits\n%s", code, out)
	}

	secret := o.secret()
	if !regexp.MustCompile(`^[0-9a-f]{64}$`).MatchString(secret) {
		t.Fatalf("the mini's secret is %d characters, want 64 hex digits", len(secret))
	}
	info, _ := os.Stat(filepath.Join(o.mini, "var", "lab", "secrets", "docs-hook-secret"))
	if info.Mode().Perm() != 0o600 {
		t.Errorf("the secret is mode %v, want 600", info.Mode().Perm())
	}
	if o.sentSecret() != secret {
		t.Error("GitHub's webhook was not given the mini's secret")
	}
	if rec := o.recorded(); !strings.Contains(rec, "callback ") || !strings.Contains(rec, "secret ") || strings.Contains(rec, "dns ") || strings.Contains(rec, "hook ") {
		t.Errorf("the record is:\n%s", rec)
	}
	if !strings.Contains(o.calls(), "open https://github.com/settings/developers") {
		t.Errorf("the OAuth apps' page was not opened:\n%s", o.calls())
	}
	if w := writes(f.sent()); len(w) != 0 {
		t.Errorf("Cloudflare was written to though nobody applied:\n%s", describe(w))
	}

	// #149 has landed and a Lab release with the docs hook is deployed.
	o.teachDocs()
	os.WriteFile(filepath.Join(o.gh, "answer"), []byte("200"), 0o644)
	s = o.start(args...)
	s.expect("Ready to start?")
	s.answer("")
	s.expect("done ")
	s.expect("Press Enter for the next step.")
	s.answer("")
	s.expect("scripts/cloud/tunnel.sh --apply --token-file " + o.token)
	s.expect("Press Enter once it has run.")
	s.answer("") // Enter before applying: the record is not there
	s.expect("drifted  the record of " + docsHost)
	s.expect("Check again? [y/N]")
	o.cloud("tunnel.sh", "--apply")
	f.sent()
	s.answer("y")
	s.expect("ok       the record of " + docsHost)
	s.expect("the public DNS does not answer for " + docsHost + " yet")
	s.expect("Check again? [y/N]")
	os.WriteFile(filepath.Join(o.state, "dig.txt"), []byte("104.21.0.1\n"), 0o644)
	s.answer("y")
	s.expect(docsHost + " answers in public DNS")
	s.expect("Press Enter for the next step.")
	s.answer("")
	s.expect("done ") // the secret
	s.expect("Press Enter for the next step.")
	s.answer("")
	s.expect("web-owner hook") // its last delivery was the 404
	s.expect("Press Enter once it has run.")
	o.types("hook")
	s.answer("")
	s.expect("ok webhook 7: its last delivery (ping) answered 200")
	if out, code = s.end(); code != 0 || !strings.Contains(out, "Setup complete") {
		t.Fatalf("exit %d\n%s", code, out)
	}
	if w := writes(f.sent()); len(w) != 0 {
		t.Errorf("the guided run wrote to Cloudflare:\n%s", describe(w))
	}
	if !strings.Contains(o.calls(), "gh api -X PATCH repos/omacom/omarchy-maclab/hooks/7 --input -") || !strings.Contains(o.calls(), "hooks/7/pings") {
		t.Errorf("the second hook line did not update and ping the one webhook:\n%s", o.calls())
	}
	if o.sentSecret() != secret {
		t.Error("the webhook's secret is not the mini's")
	}
	for _, step := range []string{"callback ", "dns ", "secret ", "hook "} {
		if !strings.Contains(o.recorded(), step) {
			t.Errorf("the record has no %s:\n%s", step, o.recorded())
		}
	}

	// Once more: all done, nothing is asked of anything.
	os.WriteFile(o.log, nil, 0o644)
	if out, code = o.run("\n\n\n\n\n", args...); code != 0 || strings.Count(out, "done 20") != 4 {
		t.Errorf("exit %d\n%s", code, out)
	}
	if c := o.calls(); c != "" {
		t.Errorf("a run with all done asked:\n%s", c)
	}
	if sent := f.sent(); len(sent) != 0 {
		t.Errorf("a run with all done called Cloudflare:\n%s", describe(sent))
	}
	if out, _ := o.run("", "--where", "--state", o.rec); strings.Count(out, ": done 20") != 4 {
		t.Errorf("--where:\n%s", out)
	}

	// --again goes through every step once more, the record aside.
	if out, code = o.run("\ny\n\n\n\n\n", append(args, "--again")...); code != 0 || !strings.Contains(out, "Setup complete") || strings.Contains(out, "done 20") {
		t.Errorf("--again: exit %d\n%s", code, out)
	}
	if w := writes(f.sent()); len(w) != 0 {
		t.Errorf("--again wrote to Cloudflare:\n%s", describe(w))
	}
	o.neverShown()
}

func TestWebOwnerSaysWhenTheWebhooksSecretIsNotTheMinis(t *testing.T) {
	o := newOwner(t, newFake(t))
	o.types("secret")
	os.WriteFile(o.rec, []byte("callback 2026-12-20T00:00Z\ndns 2026-12-20T00:00Z\nsecret 2026-12-20T00:00Z\n"), 0o600)
	os.WriteFile(filepath.Join(o.gh, "hooks.json"), []byte(`[{"id":7,"active":true,"events":["push"],"config":{"url":"`+docsHookURL+`","content_type":"json","secret":"********"}}]`), 0o644)
	os.WriteFile(filepath.Join(o.gh, "deliveries.json"), []byte(`[{"id":1,"status_code":403,"event":"push"}]`), 0o644)
	out, code := o.run("\n\n\n\n\nn\n", "--run", "--state", o.rec)
	if code != 1 || !strings.Contains(out, "answered 403") || !strings.Contains(out, "web-owner hook again") {
		t.Errorf("exit %d\n%s", code, out)
	}
	if strings.Contains(o.recorded(), "hook ") {
		t.Error("a webhook whose deliveries are refused was written down as done")
	}
	o.neverShown()
}

func TestWebOwnersSecretLineKeepsOneThereAndNeverWritesThroughALink(t *testing.T) {
	o := newOwner(t, newFake(t))
	file := filepath.Join(o.mini, "var", "lab", "secrets", "docs-hook-secret")
	kept := strings.Repeat("ab", 32)
	os.WriteFile(file, []byte(kept+"\n"), 0o644)
	if out := o.types("secret"); !strings.Contains(out, "was there already and is kept") {
		t.Errorf("web-owner secret:\n%s", out)
	}
	info, _ := os.Stat(file)
	if o.secret() != kept || info.Mode().Perm() != 0o600 {
		t.Errorf("the secret there was not kept as lab's alone: mode %v", info.Mode().Perm())
	}

	elsewhere := filepath.Join(t.TempDir(), "elsewhere")
	os.Remove(file)
	os.Symlink(elsewhere, file)
	if out, code := o.run("", "secret"); code == 0 || !strings.Contains(out, "is a link") {
		t.Errorf("exit %d\n%s", code, out)
	}
	if _, err := os.Stat(elsewhere); err == nil {
		t.Error("a secret was written through the link")
	}

	// A file labd would read whole, with more than the secret in it: GitHub
	// is not given its first line alone.
	os.Remove(file)
	os.WriteFile(file, []byte(kept+"\nmore\n"), 0o600)
	if out, code := o.run("", "hook"); code != 1 || !strings.Contains(out, "is not one this script made") {
		t.Errorf("exit %d\n%s", code, out)
	}
	if o.sentSecret() != "" {
		t.Error("GitHub was given part of the file")
	}

	// A file that is not labd's: the check says so.
	os.Remove(file)
	o.types("secret")
	o.env = append(o.env, "MINI_OWNER=root")
	if out, code := o.run("", "hook"); code != 1 || !strings.Contains(out, "is root's, and labd runs as lab") {
		t.Errorf("exit %d\n%s", code, out)
	}
	if strings.Contains(o.calls(), "gh api -X") {
		t.Error("the webhook was written though the mini's secret is not labd's")
	}
	o.neverShown()
}

func TestWebOwnerParsesAndPassesShellcheck(t *testing.T) {
	file := filepath.Join(repo(t), "scripts", "cutover", "web-owner")
	// macOS's own bash is 3.2.
	if out, err := exec.Command("/bin/bash", "-n", file).CombinedOutput(); err != nil {
		t.Fatalf("it does not parse: %s", out)
	}
	need(t, "shellcheck")
	// The wizard library above the STAGES line is kept as it comes: its
	// prompt's \001..\002 wrapping reads to shellcheck as an array (SC1087),
	// and its helpers this wizard does not use as never called (SC2329).
	cmd := exec.Command("shellcheck", "--shell=bash", "--exclude=SC1087,SC2329", file)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Errorf("shellcheck: %v\n%s", err, out)
	}
}

// Traced, as with bash -x or SHELLOPTS=xtrace, it still shows no secret.
func TestWebOwnerShowsNoSecretWhenTraced(t *testing.T) {
	o := newOwner(t, newFake(t))
	o.types("secret")
	o.env = append(o.env, "SHELLOPTS=xtrace")
	if out, code := o.run("", "hook"); code != 0 || !strings.Contains(out, "webhook 7 points at") {
		t.Fatalf("exit %d\n%s", code, out)
	}
	if o.sentSecret() != o.secret() {
		t.Error("the webhook was not given the mini's secret")
	}
	o.neverShown()
}
