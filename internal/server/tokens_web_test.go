package server

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// Lab tokens, Join commands and lending under a Web pass, with labd's own
// browser sign-in turned off (no GitHub app): each write takes its
// liveness from the pass's session, in the same transaction as the write.

const (
	webLenderID   = 7700601
	webLenderName = "lena"
)

// webOnlyLab is a lab whose people sign in only through the web: labd's own
// browser sign-in is turned off, as the switch to the web turns it off, so
// that no browser session is made or read, while its GitHub app still signs
// Macs in. The owner is its Admin.
func webOnlyLab(t *testing.T) (*passLab, *fakeWeb) {
	t.Helper()
	dir := shortDir(t)
	if err := os.Mkdir(filepath.Join(dir, "web"), 0o750); err != nil {
		t.Fatal(err)
	}
	pl := &passLab{key: newKey(t), keyFile: filepath.Join(dir, "web-pass.pub")}
	writeKeys(t, pl.keyFile, pl.key)
	bin := filepath.Join(t.TempDir(), "lab-agent")
	if err := os.WriteFile(bin, fakeArm64AgentELF(true), 0o755); err != nil {
		t.Fatal(err)
	}
	pl.signInLab = newSignInLab(t, func(c *Config) {
		c.browserSignInOff = true
		c.WebPassKeys = pl.keyFile
		c.AgentBinary = bin
		c.MachineIDKey = testMachineIDKey()
	})
	pl.on = listenOn(t, pl.s, ListenConfig{Addr: "127.0.0.1:0", Socket: filepath.Join(dir, "labd.sock"), WebSocket: filepath.Join(dir, "web", "labd.sock")}, 3)
	if w := pl.browser().do("GET", "/sign-in", ""); w.Code != http.StatusNotFound {
		t.Fatalf("labd's own browser sign-in, turned off: %d %s", w.Code, w.Body)
	}
	t.Cleanup(func() {
		if n := pl.count(`SELECT count(*) FROM browser_sessions`); n != 0 {
			t.Errorf("%d browser sessions of labd's own were made", n)
		}
	})
	return pl, &fakeWeb{pl: pl, accounts: map[int64]time.Time{}, sessions: map[string]fakeSession{}}
}

// signedInAtWeb signs the account in at the web and gives the session.
func (fw *fakeWeb) signedInAtWeb(id int64, handle string) string {
	fw.pl.t.Helper()
	session, a := fw.signIn(id, handle)
	if session == "" {
		fw.pl.t.Fatalf("the web's sign-in of %d: %d %s", id, a.status, a.body)
	}
	return session
}

// form posts a form under a pass of the session.
func (fw *fakeWeb) form(session, target string, fields ...string) passAnswer {
	fw.pl.t.Helper()
	v := url.Values{}
	for i := 0; i+1 < len(fields); i += 2 {
		v.Set(fields[i], fields[i+1])
	}
	return fw.pl.web("POST", target, fw.pass(session, "POST", target), v.Encode(), "Content-Type", formType)
}

// json sends a JSON body under a pass of the session.
func (fw *fakeWeb) json(session, method, target, body string) passAnswer {
	fw.pl.t.Helper()
	return fw.pl.web(method, target, fw.pass(session, method, target), body, "Content-Type", "application/json")
}

// withLabToken asks on the tunnel's socket with a Lab token, as lab does.
func (pl *passLab) withLabToken(secret, method, target string) passAnswer {
	pl.t.Helper()
	return pl.send(pl.on.tunnel, method, target, "", "", "Authorization", "Bearer "+secret)
}

var reJoinToken = regexp.MustCompile(`enr_[0-9a-f]{32}`)

// noSecrets is an answer as a failing test may print it: without the Lab
// tokens and Join commands' tokens it shows.
func noSecrets(body string) string {
	return reJoinToken.ReplaceAllString(reLabToken.ReplaceAllString(refusalIn(body), "lab_…"), "enr_…")
}

// webLending is a lab of webOnlyLab with ravi (a Maintainer) and lena (who
// has leave to lend) signed in at the web, and the owner too.
type webLending struct {
	*passLab
	fw                   *fakeWeb
	owner, ravi, lena    string // their sessions
	raviLater, lenaLater string // a second session of each
}

