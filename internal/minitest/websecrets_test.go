package minitest

import (
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/webpass"
)

// What setup --web makes in the web's secrets: the key the web signs its
// Web passes with and its public half, labd's copy of that half, and the
// web's own secret. Each is made on the mini, once.

var webSecretFiles = []string{"var/lab-web/secrets/pass.key", "var/lab-web/secrets/pass.pub", "var/lab-web/secrets/auth-secret", "var/lab/secrets/web-pass.pub"}

// kept is the owner, group, mode and a digest of what each file holds, for
// every file the set-up for the web makes or copies.
func (m *mini) kept() map[string]string {
	m.t.Helper()
	held := map[string]string{}
	for _, top := range []string{"var/lab-web/secrets", "var/lab/secrets"} {
		paths, _ := filepath.Glob(m.path(top + "/*"))
		for _, p := range paths {
			info, err := os.Lstat(p)
			if err != nil {
				m.t.Fatal(err)
			}
			st := info.Sys().(*syscall.Stat_t)
			rel, _ := filepath.Rel(m.root, p)
			held[rel] = fmt.Sprintf("uid %d gid %d %v %x", st.Uid, st.Gid, info.Mode(), sha256.Sum256([]byte(read(m.t, p))))
		}
	}
	return held
}

// webKey is the web's private key as the web reads it: PKCS #8 in PEM.
func webKey(t *testing.T, m *mini) ed25519.PrivateKey {
	t.Helper()
	block, rest := pem.Decode([]byte(read(t, m.path("var/lab-web/secrets/pass.key"))))
	if block == nil || block.Type != "PRIVATE KEY" || len(strings.TrimSpace(string(rest))) != 0 {
		t.Fatalf("pass.key is not one PEM PRIVATE KEY block")
	}
	k, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	key, ok := k.(ed25519.PrivateKey)
	if !ok {
		t.Fatalf("pass.key holds a %T", k)
	}
	return key
}

// labdKeys is labd's key file as labd reads it.
func labdKeys(t *testing.T, m *mini) []ed25519.PublicKey {
	t.Helper()
	keys, err := webpass.ParsePublicKeys([]byte(read(t, m.path("var/lab/secrets/web-pass.pub"))))
	if err != nil {
		t.Fatalf("labd cannot read its key file: %v", err)
	}
	return keys
}

// asWeb runs a program as the web's account's stand-in would.
func (m *mini) asWeb(args ...string) (string, error) {
	cmd := exec.Command(m.bin+"/as-web", args...)
	cmd.Env = m.env
	out, err := cmd.CombinedOutput()
	return string(out), err
}

// The first acceptance criterion of ticket 173: the set-up, run twice, leaves
// the same users, owners, modes, keys and secrets; the web's secrets are its
// account's alone, labd's key file is the lab account's and holds the web's
// public half, labd takes a pass signed with the web's key, and the web's
// account cannot list /var/lab.
func TestTheSetUpForTheWebMakesItsKeysAndSecretOnceAndTwiceLeavesThemTheSame(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)

	out := m.ok("setup", "--web", "--release-key", k.signers)

	uid := os.Getuid()
	kept := m.kept()
	for _, f := range webSecretFiles {
		got, ok := kept[f]
		if !ok {
			t.Errorf("the set-up made no %s:\n%s", f, out)
			continue
		}
		// Owner and mode: the account's alone, read and written by it only.
		if want := fmt.Sprintf("uid %d ", uid); !strings.HasPrefix(got, want) || !strings.Contains(got, " -rw------- ") {
			t.Errorf("%s is %s, want -rw------- of its account", f, got)
		}
	}
	for _, want := range []string{"make the web's key for its Web passes", "make the web's own secret", "give labd the web's public key"} {
		if !strings.Contains(out, want) {
			t.Errorf("the set-up does not say %q:\n%s", want, out)
		}
	}
	// Each file is written by its account: the web's by the web's, labd's by
	// the lab account.
	calls := m.calls()
	for _, want := range []string{"as-web /bin/sh -c", m.path("var/lab-web/secrets/pass.key"), "as-lab /bin/sh -c"} {
		if !strings.Contains(calls, want) {
			t.Errorf("no call names %q:\n%s", want, calls)
		}
	}
	for _, line := range strings.Split(calls, "\n") {
		if strings.Contains(line, "web-pass.pub") && strings.Contains(line, "/bin/sh -c") && !strings.HasPrefix(line, "as-lab ") {
			t.Errorf("labd's key file was written by another account: %s", line)
		}
		if strings.Contains(line, "lab-web/secrets/") && strings.Contains(line, "/bin/sh -c") && !strings.HasPrefix(line, "as-web ") {
			t.Errorf("the web's secret was written by another account: %s", line)
		}
	}

	// The key pair: labd's file holds exactly the public half of the web's
	// key, as does the web's pass.pub, and a pass the key signs is taken.
	key := webKey(t, m)
	keys := labdKeys(t, m)
	if len(keys) != 1 || !keys[0].Equal(key.Public()) {
		t.Fatalf("labd's key file holds %d keys, not the web's own", len(keys))
	}
	if pub, err := webpass.ParsePublicKeys([]byte(read(t, m.path("var/lab-web/secrets/pass.pub")))); err != nil || len(pub) != 1 || !pub[0].Equal(key.Public()) {
		t.Errorf("pass.pub is not the key's public half: %v", err)
	}
	now := time.Now()
	pass := webpass.Mint(key, webpass.Pass{Own: true, ID: "acceptance-1", Method: "GET", Path: "/api/web/cuts", Made: now, Expires: now.Add(30 * time.Second)})
	if p, err := webpass.Parse(pass, keys); err != nil || !p.Own || p.Path != "/api/web/cuts" {
		t.Errorf("labd does not take a pass the web's key signed: %+v %v", p, err)
	}

	// The web's own secret: 32 random bytes.
	secret := strings.TrimSpace(read(t, m.path("var/lab-web/secrets/auth-secret")))
	if b, err := base64.StdEncoding.DecodeString(secret); err != nil || len(b) != 32 {
		t.Errorf("the web's secret is not 32 bytes in base64: %d, %v", len(b), err)
	}

	// Nothing of a secret is shown, or handed to a command.
	keyBody := strings.Split(read(t, m.path("var/lab-web/secrets/pass.key")), "\n")[1]
	for what, text := range map[string]string{"said": out, "asked of the machine": calls} {
		if strings.Contains(text, secret) || strings.Contains(text, keyBody) {
			t.Errorf("a secret was %s:\n%s", what, text)
		}
	}

	// The web's account cannot list /var/lab, which is the lab account's
	// alone (0700): the stand-in for its account judges by the modes left.
	if got := m.owned()["var/lab"]; !strings.HasSuffix(got, " drwx------") {
		t.Errorf("/var/lab is %s", got)
	}
	if said, err := m.asWeb("/bin/ls", m.path("var/lab")); err == nil || !strings.Contains(said, "Permission denied") {
		t.Errorf("the web's account listed /var/lab: %v\n%s", err, said)
	}
	if said, err := m.asWeb("/bin/cat", m.path("var/lab/secrets/web-pass.pub")); err == nil {
		t.Errorf("the web's account read labd's key file:\n%s", said)
	}

	// Run again, with the option or as a dry run: nothing changes, and every
	// account, owner, mode, key and secret is as the first run left it. No
	// second key is made.
	accounts, owned := m.accounts(), m.owned()
	for _, args := range [][]string{{"--web"}, {"--web", "--release-key", k.signers}, {"--web", "--dry-run"}} {
		if again := m.ok("setup", args...); !strings.Contains(again, "nothing to change") {
			t.Errorf("a second run (%v) changed something:\n%s", args, again)
		}
	}
	holds(t, "the accounts after a second run", m.accounts(), accounts)
	holds(t, "the folders after a second run", m.owned(), owned)
	holds(t, "the keys and secrets after a second run", m.kept(), kept)

	// The stand-in for the web's account is no wall: given a /var/lab that
	// anyone may enter, it lists it.
	if err := os.Chmod(m.path("var/lab"), 0o755); err != nil {
		t.Fatal(err)
	}
	if said, err := m.asWeb("/bin/ls", m.path("var/lab")); err != nil {
		t.Errorf("the stand-in refused a /var/lab open to anyone: %v\n%s", err, said)
	}
}