func newWebLending(t *testing.T) *webLending {
	t.Helper()
	pl, fw := webOnlyLab(t)
	wl := &webLending{passLab: pl, fw: fw}
	wl.owner = fw.signedInAtWeb(ownerID, "owner")
	wl.ravi = fw.signedInAtWeb(maintainerID, "ravi")
	wl.raviLater = fw.signedInAtWeb(maintainerID, "ravi")
	if err := pl.s.setMaintainer(maintainerID, true); err != nil {
		t.Fatal(err)
	}
	wl.lena = fw.signedInAtWeb(webLenderID, webLenderName)
	wl.lenaLater = fw.signedInAtWeb(webLenderID, webLenderName)
	for _, id := range []int64{maintainerID, webLenderID} {
		if err := pl.s.store.setMark(id, "leave_to_lend", true); err != nil {
			t.Fatal(err)
		}
	}
	return wl
}

// makeToken makes a Lab token on the own page under session, and gives the
// answer and the secret it shows, "" for none.
func (wl *webLending) makeToken(session, name string) (passAnswer, string) {
	wl.t.Helper()
	a := wl.fw.form(session, "/me/tokens", "name", name, "period", "90")
	found := reLabToken.FindAllString(a.body, -1)
	if len(found) > 1 {
		wl.t.Errorf("the page shows %d secrets", len(found))
	}
	if len(found) == 0 {
		return a, ""
	}
	return a, found[0]
}

// enroll stores a Join command for a Lab-owned Mac under session.
func (wl *webLending) enroll(session, name string) passAnswer {
	wl.t.Helper()
	return wl.fw.json(session, "POST", "/api/enroll-tokens", fmt.Sprintf(`{"name":%q,"model":"desktop"}`, name))
}

// lend starts `lab lend` on a Mac and approves it under session, naming
// the Mac name.
func (wl *webLending) lend(session, name string) passAnswer {
	wl.t.Helper()
	start, _ := wl.startLend([]string{"apple," + lendModelID}, true)
	return wl.fw.form(session, "/lend/confirm/approve", "code", start.Code, "name", name, "accept_terms", termsSum())
}

// unusedJoinCommands is how many Join commands no Mac used wait for name.
func (wl *webLending) unusedJoinCommands(name string) int {
	return wl.count(`SELECT count(*) FROM tokens WHERE name = ? AND activated_by = ''`, name)
}

// A Lab token is made under a Web pass as under a browser session: shown
// once and kept as a hash, working at once, up to 10, its name checked,
// and its secret in no log. It is the person's: the end of the session it
// was made in leaves it working.
func TestUnderAPassALabTokenIsMadeWithTheSameLimits(t *testing.T) {
	wl := newWebLending(t)
	logs := &lockedBuffer{b: &bytes.Buffer{}}
	wl.s.log.SetOutput(logs)
	a, secret := wl.makeToken(wl.lena, "laptop")
	if a.status != http.StatusOK || secret == "" {
		t.Fatalf("a Lab token made under a pass: %d %s", a.status, noSecrets(a.body))
	}
	if strings.Contains(a.body, "You are signed in on") {
		t.Error("the own page under a pass counts labd's own browser sessions")
	}
	if n := wl.count(`SELECT count(*) FROM lab_tokens WHERE account_id = ? AND name = 'laptop' AND hash = ?`, webLenderID, hashSecret(secret)); n != 1 {
		t.Errorf("%d tokens kept by the secret's hash", n)
	}
	if a := wl.withLabToken(secret, "GET", "/api/auth"); a.status != http.StatusOK || !strings.Contains(a.body, `"login":"`+webLenderName+`"`) {
		t.Errorf("the new token on /api/auth: %d %s", a.status, a.body)
	}
	if strings.Contains(string(wl.onDisk()), secret) || strings.Contains(logs.String(), secret) || strings.Contains(wl.s.callers.rawForTest(t), secret) {
		t.Error("the secret is kept or logged")
	}
	if a, s := wl.makeToken(wl.lena, `a "quoted" name`); a.status != http.StatusBadRequest || s != "" {
		t.Errorf("a name with a double quote: %d", a.status)
	}
	for i := 2; i <= labTokenCap; i++ {
		if a, s := wl.makeToken(wl.lena, "token "+strconv.Itoa(i)); a.status != http.StatusOK || s == "" {
			t.Fatalf("token %d: %d %s", i, a.status, noSecrets(a.body))
		}
	}
	if a, s := wl.makeToken(wl.lena, "one too many"); a.status != http.StatusConflict || s != "" || !strings.Contains(noSecrets(a.body), "most a person has") {
		t.Errorf("the 11th token: %d %s", a.status, noSecrets(a.body))
	}
	if n := wl.count(`SELECT count(*) FROM lab_tokens WHERE account_id = ?`, webLenderID); n != labTokenCap {
		t.Errorf("%d tokens kept, want %d", n, labTokenCap)
	}
	if a := wl.own("POST", "/api/web/sessions/ended", `{"session":"`+wl.lena+`"}`); a.status != http.StatusOK {
		t.Fatalf("the session's end: %d %s", a.status, a.body)
	}
	if a := wl.fw.form(wl.lenaLater, "/me/sign-out-everywhere", "sure", "yes"); a.status != http.StatusSeeOther {
		t.Fatalf("Sign out everywhere: %d %s", a.status, a.body)
	}
	if a := wl.withLabToken(secret, "GET", "/api/auth"); a.status != http.StatusOK {
		t.Errorf("the token after the sessions it was made in ended: %d %s", a.status, a.body)
	}
}