// What is lost is made again, and only it: labd's key file from the web's
// public half, with no new key; a new pair only when the key is gone. A key
// with no public half, or a secret others may read, is refused.
func TestTheSetUpForTheWebPutsBackWhatIsLostAndMakesANewKeyOnlyWhenTheKeyIsGone(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	m.ok("setup", "--web", "--release-key", k.signers)
	first := webKey(t, m)
	kept := m.kept()
	secret := read(t, m.path("var/lab-web/secrets/auth-secret"))

	os.Remove(m.path("var/lab/secrets/web-pass.pub"))
	out := m.ok("setup", "--web")
	if !strings.Contains(out, "give labd the web's public key") || !strings.Contains(out, "1 changes made") {
		t.Errorf("labd's key file was not given back alone:\n%s", out)
	}
	holds(t, "the keys and secrets once labd's file is back", m.kept(), kept)

	// labd's file holding another key is given the web's.
	other, _, _ := ed25519.GenerateKey(nil)
	der, _ := x509.MarshalPKIXPublicKey(other)
	write(t, m.path("var/lab/secrets/web-pass.pub"), string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der})), 0o600)
	m.ok("setup", "--web")
	if keys := labdKeys(t, m); len(keys) != 1 || !keys[0].Equal(first.Public()) {
		t.Error("labd's key file holding another key was not given the web's")
	}

	// A secret others may read is refused, and nothing is made anew.
	os.Chmod(m.path("var/lab-web/secrets/auth-secret"), 0o644)
	if out := m.refused("setup", "--web"); !strings.Contains(out, "auth-secret is -rw-r--r--") {
		t.Errorf("the refusal does not name the secret:\n%s", out)
	}
	os.Chmod(m.path("var/lab-web/secrets/auth-secret"), 0o600)

	// A key whose public half is gone: refused, nothing changed.
	os.Rename(m.path("var/lab-web/secrets/pass.pub"), m.path("pass.pub"))
	if out := m.refused("setup", "--web"); !strings.Contains(out, "Remove "+m.path("var/lab-web/secrets/pass.key")) {
		t.Errorf("the refusal does not say what to do:\n%s", out)
	}
	if !webKey(t, m).Equal(first) {
		t.Error("the refused run changed the key")
	}

	// The key gone: a new pair, and labd takes the new key and no other.
	os.Remove(m.path("var/lab-web/secrets/pass.key"))
	m.ok("setup", "--web")
	second := webKey(t, m)
	if second.Equal(first) {
		t.Fatal("no new key was made")
	}
	if keys := labdKeys(t, m); len(keys) != 1 || !keys[0].Equal(second.Public()) {
		t.Error("labd's key file does not hold the new key alone")
	}
	if read(t, m.path("var/lab-web/secrets/auth-secret")) != secret {
		t.Error("the web's secret changed")
	}
}

func TestTheSetUpForTheWebsDryRunMakesNoKeyOrSecret(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)

	out := m.ok("setup", "--web", "--dry-run", "--release-key", k.signers)

	for _, want := range []string{"would make the web's key for its Web passes", "would make the web's own secret", "would give labd the web's public key"} {
		if !strings.Contains(out, want) {
			t.Errorf("the dry run does not say %q:\n%s", want, out)
		}
	}
	for _, f := range webSecretFiles {
		if exists(m.path(f)) {
			t.Errorf("the dry run made %s", f)
		}
	}
}

// sign-in copies labd's GitHub values to the web, on a mini set up for it:
// typed once, for labd; copied as they are, shown nowhere, the web's
// account's alone. --web copies alone, asks nothing and leaves labd be.
func TestSignInCopiesLabdsGitHubValuesToTheWeb(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	const secret = "0123456789abcdef0123456789abcdef01234567"

	// Not set up for the web: nothing of the web is written or named.
	m.ok("setup", "--release-key", k.signers)
	out, code := m.answer("Ov23liAbCdEf\n" + secret + "\n4711\n")
	if code != 0 {
		t.Fatalf("sign-in: exit %d\n%s", code, out)
	}
	nothingOfTheWebs(t, m, out)
	if out, code := m.answer("", "--web"); code == 0 || !strings.Contains(out, "not set up for the web") {
		t.Errorf("--web on a mini not set up for the web: exit %d\n%s", code, out)
	}

	// Set up for it: --web copies, and changes nothing of labd's.
	m.ok("setup", "--web")
	labd := m.kept()
	os.Remove(m.log)
	out, code = m.answer("", "--web")
	if code != 0 {
		t.Fatalf("sign-in --web: exit %d\n%s", code, out)
	}
	for _, name := range []string{"github-client-id", "github-client-secret"} {
		web := m.path("var/lab-web/secrets/" + name)
		if read(t, web) != read(t, m.path("var/lab/secrets/"+name)) {
			t.Errorf("the web's %s is not labd's", name)
		}
		if got := mode(t, web); got != 0o600 {
			t.Errorf("the web's %s is %o, want 600", name, got)
		}
	}
	for f, v := range labd {
		if strings.HasPrefix(f, "var/lab/") && m.kept()[f] != v {
			t.Errorf("--web changed labd's %s", f)
		}
	}
	calls := m.callsOrNone()
	if strings.Contains(out, secret) || strings.Contains(calls, secret) || strings.Contains(calls, "kickstart") {
		t.Errorf("a secret was shown or handed to a command, or something restarted:\n%s\n%s", out, calls)
	}
	if !strings.Contains(calls, "as-web /bin/sh -c") || !strings.Contains(calls, "as-lab /bin/cat "+m.path("var/lab/secrets/github-client-secret")) {
		t.Errorf("the values were not read as the lab account and written as the web's:\n%s", calls)
	}

	// Again: nothing to copy.
	if out, _ := m.answer("", "--web"); !strings.Contains(out, "is labd's already") || strings.Contains(out, "copied") {
		t.Errorf("a second --web copied again:\n%s", out)
	}

	// A new secret typed for labd reaches the web in the same run, and a
	// running web is restarted to read it; labd too, as before.
	const newer = "fedcba9876543210fedcba9876543210fedcba98"
	m.runsWeb()
	write(t, filepath.Join(filepath.Dir(m.root), "state", "loaded"), "", 0o644)
	os.Remove(m.log)
	out, code = m.answer("\n" + newer + "\n\n")
	if code != 0 {
		t.Fatalf("sign-in: exit %d\n%s", code, out)
	}
	if got := strings.TrimSpace(read(t, m.path("var/lab-web/secrets/github-client-secret"))); got != newer {
		t.Error("the new secret did not reach the web")
	}
	for _, want := range []string{"launchctl kickstart -k system/" + labdLabel, "launchctl kickstart -k system/" + webLabel} {
		if !strings.Contains(m.calls(), want) {
			t.Errorf("no %q:\n%s", want, m.calls())
		}
	}
	if strings.Contains(out, newer) || strings.Contains(m.calls(), newer) {
		t.Error("the new secret was shown or handed to a command")
	}

	// A dry run says it would copy, and copies nothing.
	before := read(t, m.log)
	if out, code := m.answer("", "--web", "--dry-run"); code != 0 || !strings.Contains(out, "would copy") {
		t.Errorf("the dry run: exit %d\n%s", code, out)
	}
	if read(t, m.log) != before {
		t.Error("the dry run called something")
	}
}