// A Join command is stored under a Web pass as under a browser session: a
// Maintainer's for a Lab-owned Mac, and nobody else's; and a person with
// leave to lend approves lending their own Mac, which stores its Join
// command, under a name no other unused one holds.
func TestUnderAPassAJoinCommandIsStoredAndLendingApprovedWithTheSameLimits(t *testing.T) {
	wl := newWebLending(t)
	a := wl.enroll(wl.ravi, "lab-mini")
	var made api.EnrollTokenResponse
	if a.status != http.StatusOK || json.Unmarshal([]byte(a.body), &made) != nil || !strings.HasPrefix(made.Token, "enr_") {
		t.Fatalf("a Join command under a Maintainer's pass: %d %s", a.status, noSecrets(a.body))
	}
	if n := wl.count(`SELECT count(*) FROM join_commands j JOIN tokens t ON t.token_hash = j.token_hash WHERE t.name = 'lab-mini' AND j.made_by = ?`, maintainerID); n != 1 {
		t.Errorf("%d Join commands kept as ravi's", n)
	}
	if a := wl.enroll(wl.lena, "her-mini"); a.status != http.StatusForbidden || wl.unusedJoinCommands("her-mini") != 0 {
		t.Errorf("a Join command for a Lab-owned Mac under a pass of someone who is no Maintainer: %d %s", a.status, noSecrets(a.body))
	}
	if a := wl.lend(wl.lena, "lena-air"); a.status != http.StatusOK || !strings.Contains(a.body, "Confirmed for lena-air") {
		t.Fatalf("lending approved under a pass: %d %s", a.status, noSecrets(a.body))
	}
	if n := wl.count(`SELECT count(*) FROM join_commands j JOIN tokens t ON t.token_hash = j.token_hash WHERE t.name = 'lena-air' AND j.volunteer_id = ?`, webLenderID); n != 1 {
		t.Errorf("%d Join commands kept for lena's own Mac", n)
	}
	if a := wl.lend(wl.raviLater, "lena-air"); a.status != http.StatusConflict || wl.unusedJoinCommands("lena-air") != 1 {
		t.Errorf("lending another Mac under a name a Join command waits under: %d", a.status)
	}
}

// webCut is one of the cuts a person's access can meet, made over labd's
// listeners as the web makes it.
type webCutCase struct {
	name  string
	cut   func(wl *webLending, account int64, session, later string) passAnswer
	ok    int    // the cut's own answer
	write int    // the answer to a write the cut lands under
	pass  string // X-Lab-Pass-Refused on it
}