// web-facts is what the record of the mini's run asks the mini: words and
// numbers only, never a secret or an address.
func TestTheWebFactsSayWhatTheSetUpForTheWebLeftAndNoSecret(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	m.ok("setup", "--release-key", k.signers)
	m.carriesTheWeb("v0.2.0")
	if out := m.ok("web-facts"); out != "set_up=no\n" {
		t.Errorf("on a mini not set up for the web:\n%s", out)
	}

	m.ok("setup", "--web")
	const secret = "0123456789abcdef0123456789abcdef01234567"
	if out, code := m.answer("Ov23liAbCdEf\n" + secret + "\n4711\n"); code != 0 {
		t.Fatalf("sign-in: exit %d\n%s", code, out)
	}
	write(t, m.path("var/lab/log/labd.log"), "labd: Web passes: none is taken: no key file at /var/lab/secrets/web-pass.pub\nlabd: Web passes: 1 key(s) of the web's in /var/lab/secrets/web-pass.pub\n", 0o600)
	m.runsWeb()
	m.web()

	out := m.ok("web-facts")
	want := "set_up=yes\nlab_listed_by_web=no\nweb_secrets=ok\nlabd_key=web\nlabd_keys_read=1\ngithub_copy=same\njob_web=runs\nanswers_web=yes\njob_web_next=not_carried\n"
	if out != want {
		t.Errorf("web-facts says:\n%s\nwant:\n%s", out, want)
	}
	if strings.Contains(out, secret) || strings.Contains(out, "/") {
		t.Errorf("web-facts shows a secret or a path:\n%s", out)
	}

	m.stopWeb()
	os.Chmod(m.path("var/lab-web/secrets/auth-secret"), 0o644)
	os.Remove(m.path("var/lab/secrets/web-pass.pub"))
	write(t, m.path("var/lab-web/secrets/github-client-id"), "Ov23liOtherOne\n", 0o600)
	out = m.ok("web-facts")
	for _, line := range []string{"web_secrets=open", "labd_key=missing", "github_copy=differs", "job_web=stopped"} {
		if !strings.Contains(out, line+"\n") {
			t.Errorf("web-facts does not say %s:\n%s", line, out)
		}
	}
}

func publicPEM(t *testing.T, pub ed25519.PublicKey) string {
	t.Helper()
	der, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der}))
}

// labd's key file may hold two keys, for a change of key: one that holds
// the web's, in either place, is kept as it is. One that holds anything
// else is not written over: the set-up fails, saying why, as it does for a
// public half that is not the key's or one labd would not read.
func TestTheSetUpForTheWebKeepsASecondKeyAndReadsKeysAsLabdDoes(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	m.ok("setup", "--web", "--release-key", k.signers)
	web := webKey(t, m).Public().(ed25519.PublicKey)
	next, _, _ := ed25519.GenerateKey(nil)
	labdFile := m.path("var/lab/secrets/web-pass.pub")

	for _, keys := range [][]ed25519.PublicKey{{web, next}, {next, web}, {web}} {
		text := publicPEM(t, keys[0])
		if len(keys) == 2 {
			text += publicPEM(t, keys[1])
		}
		text = strings.ReplaceAll(text, "\n", "\r\n")
		if len(keys) == 2 {
			text = strings.ReplaceAll(text, "\r\n", "\n")
		}
		write(t, labdFile, text, 0o600)
		if out := m.ok("setup", "--web"); !strings.Contains(out, "nothing to change") {
			t.Errorf("a key file holding the web's key and another was changed:\n%s", out)
		}
		if read(t, labdFile) != text {
			t.Error("the second key was dropped")
		}
	}

	other, _, _ := ed25519.GenerateKey(nil)
	both := publicPEM(t, next) + publicPEM(t, other)
	write(t, labdFile, both, 0o600)
	if _, code := m.run("setup", "--web"); code == 0 || read(t, labdFile) != both {
		t.Error("setup replaced two keys in use")
	}

	// A file that holds anything else is never written over: labd may take
	// a key in it (Go's PEM reads a key split over lines, and a BEGIN line
	// with spaces after it).
	one := strings.Split(publicPEM(t, web), "\n")
	for name, text := range map[string]string{
		"three keys":            publicPEM(t, web) + publicPEM(t, next) + publicPEM(t, next),
		"after a key":           publicPEM(t, web) + "junk\n",
		"another block type":    strings.ReplaceAll(publicPEM(t, web), "PUBLIC KEY", "RSA PUBLIC KEY"),
		"a key cut in two":      strings.Replace(publicPEM(t, web), "\n", "\n\n", 2),
		"a key wrapped by hand": one[0] + "\n" + one[1][:30] + "\n" + one[1][30:] + "\n" + one[2] + "\n" + publicPEM(t, next),
		"spaces after BEGIN":    one[0] + "  \n" + one[1][:30] + "\n" + one[1][30:] + "\n" + one[2] + "\n" + publicPEM(t, next),
	} {
		write(t, labdFile, text, 0o600)
		if out := m.refused("setup", "--web"); !strings.Contains(out, "Nothing was written over") {
			t.Errorf("%s: not refused with its reason:\n%s", name, out)
		}
		if read(t, labdFile) != text {
			t.Errorf("%s: labd's file was written over", name)
		}
	}

	// One labd takes as it is, read-only, keeps both keys, given back to
	// lab alone as the set-up writes it.
	write(t, labdFile, publicPEM(t, next)+publicPEM(t, web), 0o400)
	m.ok("setup", "--web")
	if keys := labdKeys(t, m); len(keys) != 2 || !keys[0].Equal(next) || !keys[1].Equal(web) {
		t.Error("a read-only file with two keys lost one")
	}
	if info, err := os.Stat(labdFile); err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("labd's file is %v, %v", info, err)
	}
	write(t, labdFile, publicPEM(t, web), 0o600)

	pub := m.path("var/lab-web/secrets/pass.pub")
	good := read(t, pub)
	write(t, pub, "-----BEGIN PUBLIC KEY-----\nnot a key\n-----END PUBLIC KEY-----\n", 0o600)
	if out := m.refused("setup", "--web"); !strings.Contains(out, "holds no Ed25519 public key in the form labd reads") {
		t.Errorf("a public half labd would not read was not refused with its reason:\n%s", out)
	}
	// A public half of another key: the web's passes would not be labd's.
	write(t, pub, publicPEM(t, next), 0o600)
	if out := m.refused("setup", "--web"); !strings.Contains(out, "are not one pair") {
		t.Errorf("a public half of another key was not refused:\n%s", out)
	}
	if keys := labdKeys(t, m); len(keys) != 1 || !keys[0].Equal(web) {
		t.Error("a pair that is not one was given to labd")
	}
	write(t, pub, good, 0o600)
	key := m.path("var/lab-web/secrets/pass.key")
	goodKey := read(t, key)
	write(t, key, "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----\n", 0o600)
	if out := m.refused("setup", "--web"); !strings.Contains(out, "holds no Ed25519 key in the form the web reads") {
		t.Errorf("a key the web would not read was not refused:\n%s", out)
	}
	// A key whose inner length is not 32 bytes: the character after the
	// prefix carries it.
	bad := strings.Split(goodKey, "\n")
	bad[1] = bad[1][:21] + "Q" + bad[1][22:]
	write(t, key, strings.Join(bad, "\n"), 0o600)
	if out := m.refused("setup", "--web"); !strings.Contains(out, "holds no Ed25519 key in the form the web reads") {
		t.Errorf("a key of another inner length was not refused:\n%s", out)
	}
	write(t, key, goodKey, 0o600)
	m.ok("setup", "--web")
}