var webCutCases = []webCutCase{
	{"a single sign-out", func(wl *webLending, _ int64, session, _ string) passAnswer {
		return wl.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`)
	}, http.StatusOK, http.StatusUnauthorized, "session"},
	{"Sign out everywhere", func(wl *webLending, _ int64, _, later string) passAnswer {
		return wl.fw.form(later, "/me/sign-out-everywhere", "sure", "yes")
	}, http.StatusSeeOther, http.StatusUnauthorized, "session"},
	{"End all access", func(wl *webLending, account int64, _, _ string) passAnswer {
		return wl.fw.form(wl.owner, personPath(account, "end-all-access"), "sure", "yes")
	}, http.StatusSeeOther, http.StatusUnauthorized, "session"},
	{"a Block", func(wl *webLending, account int64, _, _ string) passAnswer {
		return wl.fw.form(wl.owner, "/people/"+strconv.FormatInt(account, 10)+"/block", "reason", "spam", "sure", "yes")
	}, http.StatusSeeOther, http.StatusForbidden, "blocked"},
	{"Forgotten", func(wl *webLending, account int64, _, _ string) passAnswer {
		return wl.fw.form(wl.owner, "/people/"+strconv.FormatInt(account, 10)+"/forget", "sure", "yes")
	}, http.StatusSeeOther, http.StatusUnauthorized, "session"},
}

// A cut that lands once a write under a pass was let in and its body read,
// before the write is done, wins: nothing is made, and the web is told
// why in the form it acts on. The same holds for each of the three writes
// that once asked whether a browser session was still there.
func TestACutBetweenThePassesRequestAndItsWriteMakesNothing(t *testing.T) {
	writes := []struct {
		name    string
		account int64
		session func(*webLending) (now, later string)
		hook    *func()
		write   func(wl *webLending, session string) passAnswer
		made    func(wl *webLending) int
	}{
		{"a Lab token", webLenderID, func(wl *webLending) (string, string) { return wl.lena, wl.lenaLater }, &beforeLabTokenMade,
			func(wl *webLending, session string) passAnswer {
				a, _ := wl.makeToken(session, "kept past the cut")
				return a
			},
			func(wl *webLending) int {
				return wl.count(`SELECT count(*) FROM lab_tokens WHERE name = 'kept past the cut'`)
			}},
		{"a Join command", maintainerID, func(wl *webLending) (string, string) { return wl.ravi, wl.raviLater }, &beforeJoinCommandStored,
			func(wl *webLending, session string) passAnswer { return wl.enroll(session, "late-mini") },
			func(wl *webLending) int { return wl.count(`SELECT count(*) FROM tokens WHERE name = 'late-mini'`) }},
		{"lending approved", webLenderID, func(wl *webLending) (string, string) { return wl.lena, wl.lenaLater }, &beforeJoinCommandStored,
			func(wl *webLending, session string) passAnswer { return wl.lend(session, "late-air") },
			func(wl *webLending) int { return wl.count(`SELECT count(*) FROM tokens WHERE name = 'late-air'`) }},
	}
	for _, w := range writes {
		for _, c := range webCutCases {
			t.Run(w.name+", "+c.name, func(t *testing.T) {
				wl := newWebLending(t)
				session, later := w.session(wl)
				began := wl.fw.sessions[session].began
				cutDone := make(chan passAnswer, 1)
				var once sync.Once
				*w.hook = func() {
					once.Do(func() {
						// The cut may wait for the write (a sign-out for the
						// session's lock, a forgetting for lending's): it
						// has landed once the session no longer counts.
						go func() { cutDone <- c.cut(wl, w.account, session, later) }()
						deadline := time.Now().Add(5 * time.Second)
						for {
							p, err := wl.s.person(w.account)
							counts, _ := wl.s.store.webSessionCounts(w.account, session, began)
							if err != nil || p.Blocked || !counts || wl.s.passes.isEnding(session) {
								return
							}
							if time.Now().After(deadline) {
								t.Error("the cut did not land")
								return
							}
							time.Sleep(time.Millisecond)
						}
					})
				}
				t.Cleanup(func() { *w.hook = nil })
				a := w.write(wl, session)
				*w.hook = nil
				if n := w.made(wl); n != 0 {
					t.Errorf("%d made across the cut", n)
				}
				if reLabToken.MatchString(a.body) || strings.Contains(a.body, "enr_") {
					t.Error("the answer shows a secret made across the cut")
				}
				if a.status != c.write || a.refused != c.pass {
					t.Errorf("the write: %d %q %s", a.status, a.refused, noSecrets(a.body))
				}
				if got := within(t, cutDone, "the cut"); got.status != c.ok {
					t.Errorf("the cut: %d %s", got.status, got.body)
				}
				if n := wl.count(`SELECT count(*) FROM people_record WHERE what LIKE '%kept past the cut%' OR what LIKE '%late-mini%' OR what LIKE '%late-air%'`); n != 0 {
					t.Errorf("the People record has %d lines for what was not made", n)
				}
			})
		}
	}
}

// What each cut does to what a person made under a Web pass: a Lab token,
// a Join command for a Lab-owned Mac and an approved lending's Join command
// for their own Mac. A session's end, one or every one, leaves all three:
// they are the person's, not the session's. End all access, a Block and a
// forgetting end all three (a Blocked person's tokens are kept, unlisted,
// so that lab is told the Blocked sentence, and open nothing). Losing the Maintainer role ends the Join commands for Lab-owned
// Macs alone, and the session goes on.
func TestWhatEachCutDoesToTokensJoinCommandsAndLending(t *testing.T) {
	type after struct {
		token, labOwned, lent bool
		session               string // what the next pass of the session meets: "" it counts
	}
	roleChange := webCutCase{"the Maintainer role taken away", func(wl *webLending, account int64, _, _ string) passAnswer {
		return wl.fw.form(wl.owner, "/people/"+strconv.FormatInt(account, 10)+"/maintainer/remove", "sure", "yes")
	}, http.StatusSeeOther, 0, ""}
	want := map[string]after{
		"a single sign-out":              {token: true, labOwned: true, lent: true, session: "session"},
		"Sign out everywhere":            {token: true, labOwned: true, lent: true, session: "session"},
		"End all access":                 {session: "session"},
		"a Block":                        {session: "blocked"},
		"Forgotten":                      {session: "session"},
		"the Maintainer role taken away": {token: true, lent: true},
	}
	for _, c := range append(webCutCases[:len(webCutCases):len(webCutCases)], roleChange) {
		t.Run(c.name, func(t *testing.T) {
			wl := newWebLending(t)
			_, secret := wl.makeToken(wl.ravi, "ravi's laptop")
			if secret == "" {
				t.Fatal("no token made")
			}
			if a := wl.enroll(wl.ravi, "lab-mini"); a.status != http.StatusOK {
				t.Fatalf("the Join command: %d %s", a.status, noSecrets(a.body))
			}
			if a := wl.lend(wl.ravi, "ravi-air"); a.status != http.StatusOK {
				t.Fatalf("lending: %d %s", a.status, noSecrets(a.body))
			}
			if a := c.cut(wl, maintainerID, wl.ravi, wl.raviLater); a.status != c.ok {
				t.Fatalf("%s: %d %s", c.name, a.status, a.body)
			}
			w := want[c.name]
			if a := wl.withLabToken(secret, "GET", "/api/auth"); (a.status == http.StatusOK) != w.token {
				t.Errorf("the Lab token after it: %d %s", a.status, a.body)
			}
			if got := wl.unusedJoinCommands("lab-mini") == 1; got != w.labOwned {
				t.Errorf("the Join command for a Lab-owned Mac waits after it: %v", got)
			}
			if got := wl.unusedJoinCommands("ravi-air") == 1; got != w.lent {
				t.Errorf("the approved lending's Join command waits after it: %v", got)
			}
			if a := wl.fw.json(wl.ravi, "GET", "/api/auth", ""); a.refused != w.session || (w.session == "") != (a.status == http.StatusOK) {
				t.Errorf("the session's next pass: %d %q", a.status, a.refused)
			}
		})
	}
}

// No query outside labd's own browser sign-in (people.go) names the table
// of labd's browser sessions: nothing else leans on it, so the clean-up
// after the switch to the web empties it and nothing reads it again.
func TestOnlyLabdsOwnBrowserSignInNamesTheSessionsTable(t *testing.T) {
	root := filepath.Join("..", "..")
	err := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && (d.Name() == ".git" || d.Name() == "node_modules") {
			return filepath.SkipDir
		}
		if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") || path == filepath.Join(root, "internal", "server", "people.go") {
			return nil
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if bytes.Contains(b, []byte("browser_sessions")) {
			t.Errorf("%s names browser_sessions: only labd's own browser sign-in, in people.go, does", path)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// Losing the Maintainer role once a Join command for a Lab-owned Mac was
// asked for under a pass, before it is stored, wins too: the removal swept
// the Lab-owned Join commands made before it, and none is stored after it.
func TestTheMaintainerRoleTakenAwayBeforeAJoinCommandIsStoredWins(t *testing.T) {
	wl := newWebLending(t)
	var once sync.Once
	beforeJoinCommandStored = func() {
		once.Do(func() {
			if a := wl.fw.form(wl.owner, "/people/"+strconv.Itoa(maintainerID)+"/maintainer/remove", "sure", "yes"); a.status != http.StatusSeeOther {
				t.Errorf("the removal: %d %s", a.status, a.body)
			}
		})
	}
	t.Cleanup(func() { beforeJoinCommandStored = nil })
	a := wl.enroll(wl.ravi, "late-mini")
	beforeJoinCommandStored = nil
	if a.status != http.StatusForbidden || a.refused != "" || strings.Contains(a.body, "enr_") {
		t.Errorf("the Join command: %d %q %s", a.status, a.refused, noSecrets(a.body))
	}
	if n := wl.count(`SELECT count(*) FROM tokens WHERE name = 'late-mini'`); n != 0 {
		t.Errorf("%d Join commands stored for a Lab-owned Mac after the role went", n)
	}
	if a := wl.fw.json(wl.ravi, "GET", "/api/auth", ""); a.status != http.StatusOK {
		t.Errorf("the session after the role went: %d %q", a.status, a.refused)
	}
}

// What each cut does to a waiting Request to lend, sent under a Web pass:
// a session's end, one or every one, and End all access leave it waiting;
// a Block withdraws it; a forgetting erases it. Becoming M team, which
// gives leave to lend, leaves it waiting for a Maintainer's answer.
func TestWhatEachCutDoesToAWaitingRequestToLend(t *testing.T) {
	roleChange := webCutCase{"made M team", func(wl *webLending, account int64, _, _ string) passAnswer {
		return wl.fw.form(wl.owner, "/people/"+strconv.FormatInt(account, 10)+"/m-team", "sure", "yes")
	}, http.StatusSeeOther, 0, ""}
	want := map[string]string{
		"a single sign-out":   "waiting",
		"Sign out everywhere": "waiting",
		"End all access":      "waiting",
		"a Block":             requestWithdrawn,
		"Forgotten":           "",
		"made M team":         "waiting",
	}
	for _, c := range append(webCutCases[:len(webCutCases):len(webCutCases)], roleChange) {
		t.Run(c.name, func(t *testing.T) {
			wl := newWebLending(t)
			petra := wl.fw.signedInAtWeb(petraID, petraHandle)
			later := wl.fw.signedInAtWeb(petraID, petraHandle)
			if a := wl.fw.form(petra, "/lend/request", "model", lendModelID, "note", "a Mac on the desk"); a.status != http.StatusSeeOther {
				t.Fatalf("the Request to lend: %d %s", a.status, noSecrets(a.body))
			}
			if a := c.cut(wl, petraID, petra, later); a.status != c.ok {
				t.Fatalf("%s: %d %s", c.name, a.status, a.body)
			}
			var state string
			if err := wl.s.store.db.QueryRow(`SELECT state FROM requests_to_lend WHERE account_id = ? ORDER BY id DESC LIMIT 1`, petraID).Scan(&state); err != nil && !errors.Is(err, sql.ErrNoRows) {
				t.Fatal(err)
			}
			if state != want[c.name] {
				t.Errorf("the Request to lend after it: %q, want %q", state, want[c.name])
			}
		})
	}
}