// A value of labd's with no final newline is copied as it is, so that the
// check, which compares bytes, takes the copy. A web job that does not
// restart fails sign-in, saying how to restart it.
func TestSignInCopiesTheBytesAsTheyAreAndSaysWhenTheWebDidNotRestart(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	m.ok("setup", "--web", "--release-key", k.signers)
	if out, code := m.answer("Ov23liAbCdEf\n0123456789abcdef0123456789abcdef01234567\n4711\n"); code != 0 {
		t.Fatalf("sign-in: exit %d\n%s", code, out)
	}
	write(t, m.path("var/lab/secrets/github-client-secret"), "fedcba9876543210fedcba9876543210fedcba98", 0o600)
	write(t, m.path("var/lab/secrets/github-client-id"), "Ov23liAbCdEf\n\n", 0o600)
	m.runsWeb()
	write(t, filepath.Join(filepath.Dir(m.root), "state", "kickstart.fails"), "", 0o644)

	out, code := m.answer("", "--web")
	if code == 0 || !strings.Contains(out, "not restarted, so running with the copy each read before: "+webLabel+". sudo launchctl kickstart -k system/LABEL restarts each") {
		t.Errorf("a web that did not restart: exit %d\n%s", code, out)
	}
	if read(t, m.path("var/lab-web/secrets/github-client-secret")) != read(t, m.path("var/lab/secrets/github-client-secret")) {
		t.Error("the copy is not the same bytes as labd's")
	}
	os.Remove(filepath.Join(filepath.Dir(m.root), "state", "kickstart.fails"))
	os.Remove(m.log)
	m.ok("sign-in", "--web")
	if !strings.Contains(m.calls(), "launchctl kickstart -k system/"+webLabel) {
		t.Error("retry skipped the failed restart")
	}
	os.Remove(m.log)
	m.ok("sign-in", "--web")
	if strings.Contains(m.calls(), "kickstart") {
		t.Error("a completed restart was repeated")
	}
	if out := m.ok("web-facts"); !strings.Contains(out, "github_copy=same\n") {
		t.Errorf("web-facts does not take the copy:\n%s", out)
	}
}

// The check fails what the web could not use, and says so when the web's
// account could not be asked whether it may list /var/lab; web-facts says
// unasked then, and a job loaded with no process is stopped.
func TestTheCheckAndTheWebFactsTellAnUnusableSecretAndAnUnaskedAccount(t *testing.T) {
	t.Parallel()
	w := wholeMini(t)
	w.carriesTheWeb("v0.2.0-rc.1")
	w.ok("setup", w.flags...)
	w.running()
	w.ok("setup", "--web")
	w.runsWeb()
	w.web()

	pub := w.path("var/lab-web/secrets/pass.pub")
	good := read(t, pub)
	other, _, _ := ed25519.GenerateKey(nil)
	write(t, pub, publicPEM(t, other), 0o600)
	write(t, w.path("var/lab/secrets/web-pass.pub"), publicPEM(t, other), 0o600)
	if out, code := w.run("check"); code == 0 || !strings.Contains(out, "not one pair") {
		t.Error("check missed a mismatched pair")
	}
	if !strings.Contains(w.ok("web-facts"), "web_secrets=wrong") {
		t.Error("web-facts missed a mismatched pair")
	}
	write(t, pub, good, 0o600)
	write(t, w.path("var/lab-web/secrets/auth-secret"), "", 0o600)
	write(t, w.path("var/lab/secrets/web-pass.pub"), read(t, w.path("var/lab-web/secrets/pass.pub"))+"junk\n", 0o600)
	out := w.refused("check")
	for _, want := range []string{
		"FAIL  /var/lab-web/secrets/auth-secret is empty",
		"FAIL  /var/lab/secrets/web-pass.pub does not hold the web's public key in the form labd reads",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the check does not say: %s\n%s", want, out)
		}
	}

	w.env = append(w.env, "LAB_AS_WEB=/usr/bin/false")
	out = w.refused("check")
	if !strings.Contains(out, "account could not be asked to list /var/lab") || strings.Contains(out, "asked to list /var/lab, may not") {
		t.Errorf("the check takes an account it could not ask for one refused:\n%s", out)
	}
	os.Remove(filepath.Join(filepath.Dir(w.root), "state", "pid."+webLabel))
	out = w.ok("web-facts")
	for _, want := range []string{"lab_listed_by_web=unasked\n", "job_web=stopped\n"} {
		if !strings.Contains(out, want) {
			t.Errorf("web-facts does not say %s:\n%s", want, out)
		}
	}
}

// The set-up for the web never silences the Dead-man switch, whatever the
// order. Run after the Deploy of a build that carries the web, it starts
// nothing: the switch goes on pinging, a Deploy of the running build says
// what it said before, and the check notes the job a newer Deploy starts.
// That Deploy starts the web, and from then on the switch watches it.
func TestTheSetUpForTheWebLeavesTheDeadManSwitchAndTheRunningDeployAsTheyWere(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	m.pinned(k)
	m.labd()
	r := newRelease(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	o := m.withOutside()
	m.ok("dead-man")

	m.ok("setup", "--web", "--release-key", k.signers)

	if out := m.ok("dead-man"); len(o.pinged()) != 2 {
		t.Fatalf("after the set-up the switch pinged %v:\n%s", o.pinged(), out)
	}
	out := m.ok("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	if !strings.Contains(out, "v0.2.0 is already the running build, and labd answers\n") {
		t.Errorf("the Deploy of the running build after the set-up says:\n%s", out)
	}
	m.runsTheWeb()
	if out := m.ok("dead-man"); len(o.pinged()) != 3 {
		t.Fatalf("after the set-up and a Deploy of the running build the switch pinged %v:\n%s", o.pinged(), out)
	}

	// The Deploy of a newer build starts the web, and the switch watches it.
	m.web()
	webRelease(t, k, r.dir, "v0.3.0", carry{web: true})
	m.ok("deploy", "--from", r.from("v0.3.0"), "v0.3.0")
	m.runsTheWeb(webLabel)
	m.ok("dead-man")
	os.Remove(m.path("var/lab-web/web/web.sock"))
	if out := m.refused("dead-man"); len(o.pinged()) != 4 || !strings.Contains(out, "the web's web did not answer") {
		t.Errorf("a stopped web once started: pinged %v\n%s", o.pinged(), out)
	}
	// Its LaunchDaemon file removed by hand while it is down does not take
	// it out of the watch: the switch and the check still ask after it.
	os.Remove(m.path("Library/LaunchDaemons/" + webLabel + ".plist"))
	if out := m.refused("dead-man"); len(o.pinged()) != 4 || !strings.Contains(out, "the web's web did not answer") {
		t.Errorf("a web started once, its file removed: pinged %v\n%s", o.pinged(), out)
	}
	if out := m.refused("check", "services"); !strings.Contains(out, "FAIL  "+webLabel) {
		t.Errorf("the check takes a web started once, its file removed:\n%s", out)
	}
}

// A Deploy that cannot write down a web job it starts does not start it,
// and fails: the Dead-man switch would not know to watch it.
func TestADeployThatCannotRecordTheWebItStartsFails(t *testing.T) {
	m, _ := webMini(t)
	k := newKey(t)
	m.pinned(k)
	m.labd()
	m.ok("setup", "--web", "--release-key", k.signers)
	if err := os.MkdirAll(m.path("var/lab-web/started"), 0o755); err != nil {
		t.Fatal(err)
	}
	r := newRelease(t)
	webRelease(t, k, r.dir, "v0.2.0", carry{web: true})
	out := m.refused("deploy", "--from", r.from("v0.2.0"), "v0.2.0")
	if !strings.Contains(out, webLabel+" is not started: the Dead-man switch would not know a Deploy started it") {
		t.Errorf("a Deploy that could not record the web:\n%s", out)
	}
}
