package server

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/webpass"
)

// The web's sessions over labd's listeners: the web tells labd of each
// sign-in and of each session a person ends, asks for the cuts, and labd
// alone judges whether a session still counts.

const (
	petraID     = 7700501
	petraHandle = "petra"
	oskarID     = 7700502
)

// fakeWeb is the lab's web as labd sees it: its store of accounts and
// sessions, which it changes as the plan says, and its own calls to labd.
type fakeWeb struct {
	pl       *passLab
	accounts map[int64]time.Time // made, by GitHub id
	sessions map[string]fakeSession
	made     int
}

type fakeSession struct {
	account int64
	began   time.Time
}

func newFakeWeb(pl *passLab) *fakeWeb {
	pl.gh.AddUser(petraID, petraHandle)
	pl.gh.AddUser(oskarID, "oskar")
	return &fakeWeb{pl: pl, accounts: map[int64]time.Time{}, sessions: map[string]fakeSession{}}
}

// own asks labd as the web does for itself: on its socket, with its own
// pass.
func (pl *passLab) own(method, target, body string) passAnswer {
	pl.t.Helper()
	now := time.Now()
	pass := webpass.Mint(pl.key, webpass.Pass{Own: true, ID: nextPassID(), Method: method, Path: target, Made: now, Expires: now.Add(30 * time.Second)})
	return pl.web(method, target, pass, body, "Content-Type", "application/json")
}

// signIn is a sign-in at the web: labd is told first, the cuts its answer
// carries are applied and acknowledged, then the account (if it has none)
// and the session are made. It gives the new session's id, "" when labd
// refused the sign-in.
func (fw *fakeWeb) signIn(id int64, handle string) (string, passAnswer) {
	fw.pl.t.Helper()
	a := fw.pl.own("POST", "/api/web/sign-in", fmt.Sprintf(`{"account":%d,"handle":%q}`, id, handle))
	if a.status != http.StatusOK {
		return "", a
	}
	var in webSignedIn
	if err := json.Unmarshal([]byte(a.body), &in); err != nil {
		fw.pl.t.Fatalf("the sign-in's answer: %v %s", err, a.body)
	}
	if in.Account != id || in.Handle != handle || in.Cuts == nil {
		fw.pl.t.Errorf("the sign-in of %d answered %s", id, a.body)
	}
	for _, c := range in.Cuts {
		fw.apply(c)
		fw.ack(c)
	}
	if _, ok := fw.accounts[id]; !ok {
		fw.accounts[id] = time.Now()
	}
	fw.made++
	session := "web-session-" + strconv.Itoa(fw.made)
	fw.sessions[session] = fakeSession{account: id, began: time.Now()}
	return session, a
}

// apply applies one cut to the web's store: only what is older than it.
func (fw *fakeWeb) apply(c webCut) {
	if made, ok := fw.accounts[c.Account]; ok && c.Erase && made.Before(c.At) {
		delete(fw.accounts, c.Account)
		for id, s := range fw.sessions {
			if s.account == c.Account {
				delete(fw.sessions, id)
			}
		}
	}
	for id, s := range fw.sessions {
		if s.account == c.Account && s.began.Before(c.At) {
			delete(fw.sessions, id)
		}
	}
}

func (fw *fakeWeb) ack(c webCut) {
	fw.pl.t.Helper()
	if a := fw.pl.own("DELETE", "/api/web/cuts/"+strconv.FormatInt(c.ID, 10), ""); a.status != http.StatusOK {
		fw.pl.t.Errorf("acknowledging cut %d: %d %s", c.ID, a.status, a.body)
	}
}

// cuts is the cut list as the web reads it.
func (fw *fakeWeb) cuts() []webCut {
	fw.pl.t.Helper()
	a := fw.pl.own("GET", "/api/web/cuts", "")
	var list webCuts
	if a.status != http.StatusOK || json.Unmarshal([]byte(a.body), &list) != nil || list.Cuts == nil {
		fw.pl.t.Fatalf("the cut list: %d %s", a.status, a.body)
	}
	return list.Cuts
}

// poll is the web's poll: each cut applied, and acknowledged when ack.
func (fw *fakeWeb) poll(ack bool) {
	fw.pl.t.Helper()
	for _, c := range fw.cuts() {
		fw.apply(c)
		if ack {
			fw.ack(c)
		}
	}
}

// pass is a pass for one request in a session of the web's store.
func (fw *fakeWeb) pass(session, method, target string) string {
	s, ok := fw.sessions[session]
	if !ok {
		// The store lost it: the web would make no pass. One made anyway,
		// as by a web that kept a copy, still names it.
		s = fakeSession{account: 0}
	}
	return fw.pl.pass(s.account, method, target, func(p *webpass.Pass) { p.Session, p.SessionBegan = session, s.began })
}

// passOf is a pass of a session the store may have lost, as a copy of it
// would make one.
func (fw *fakeWeb) passOf(account int64, session string, began time.Time, method, target string) string {
	return fw.pl.pass(account, method, target, func(p *webpass.Pass) { p.Session, p.SessionBegan = session, began })
}

// streamOf opens the live stream with pass, and tells when it ends.
func (pl *passLab) streamOf(pass string) <-chan error {
	pl.t.Helper()
	req, _ := http.NewRequestWithContext(pl.t.Context(), "GET", "http://lab/api/stream", nil)
	req.Header.Set("User-Agent", "lab-web/0 (test)")
	req.Header.Set(webpass.Header, pass)
	resp, err := pl.on.web.Do(req)
	if err != nil {
		pl.t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		pl.t.Fatalf("the stream: %d", resp.StatusCode)
	}
	rd := bufio.NewReader(resp.Body)
	if _, err := rd.ReadString('\n'); err != nil {
		pl.t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		defer resp.Body.Close()
		_, err := io.Copy(io.Discard, rd)
		done <- err
	}()
	return done
}

func endsSoon(t *testing.T, what string, ended <-chan error) {
	t.Helper()
	select {
	case <-ended:
	case <-time.After(5 * time.Second):
		t.Errorf("the stream did not end when %s", what)
	}
}

func staysOpen(t *testing.T, what string, ended <-chan error) {
	t.Helper()
	select {
	case err := <-ended:
		t.Errorf("a stream ended when %s: %v", what, err)
	case <-time.After(200 * time.Millisecond):
	}
}

// A first sign-in at the web makes a person with no role; a later one
// updates their handle and when they were last seen, and nothing else.
func TestASignInAtTheWebMakesOrUpdatesThePerson(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	session, _ := fw.signIn(petraID, petraHandle)
	if session == "" {
		t.Fatal("the first sign-in was refused")
	}
	if got := kindOf(t, pl.web("GET", "/api/auth", fw.pass(session, "GET", "/api/auth"), "").body); got != "Signed in, no role" {
		t.Errorf("after a first sign-in the person is %q", got)
	}
	var added, seen int64
	pl.s.store.db.QueryRow(`SELECT added, last_seen FROM people WHERE account_id = ?`, petraID).Scan(&added, &seen)
	if added == 0 || seen != added {
		t.Errorf("a first sign-in: added %d, last seen %d", added, seen)
	}

	ravi := pl.signedIn(maintainerID)
	ravi.did("/people/mark", "handle", petraHandle, "as", "m-team")
	pl.clock.Advance(time.Hour)
	if session, a := fw.signIn(petraID, "petra-renamed"); session == "" {
		t.Fatalf("a later sign-in: %d %s", a.status, a.body)
	}
	p := pl.who(petraID)
	var addedNow, seenNow int64
	pl.s.store.db.QueryRow(`SELECT added, last_seen FROM people WHERE account_id = ?`, petraID).Scan(&addedNow, &seenNow)
	if p.Handle != "petra-renamed" || !p.MTeam || p.Maintainer || p.Lend || addedNow != added || seenNow != pl.s.now().UnixMicro() {
		t.Errorf("a later sign-in: %+v, added %d (was %d), last seen %d", p, addedNow, added, seenNow)
	}
	for _, bad := range []string{`{"account":0,"handle":"petra"}`, `{"account":7700501,"handle":"no such handle"}`, `{"account":7700501}`, `nonsense`} {
		if a := pl.own("POST", "/api/web/sign-in", bad); a.status == http.StatusOK {
			t.Errorf("the sign-in %s: %d", bad, a.status)
		}
	}
}

// A Blocked account is refused at sign-in with the one sentence; Unblock
// gives sign-in back, and no session from before the Block works again.
func TestABlockedAccountIsRefusedAtSignInAndNoOlderSessionWorksAfterUnblock(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	old, _ := fw.signIn(petraID, petraHandle)
	minted := fw.pass(old, "GET", "/api/auth")
	ravi.did(personPath(petraID, "block"), "reason", "spam", "sure", "yes")
	if session, a := fw.signIn(petraID, petraHandle); session != "" || a.status != http.StatusForbidden || strings.TrimSpace(a.body) != blockedSentence {
		t.Errorf("a Blocked account's sign-in: %d %s", a.status, a.body)
	}
	if a := pl.web("GET", "/api/auth", minted, ""); a.status != http.StatusForbidden || a.refused != "blocked" {
		t.Errorf("a pass made before the Block: %d %q", a.status, a.refused)
	}
	ravi.did(personPath(petraID, "unblock"), "sure", "yes")
	if a := pl.web("GET", "/api/auth", fw.passOf(petraID, old, fw.sessions[old].began, "GET", "/api/auth"), ""); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("a session from before the Block, after Unblock: %d %q %s", a.status, a.refused, a.body)
	}
	fresh, a := fw.signIn(petraID, petraHandle)
	if fresh == "" {
		t.Fatalf("a sign-in after Unblock: %d %s", a.status, a.body)
	}
	if _, kept := fw.sessions[old]; kept {
		t.Error("the sign-in's answer did not have the web delete the session from before the Block")
	}
	if a := pl.web("GET", "/api/auth", fw.pass(fresh, "GET", "/api/auth"), ""); a.status != http.StatusOK {
		t.Errorf("a session begun after Unblock: %d %s", a.status, a.body)
	}
}

// End all access and "Sign out everywhere" each hold at once with the web
// stopped: a pass of a session from before, made before the cut and shown
// after, is refused, and the person's streams have ended; a session begun
// after counts.
func TestACutHoldsAtOnceWithTheWebStopped(t *testing.T) {
	for _, c := range []struct {
		name string
		cut  func(pl *passLab)
	}{
		{"End all access by a Maintainer", func(pl *passLab) {
			pl.signedIn(maintainerID).did("/people/"+strconv.Itoa(petraID)+"/end-all-access", "sure", "yes")
		}},
		{"End all access by the person", func(pl *passLab) {
			if a := pl.as(petraID, "POST", "/api/me/end-all-access", `{"confirm":true}`, "Content-Type", "application/json"); a.status != http.StatusOK {
				pl.t.Fatalf("End all access: %d %s", a.status, a.body)
			}
		}},
		{"Sign out everywhere", func(pl *passLab) {
			if a := pl.as(petraID, "POST", "/api/me/sign-out-everywhere", `{"confirm":true}`, "Content-Type", "application/json"); a.status != http.StatusOK {
				pl.t.Fatalf("Sign out everywhere: %d %s", a.status, a.body)
			}
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			pl := newPassLab(t)
			fw := newFakeWeb(pl)
			fw.signIn(maintainerID, "ravi")
			old, _ := fw.signIn(petraID, petraHandle)
			pl.signedIn(maintainerID).did("/people/mark", "handle", petraHandle, "as", "m-team")
			other, _ := fw.signIn(petraID, petraHandle)
			ravis, _ := fw.signIn(maintainerID, "ravi")
			minted := fw.pass(old, "GET", "/api/auth")
			streams := []<-chan error{fw.pl.streamOf(fw.pass(old, "GET", "/api/stream")), fw.pl.streamOf(fw.pass(other, "GET", "/api/stream"))}
			ravisStream := pl.streamOf(fw.pass(ravis, "GET", "/api/stream"))
			// The cut by the person themselves is made under a third session,
			// which the cut ends too.
			c.cut(pl)
			for _, s := range streams {
				endsSoon(t, c.name, s)
			}
			staysOpen(t, c.name+" for another person", ravisStream)
			if a := pl.web("GET", "/api/auth", minted, ""); a.status != http.StatusUnauthorized || a.refused != "session" {
				t.Errorf("a pass made before the cut, shown after: %d %q %s", a.status, a.refused, a.body)
			}
			for _, s := range []string{old, other} {
				if a := pl.web("GET", "/api/devices", fw.pass(s, "GET", "/api/devices"), ""); a.status != http.StatusUnauthorized || a.refused != "session" {
					t.Errorf("a session from before the cut: %d %q", a.status, a.refused)
				}
			}
			if a := pl.web("GET", "/api/auth", fw.pass(ravis, "GET", "/api/auth"), ""); a.status != http.StatusOK {
				t.Errorf("another person's session after the cut: %d %s", a.status, a.body)
			}
			fresh, _ := fw.signIn(petraID, petraHandle)
			if a := pl.web("GET", "/api/auth", fw.pass(fresh, "GET", "/api/auth"), ""); a.status != http.StatusOK {
				t.Errorf("a session begun after the cut: %d %s", a.status, a.body)
			}
			if _, kept := fw.sessions[old]; kept {
				t.Error("the sign-in after the cut did not have the web delete the older sessions")
			}
		})
	}
}

// Every cut is listed for the web with its time, the latest of a person
// standing for those before it, and an acknowledged one is gone; the web
// deletes only the sessions begun before it.
func TestTheCutListAndItsAcknowledgement(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	fw.signIn(petraID, petraHandle)
	fw.signIn(graceID, "grace")
	if cuts := fw.cuts(); len(cuts) != 0 {
		t.Fatalf("a cut list before any cut: %+v", cuts)
	}
	before := wallMillis()
	ravi.did(personPath(petraID, "end-all-access"), "sure", "yes")
	ravi.did(personPath(graceID, "end-all-access"), "sure", "yes")
	time.Sleep(2 * time.Millisecond)
	ravi.did(personPath(petraID, "end-all-access"), "sure", "yes")
	cuts := fw.cuts()
	if len(cuts) != 2 || cuts[0].Account != graceID || cuts[1].Account != petraID || cuts[0].Erase || cuts[1].Erase ||
		cuts[0].At.Before(before) || !cuts[0].At.Before(cuts[1].At) || cuts[1].At.After(cutMillis()) {
		t.Fatalf("the cut list: %+v", cuts)
	}
	// A session begun after the cut is no older than it, and stays.
	late, _ := fw.signIn(graceID, "grace")
	fw.poll(false)
	if _, kept := fw.sessions[late]; !kept {
		t.Error("applying a cut deleted a session begun after it")
	}
	fw.poll(true)
	if cuts := fw.cuts(); len(cuts) != 0 {
		t.Errorf("acknowledged cuts are still listed: %+v", cuts)
	}
	if a := pl.own("DELETE", "/api/web/cuts/"+strconv.FormatInt(cuts[0].ID, 10), ""); a.status != http.StatusOK {
		t.Errorf("a cut acknowledged twice: %d %s", a.status, a.body)
	}
	if n := pl.count(`SELECT count(*) FROM web_cuts`); n != 0 {
		t.Errorf("%d cuts kept after their acknowledgement", n)
	}
}

// After a forgetting the cut list tells the web to erase the account, and
// once that is acknowledged nothing labd keeps names the person; the same
// GitHub account signing in is a new person with no history. With the web's
// poll before the sign-in or after it, there is one new account and no cut
// left that could erase it.
func TestForgottenThenSigningInAgainEndsWithOneNewPerson(t *testing.T) {
	for _, order := range []string{"poll, then sign-in", "sign-in, then a late poll", "sign-in whose acknowledgement is lost, then a poll"} {
		t.Run(order, func(t *testing.T) {
			pl := newPassLab(t)
			fw := newFakeWeb(pl)
			ravi := pl.signedIn(maintainerID)
			old, _ := fw.signIn(petraID, petraHandle)
			ravi.did("/people/mark", "handle", petraHandle, "as", "m-team")
			stream := pl.streamOf(fw.pass(old, "GET", "/api/stream"))
			minted := fw.pass(old, "GET", "/api/auth")
			ravi.did(personPath(petraID, "forget"), "sure", "yes")
			endsSoon(t, "the person was Forgotten", stream)
			if a := pl.web("GET", "/api/auth", minted, ""); a.status != http.StatusUnauthorized || a.refused != "session" {
				t.Errorf("a pass made before the forgetting: %d %q", a.status, a.refused)
			}
			cuts := fw.cuts()
			if len(cuts) != 1 || cuts[0].Account != petraID || !cuts[0].Erase {
				t.Fatalf("after a forgetting the cut list is %+v", cuts)
			}
			oldMade := fw.accounts[petraID]

			switch order {
			case "poll, then sign-in":
				fw.poll(true)
				fw.signIn(petraID, petraHandle)
			case "sign-in, then a late poll":
				fw.signIn(petraID, petraHandle)
				fw.poll(true)
			case "sign-in whose acknowledgement is lost, then a poll":
				a := pl.own("POST", "/api/web/sign-in", fmt.Sprintf(`{"account":%d,"handle":%q}`, petraID, petraHandle))
				var in webSignedIn
				json.Unmarshal([]byte(a.body), &in)
				if len(in.Cuts) != 1 || in.Cuts[0].ID != cuts[0].ID {
					t.Fatalf("the sign-in's answer does not carry the forgetting's cut: %s", a.body)
				}
				fw.apply(in.Cuts[0])
				fw.accounts[petraID] = time.Now()
				fw.sessions["web-session-new"] = fakeSession{account: petraID, began: time.Now()}
				fw.poll(true)
			}

			made, ok := fw.accounts[petraID]
			if !ok || !made.After(oldMade) || len(fw.accounts) != 1 {
				t.Errorf("the web's accounts: %v (the old one made %v)", fw.accounts, oldMade)
			}
			for _, c := range fw.cuts() {
				if c.Account == petraID && c.Erase && made.Before(c.At) {
					t.Errorf("a cut is left that would erase the new account: %+v", c)
				}
			}
			if n := pl.count(`SELECT count(*) FROM web_cuts`); n != 0 {
				t.Errorf("%d cuts left once the web acknowledged them", n)
			}
			p := pl.who(petraID)
			if p.MTeam || p.Maintainer || p.Lend || p.Blocked {
				t.Errorf("the person signing in again is %+v", p)
			}
			if lines, _ := pl.s.store.recordLinesOf(petraID, 10); len(lines) != 0 {
				t.Errorf("the new person has a People record: %v", lines)
			}
			for id, s := range fw.sessions {
				if s.account == petraID {
					if a := pl.web("GET", "/api/auth", fw.pass(id, "GET", "/api/auth"), ""); a.status != http.StatusOK {
						t.Errorf("the new person's session: %d %s", a.status, a.body)
					}
				}
			}
			if a := pl.web("GET", "/api/auth", fw.passOf(petraID, old, oldMade, "GET", "/api/auth"), ""); a.status != http.StatusUnauthorized || a.refused != "session" {
				t.Errorf("a session of the Forgotten account, from a copy of the old store: %d %q", a.status, a.refused)
			}
		})
	}
}

// What a forgetting leaves of a person in what labd keeps is, once the web
// has acknowledged its cut, what the spec keeps; a Blocked person, once
// Forgotten, stays Blocked, and the web is told to erase their account.
func TestAForgettingsCutGoesOnceTheWebHasErasedTheAccount(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	fw.signIn(petraID, petraHandle)
	fw.signIn(oskarID, "oskar")
	ravi.did(personPath(oskarID, "block"), "reason", "spam", "sure", "yes")
	ravi.did(personPath(petraID, "forget"), "sure", "yes")
	ravi.did(personPath(oskarID, "forget"), "sure", "yes")
	cuts := fw.cuts()
	if len(cuts) != 2 || !cuts[0].Erase || !cuts[1].Erase || cuts[0].Account != petraID || cuts[1].Account != oskarID {
		t.Fatalf("the cut list after two forgettings: %+v", cuts)
	}
	if traces := pl.traces(petraHandle, petraID); fmt.Sprint(traces) != "[labd.db web_cuts.account_id]" {
		t.Errorf("before the web acknowledges, the Forgotten person is named in %v", traces)
	}
	fw.poll(true)
	if traces := pl.traces(petraHandle, petraID); len(traces) != 0 {
		t.Errorf("once the web acknowledged, the Forgotten person is still named in %v", traces)
	}
	if traces := pl.traces("oskar", oskarID); fmt.Sprint(traces) != "[labd.db people.account_id]" {
		t.Errorf("once the web acknowledged, the Blocked and Forgotten person is named in %v; want only the Blocked state's account id", traces)
	}
	if len(fw.accounts) != 0 {
		t.Errorf("the web kept accounts: %v", fw.accounts)
	}
	if session, a := fw.signIn(oskarID, "oskar"); session != "" || a.status != http.StatusForbidden || strings.TrimSpace(a.body) != blockedSentence {
		t.Errorf("a Blocked person, once Forgotten, signing in: %d %s", a.status, a.body)
	}
}

// The web's own calls answer to its own pass alone, on its socket alone:
// not to a person's pass, a Lab token, no credential, or its own pass on
// another listener; and its own pass opens nothing else.
func TestTheWebsOwnCallsAnswerOnlyItsOwnPassOnItsSocket(t *testing.T) {
	pl := newPassLab(t)
	pl.signedIn(maintainerID)
	routes := []struct{ method, target, body string }{
		{"POST", "/api/web/sign-in", `{"account":7700501,"handle":"petra"}`},
		{"POST", "/api/web/sessions/ended", `{"session":"web-session-1"}`},
		{"GET", "/api/web/cuts", ""},
		{"DELETE", "/api/web/cuts/1", ""},
	}
	ownPass := func(method, target string) string {
		now := time.Now()
		return webpass.Mint(pl.key, webpass.Pass{Own: true, ID: nextPassID(), Method: method, Path: target, Made: now, Expires: now.Add(30 * time.Second)})
	}
	for _, r := range routes {
		for _, c := range []struct {
			name string
			a    func() passAnswer
		}{
			{"nothing", func() passAnswer { return pl.web(r.method, r.target, "", r.body) }},
			{"a Maintainer's pass", func() passAnswer { return pl.as(maintainerID, r.method, r.target, r.body) }},
			{"a Lab token", func() passAnswer {
				return pl.web(r.method, r.target, "", r.body, "Authorization", "Bearer lab_adm_secret")
			}},
			{"its own pass on the tunnel's socket", func() passAnswer {
				return pl.send(pl.on.tunnel, r.method, r.target, ownPass(r.method, r.target), r.body)
			}},
			{"its own pass for another request", func() passAnswer { return pl.web(r.method, r.target, ownPass(r.method, "/api/web/other"), r.body) }},
		} {
			if a := c.a(); a.status != http.StatusForbidden && a.status != http.StatusUnauthorized {
				t.Errorf("%s %s with %s: %d %s", r.method, r.target, c.name, a.status, a.body)
			}
		}
		if a := pl.own(r.method, r.target, r.body); a.status != http.StatusOK {
			t.Errorf("%s %s with the web's own pass: %d %s", r.method, r.target, a.status, a.body)
		}
	}
	if a := pl.web("GET", "/api/auth", ownPass("GET", "/api/auth"), ""); a.status != http.StatusUnauthorized || a.refused != "pass" {
		t.Errorf("the web's own pass on another route: %d %q", a.status, a.refused)
	}
	used := ownPass("GET", "/api/web/cuts")
	pl.web("GET", "/api/web/cuts", used, "")
	if a := pl.web("GET", "/api/web/cuts", used, ""); a.status != http.StatusUnauthorized || a.refused != "pass" {
		t.Errorf("the web's own pass used twice: %d %q", a.status, a.refused)
	}
}

// A session its person ended at the web: the web says so first, and from
// then on a pass that names it is refused and its streams have ended,
// while the person's other sessions go on.
func TestASessionReportedEndedCountsNoMore(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ended, _ := fw.signIn(petraID, petraHandle)
	pl.signedIn(maintainerID).did("/people/mark", "handle", petraHandle, "as", "m-team")
	other, _ := fw.signIn(petraID, petraHandle)
	minted := fw.pass(ended, "GET", "/api/auth")
	stream, otherStream := pl.streamOf(fw.pass(ended, "GET", "/api/stream")), pl.streamOf(fw.pass(other, "GET", "/api/stream"))
	if a := pl.own("POST", "/api/web/sessions/ended", `{"session":"`+ended+`"}`); a.status != http.StatusOK {
		t.Fatalf("the session ended: %d %s", a.status, a.body)
	}
	endsSoon(t, "its session was reported ended", stream)
	staysOpen(t, "another session of the person was reported ended", otherStream)
	if a := pl.web("GET", "/api/auth", minted, ""); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("a pass of the ended session: %d %q", a.status, a.refused)
	}
	if a := pl.web("GET", "/api/auth", fw.pass(other, "GET", "/api/auth"), ""); a.status != http.StatusOK {
		t.Errorf("another session of the person: %d %s", a.status, a.body)
	}
	var until int64
	pl.s.store.db.QueryRow(`SELECT until FROM web_sessions_ended WHERE session = ?`, ended).Scan(&until)
	if left := time.Until(time.UnixMicro(until)); left < webSessionLife || left > webSessionLife+2*webpass.MaxLife {
		t.Errorf("an ended session is kept for %v", left)
	}
}

// A write racing a single sign-out: when the report that the session ended
// is done first, the pass is refused and nothing is written; when the write
// is let in first, it stands, the report waits for it, and the next pass
// that names the session is refused.
func TestAWriteRacingASingleSignOut(t *testing.T) {
	for _, first := range []string{"the report", "the write"} {
		t.Run(first+" first", func(t *testing.T) {
			pl := newPassLab(t)
			fw := newFakeWeb(pl)
			pl.signedIn(maintainerID)
			pl.signedIn(linusID)
			session, _ := fw.signIn(maintainerID, "ravi")
			at := map[string]chan struct{}{"before-lock": make(chan struct{}), "served": make(chan struct{})}
			goOn := make(chan struct{})
			// The report goes either before the write is let in, or once
			// it is done, its request still open.
			stop := "before-lock"
			if first == "the write" {
				stop = "served"
			}
			hook := func(stage string) {
				if stage == stop {
					close(at[stage])
					<-goOn
				}
			}
			pl.s.passes.hook.Store(&hook)
			wrote := make(chan passAnswer, 1)
			go func() {
				wrote <- pl.web("POST", "/api/people/mark", fw.pass(session, "POST", "/api/people/mark"), `{"handle":"linus","as":"m-team"}`, "Content-Type", "application/json")
			}()
			within(t, at[stop], "the write on its way")
			reported := make(chan passAnswer, 1)
			go func() { reported <- pl.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`) }()
			if first == "the report" {
				a := within(t, reported, "the report")
				close(goOn)
				if a.status != http.StatusOK {
					t.Fatalf("the report: %d %s", a.status, a.body)
				}
				if a := within(t, wrote, "the write"); a.status != http.StatusUnauthorized || a.refused != "session" {
					t.Errorf("the write after the report: %d %q %s", a.status, a.refused, a.body)
				}
				if pl.who(linusID).MTeam {
					t.Error("the write after the report was done")
				}
				return
			}
			early := false
			select {
			case a := <-reported:
				early = true
				t.Errorf("the report was done while a write of the session was on its way: %d", a.status)
			case <-time.After(200 * time.Millisecond):
			}
			close(goOn)
			if a := within(t, wrote, "the write"); a.status != http.StatusOK {
				t.Errorf("the write let in before the report: %d %s", a.status, a.body)
			}
			if !pl.who(linusID).MTeam {
				t.Error("the write let in before the report did not stand")
			}
			if !early {
				if a := within(t, reported, "the report"); a.status != http.StatusOK {
					t.Fatalf("the report: %d %s", a.status, a.body)
				}
			}
			pl.s.passes.hook.Store(nil)
			if a := pl.web("POST", "/api/people/mark", fw.pass(session, "POST", "/api/people/mark"), `{"handle":"edith","as":"m-team"}`, "Content-Type", "application/json"); a.status != http.StatusUnauthorized || a.refused != "session" {
				t.Errorf("the next pass of the session: %d %q", a.status, a.refused)
			}
		})
	}
}

// With no key file of the web's, labd takes no pass and lists no cut: a
// Block, End all access or a forgetting leaves the list empty, as there is
// no web to acknowledge it, and the mini's check hears of none late.
func TestWithNoWebNoCutIsListed(t *testing.T) {
	l := rolesLab(t, nil)
	ravi := l.signedIn(maintainerID)
	l.signedIn(graceID)
	l.signedIn(linusID)
	if _, err := l.s.store.db.Exec("UPDATE people SET web_signed_in=0"); err != nil {
		t.Fatal(err)
	}
	ravi.did(personPath(graceID, "end-all-access"), "sure", "yes")
	ravi.did(personPath(linusID, "block"), "reason", "spam", "sure", "yes")
	ravi.did(personPath(linusID, "forget"), "sure", "yes")
	if n := l.count(`SELECT count(*) FROM web_cuts`); n != 0 {
		t.Errorf("%d cuts listed with no web", n)
	}
	if n := l.count(`SELECT count(*) FROM people WHERE account_id = ? AND sessions_from IS NOT NULL`, graceID); n != 1 {
		t.Error("End all access did not move on the time the person's sessions count from")
	}
	if late := opsGet(t, l.s, "/web-cuts"); late != "late 0\n" {
		t.Errorf("the ops socket says %q", late)
	}
}

// The mini's check hears how many cuts the web has left unacknowledged for
// a day.
func TestTheOpsSocketTellsTheCutsLeftForADay(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	fw.signIn(petraID, petraHandle)
	fw.signIn(graceID, "grace")
	ravi.did(personPath(petraID, "end-all-access"), "sure", "yes")
	ravi.did(personPath(graceID, "end-all-access"), "sure", "yes")
	if got := opsGet(t, pl.s, "/web-cuts"); got != "late 0\n" {
		t.Errorf("with two cuts made now: %q", got)
	}
	day := (webCutLate + time.Minute).Microseconds()
	if _, err := pl.s.store.db.Exec(`UPDATE web_cuts SET listed = listed - ? WHERE account_id = ?`, day, petraID); err != nil {
		t.Fatal(err)
	}
	if got := opsGet(t, pl.s, "/web-cuts"); got != "late 1\n" {
		t.Errorf("with one cut a day old: %q", got)
	}
	// Cut again, the person's cut stands for the one the web left a day.
	ravi.did(personPath(petraID, "end-all-access"), "sure", "yes")
	if got := opsGet(t, pl.s, "/web-cuts"); got != "late 1\n" || len(fw.cuts()) != 2 {
		t.Errorf("with the cut left a day made again: %q", got)
	}
	fw.poll(true)
	if got := opsGet(t, pl.s, "/web-cuts"); got != "late 0\n" {
		t.Errorf("once the web acknowledged: %q", got)
	}
}

func opsGet(t *testing.T, s *Server, target string) string {
	t.Helper()
	w := httptest.NewRecorder()
	s.OpsHandler().ServeHTTP(w, httptest.NewRequest("GET", target, nil))
	if w.Code != http.StatusOK {
		t.Fatalf("ops %s: %d %s", target, w.Code, w.Body)
	}
	return w.Body.String()
}

// A sign-in made in the millisecond of a cut is answered once that
// millisecond is over: the session and the account the web makes after it
// are newer than the cut, and counted.
func TestASignInRightAfterACutIsAnsweredOnceTheCutIsPast(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	for range 20 {
		fw.signIn(petraID, petraHandle)
		ravi.did(personPath(petraID, "end-all-access"), "sure", "yes")
		session, a := fw.signIn(petraID, petraHandle)
		var at int64
		pl.s.store.db.QueryRow(`SELECT sessions_from FROM people WHERE account_id = ?`, petraID).Scan(&at)
		if session == "" || fw.sessions[session].began.Before(time.UnixMicro(at)) {
			t.Fatalf("a sign-in right after a cut at %v: %d, its session begun %v", time.UnixMicro(at), a.status, fw.sessions[session].began)
		}
		if a := pl.web("GET", "/api/auth", fw.pass(session, "GET", "/api/auth"), ""); a.status != http.StatusOK {
			t.Fatalf("the session of a sign-in right after a cut: %d %s", a.status, a.body)
		}
	}
	ravi.did(personPath(petraID, "forget"), "sure", "yes")
	session, _ := fw.signIn(petraID, petraHandle)
	if _, ok := fw.accounts[petraID]; !ok || session == "" {
		t.Fatal("the sign-in right after a forgetting made no account")
	}
	fw.poll(true)
	if _, ok := fw.accounts[petraID]; !ok {
		t.Error("the forgetting's cut erased the account made after it")
	}
}

// pauseFirst has the first request under a pass that reaches stage wait
// there until the returned release (which a test also defers), and lets
// every other go by; reached tells when it is there.
func pauseFirst(pl *passLab, stage string) (reached <-chan struct{}, release func()) {
	return pauseFirstOn(pl.s, stage)
}

// pauseFirstOn holds the first request of s's to reach stage there until
// release.
func pauseFirstOn(s *Server, stage string) (reached <-chan struct{}, release func()) {
	at, goOn := make(chan struct{}), make(chan struct{})
	var first atomic.Bool
	hook := func(st string) {
		if st == stage && first.CompareAndSwap(false, true) {
			close(at)
			<-goOn
		}
	}
	s.passes.hook.Store(&hook)
	var once sync.Once
	return at, func() { once.Do(func() { close(goOn) }) }
}

// A single sign-out refuses the session's new requests and streams at once,
// and what its open requests go on to ask again. The end is kept only once
// a write let in before is done: past the grace the report is answered
// that it is not kept yet, and the write, cut, saves nothing.
func TestASingleSignOutRefusesAtOnceAndKeepsTheEndOnlyAfterAWriteLetInBefore(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	pl.signedIn(maintainerID)
	pl.signedIn(linusID)
	session, _ := fw.signIn(maintainerID, "ravi")
	reached, release := pauseFirst(pl, "checked")
	defer release()
	wrote := make(chan passAnswer, 1)
	go func() {
		wrote <- pl.web("POST", "/api/people/mark", fw.pass(session, "POST", "/api/people/mark"), `{"handle":"linus","as":"m-team"}`, "Content-Type", "application/json")
	}()
	within(t, reached, "the write on its way")
	reported := make(chan passAnswer, 1)
	go func() { reported <- pl.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`) }()
	// While the report waits for the write, nothing new under the session.
	deadline := time.Now().Add(5 * time.Second)
	for {
		a := pl.web("GET", "/api/auth", fw.pass(session, "GET", "/api/auth"), "")
		if a.status == http.StatusUnauthorized && a.refused == "session" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("a read under the session while its end was under way: %d", a.status)
		}
		time.Sleep(10 * time.Millisecond)
	}
	streamed := make(chan passAnswer, 1)
	go func() { streamed <- pl.web("GET", "/api/stream", fw.pass(session, "GET", "/api/stream"), "") }()
	if a := within(t, streamed, "a stream asked for under the session"); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("a stream under the session while its end was under way: %d %q", a.status, a.refused)
	}
	select {
	case a := <-reported:
		t.Fatalf("the report did not wait for the write let in before it: %d", a.status)
	case <-time.After(100 * time.Millisecond):
	}
	// Past the grace the report hears that the end is not kept yet.
	if a := pastTheGrace(t, pl, reported); a.status != http.StatusServiceUnavailable {
		t.Fatalf("the report, a write still going past the grace: %d %s", a.status, a.body)
	}
	if endedKept(t, pl.s, session) {
		t.Error("the end was kept while a write let in before was still going")
	}
	again := make(chan passAnswer, 1)
	go func() {
		again <- pl.web("POST", "/api/people/mark", fw.pass(session, "POST", "/api/people/mark"), `{"handle":"edith","as":"m-team"}`, "Content-Type", "application/json")
	}()
	if a := within(t, again, "a new write under the ending session"); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("a new write under the ending session, the old one still going: %d %q", a.status, a.refused)
	}
	release()
	if a := within(t, wrote, "the write"); a.status != http.StatusUnauthorized || a.refused != "session" || pl.who(linusID).MTeam {
		t.Errorf("the write cut by the report answered %d %q, and was done: %v", a.status, a.refused, pl.who(linusID).MTeam)
	}
	waitEndedKept(t, pl.s, session)
	if a := pl.web("GET", "/api/auth", fw.pass(session, "GET", "/api/auth"), ""); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("a pass of the session once its end is kept: %d %q", a.status, a.refused)
	}
}

// A Lease asked for under a session, past its credential's last check when
// the person signs out of that session, stands, and the end is kept only
// after it, however long it takes: the end never lands between a write's
// check and what it saves.
func TestASingleSignOutIsNeverKeptBetweenALeasesCheckAndItsSave(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	session, _ := fw.signIn(petraID, petraHandle)
	ravi.did("/people/mark", "handle", petraHandle, "as", "m-team")
	pl.lrMac("m1-pro", "j316s", nil)
	reached, release := pauseFirst(pl, "rechecked")
	defer release()
	leased := make(chan passAnswer, 1)
	go func() {
		leased <- pl.web("POST", "/api/devices/m1-pro/lease", fw.pass(session, "POST", "/api/devices/m1-pro/lease"), `{"holder":"petra","ttl_sec":3600}`, "Content-Type", "application/json")
	}()
	within(t, reached, "the Lease past its check")
	reported := make(chan passAnswer, 1)
	go func() { reported <- pl.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`) }()
	select {
	case a := <-reported:
		t.Fatalf("the report did not wait for the Lease let in before it: %d", a.status)
	case <-time.After(100 * time.Millisecond):
	}
	if a := pastTheGrace(t, pl, reported); a.status != http.StatusServiceUnavailable {
		t.Fatalf("the report, the Lease still going past the grace: %d %s", a.status, a.body)
	}
	if endedKept(t, pl.s, session) {
		t.Fatal("the end was kept between the Lease's check and its save")
	}
	release()
	if a := within(t, leased, "the Lease"); a.status != http.StatusOK {
		t.Errorf("the Lease checked before the sign-out: %d %s", a.status, a.body)
	}
	if l := pl.leaseOn("m1-pro"); l == nil {
		t.Error("the Lease checked before the sign-out did not stand")
	}
	waitEndedKept(t, pl.s, session)
	if a := pl.web("POST", "/api/devices/m1-pro/lease", fw.pass(session, "POST", "/api/devices/m1-pro/lease"), `{"holder":"petra","ttl_sec":3600}`, "Content-Type", "application/json"); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("the next pass of the session: %d %q", a.status, a.refused)
	}
}

// The work a write under a session goes on with in the background (held),
// its request cut by a single sign-out, is done before the end is kept: a
// held write (freezing an installer entry, a Proving reset) saves nothing
// after the end.
func TestAWritesWorkInTheBackgroundIsDoneBeforeASingleSignOutIsKept(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	session, _ := fw.signIn(petraID, petraHandle)
	target := "/api/devices/m1-pro/lease"
	r := httptest.NewRequest("POST", target, strings.NewReader("{}"))
	r.Header.Set(webpass.Header, fw.pass(session, "POST", target))
	r.Header.Set("Accept", heldType)
	r, done, ok := pl.s.passRequest(httptest.NewRecorder(), r)
	if !ok {
		t.Fatal("the write was not let in")
	}
	working, finish := make(chan struct{}), make(chan struct{})
	var once sync.Once
	letFinish := func() { once.Do(func() { close(finish) }) }
	defer letFinish()
	saved := make(chan bool, 1)
	answered := make(chan struct{})
	go func() {
		defer close(answered)
		defer done()
		pl.s.held(httptest.NewRecorder(), r, func() (any, error) {
			close(working)
			<-finish
			saved <- endedKept(t, pl.s, session)
			return nil, nil
		})
	}()
	within(t, working, "the work in the background")
	reported := make(chan passAnswer, 1)
	go func() { reported <- pl.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`) }()
	within(t, answered, "the write's request, cut by the sign-out")
	select {
	case a := <-reported:
		t.Fatalf("the report did not wait for the write's work in the background: %d", a.status)
	case <-time.After(100 * time.Millisecond):
	}
	if a := pastTheGrace(t, pl, reported); a.status != http.StatusServiceUnavailable {
		t.Fatalf("the report, the write's work still going past the grace: %d %s", a.status, a.body)
	}
	letFinish()
	if within(t, saved, "the work's save") {
		t.Error("the end was kept before the write's work in the background saved")
	}
	waitEndedKept(t, pl.s, session)
}

// An end left to be kept past the grace is kept before labd has stopped:
// labd stopping waits for it, and for the write's work it waits on.
func TestASignOutLeftPastTheGraceIsKeptBeforeLabdStops(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	session, _ := fw.signIn(petraID, petraHandle)
	target := "/api/devices/m1-pro/lease"
	r := httptest.NewRequest("POST", target, strings.NewReader("{}"))
	r.Header.Set(webpass.Header, fw.pass(session, "POST", target))
	r.Header.Set("Accept", heldType)
	r, done, ok := pl.s.passRequest(httptest.NewRecorder(), r)
	if !ok {
		t.Fatal("the write was not let in")
	}
	working := make(chan struct{})
	answered := make(chan struct{})
	go func() {
		defer close(answered)
		defer done()
		pl.s.held(httptest.NewRecorder(), r, func() (any, error) {
			// Work in the background goes on until labd stops.
			close(working)
			<-pl.s.ctx.Done()
			time.Sleep(50 * time.Millisecond)
			return nil, nil
		})
	}()
	within(t, working, "the work in the background")
	reported := make(chan passAnswer, 1)
	go func() { reported <- pl.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`) }()
	within(t, answered, "the write's request, cut by the sign-out")
	if a := pastTheGrace(t, pl, reported); a.status != http.StatusServiceUnavailable {
		t.Fatalf("the report, the write's work still going past the grace: %d %s", a.status, a.body)
	}
	stopLabd(t, pl.s)
	if !endedKept(t, pl.s, session) {
		t.Error("labd stopped before it kept the end left past the grace")
	}
}

// pastTheGrace moves labd's clock on by webWritesGrace, once the report's
// timer is set, and is the report's answer.
func pastTheGrace(t *testing.T, pl *passLab, reported <-chan passAnswer) passAnswer {
	t.Helper()
	due := pl.clock.Now().Add(webWritesGrace)
	deadline := time.Now().Add(10 * time.Second)
	for !pl.clock.Waits(due) {
		select {
		case a := <-reported:
			t.Fatalf("the report answered before the grace: %d %s", a.status, a.body)
		default:
		}
		if time.Now().After(deadline) {
			t.Fatal("the report set no timer for the grace")
		}
		time.Sleep(time.Millisecond)
	}
	pl.clock.Advance(webWritesGrace)
	return within(t, reported, "the report")
}

// endedKept is whether labd keeps session as ended.
func endedKept(t *testing.T, s *Server, session string) bool {
	t.Helper()
	var n int
	if err := s.store.db.QueryRow(`SELECT count(*) FROM web_sessions_ended WHERE session = ?`, session).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n == 1
}

// waitEndedKept waits for labd to keep session as ended, and to let go of
// its end.
func waitEndedKept(t *testing.T, s *Server, session string) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !endedKept(t, s, session) || s.passes.isEnding(session) {
		if time.Now().After(deadline) {
			t.Fatal("the end was not kept once the write was done")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// A Lease asked for under a session, let in before End all access and kept
// after it, is refused: the cut wins.
func TestALeaseLetInBeforeACutIsNotKeptAfterIt(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	session, _ := fw.signIn(petraID, petraHandle)
	ravi.did("/people/mark", "handle", petraHandle, "as", "m-team")
	pl.lrMac("m1-pro", "j316s", nil)
	reached, release := pauseFirst(pl, "lease")
	defer release()
	leased := make(chan passAnswer, 1)
	go func() {
		leased <- pl.web("POST", "/api/devices/m1-pro/lease", fw.pass(session, "POST", "/api/devices/m1-pro/lease"), `{"holder":"petra","ttl_sec":3600}`, "Content-Type", "application/json")
	}()
	within(t, reached, "the Lease on its way")
	ravi.did(personPath(petraID, "end-all-access"), "sure", "yes")
	release()
	if a := within(t, leased, "the Lease"); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("a Lease let in before End all access: %d %q %s", a.status, a.refused, a.body)
	}
	if l := pl.leaseOn("m1-pro"); l != nil {
		t.Errorf("a Lease was kept after End all access: %+v", l)
	}
}

func within[T any](t *testing.T, ch <-chan T, what string) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(time.Minute):
		t.Fatalf("%s did not end", what)
		panic("unreachable")
	}
}

// An acknowledgement that comes late, of a cut a later one stood for,
// drops nothing else: a cut's id is never used again.
func TestALateAcknowledgementDropsOnlyTheCutItNames(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	fw.signIn(petraID, petraHandle)
	ravi.did(personPath(petraID, "end-all-access"), "sure", "yes")
	read := fw.cuts()
	ravi.did(personPath(petraID, "forget"), "sure", "yes")
	fw.ack(read[0])
	cuts := fw.cuts()
	if len(read) != 1 || len(cuts) != 1 || !cuts[0].Erase || cuts[0].ID == read[0].ID {
		t.Errorf("the cut read %+v; after a forgetting and that cut's late acknowledgement the list is %+v", read, cuts)
	}
}

// A session begun in the millisecond of a cut is cut by it; one begun in
// the next counts. labd keeps whole milliseconds, as the web's store does.
func TestACutHoldsToTheMillisecond(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	fw.signIn(petraID, petraHandle)
	if a := pl.as(petraID, "POST", "/api/me/sign-out-everywhere", `{"confirm":true}`, "Content-Type", "application/json"); a.status != http.StatusOK {
		t.Fatalf("Sign out everywhere: %d %s", a.status, a.body)
	}
	var from int64
	pl.s.store.db.QueryRow(`SELECT sessions_from FROM people WHERE account_id = ?`, petraID).Scan(&from)
	at := time.UnixMicro(from)
	for _, c := range []struct {
		began time.Time
		want  int
	}{
		{at.Add(-time.Millisecond), http.StatusUnauthorized},
		{at.Add(-time.Microsecond), http.StatusUnauthorized},
		{at, http.StatusOK},
	} {
		if a := pl.web("GET", "/api/auth", fw.passOf(petraID, "web-session-x", c.began, "GET", "/api/auth"), ""); a.status != c.want {
			t.Errorf("a session begun %v after the cut's time: %d, want %d", c.began.Sub(at), a.status, c.want)
		}
	}
}

// A record kept from before labd knew when sessions count from counts
// them from when it was made.
func TestARecordFromBeforeCountsSessionsFromWhenItWasMade(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	fw.signIn(petraID, petraHandle)
	added := time.Now().Add(-time.Hour).Truncate(time.Millisecond)
	if _, err := pl.s.store.db.Exec(`UPDATE people SET sessions_from = NULL, added = ? WHERE account_id = ?`, added.UnixMicro(), petraID); err != nil {
		t.Fatal(err)
	}
	if a := pl.web("GET", "/api/auth", fw.passOf(petraID, "web-session-x", added.Add(-time.Second), "GET", "/api/auth"), ""); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("a session begun before the record was made: %d %q", a.status, a.refused)
	}
	if a := pl.web("GET", "/api/auth", fw.passOf(petraID, "web-session-x", added, "GET", "/api/auth"), ""); a.status != http.StatusOK {
		t.Errorf("a session begun when the record was made: %d %s", a.status, a.body)
	}
}

// A session reported ended stays ended whoever is Forgotten: its id names
// nobody, even one that holds a handle by chance. Ended long enough ago, it
// is let go when the web next asks for its cuts.
func TestASessionEndedStaysEndedAndIsLetGoInTime(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	ravi := pl.signedIn(maintainerID)
	fw.signIn(petraID, petraHandle)
	fw.signIn(maintainerID, "ravi")
	session := "sid_" + petraHandle + "_1"
	began := time.Now()
	if a := pl.web("GET", "/api/auth", fw.passOf(maintainerID, session, began, "GET", "/api/auth"), ""); a.status != http.StatusOK {
		t.Fatalf("the session before it ended: %d %s", a.status, a.body)
	}
	if a := pl.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`); a.status != http.StatusOK {
		t.Fatalf("the session ended: %d %s", a.status, a.body)
	}
	ravi.did(personPath(petraID, "forget"), "sure", "yes")
	if a := pl.web("GET", "/api/auth", fw.passOf(maintainerID, session, began, "GET", "/api/auth"), ""); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("an ended session whose id held a Forgotten handle: %d %q", a.status, a.refused)
	}
	if _, err := pl.s.store.db.Exec(`UPDATE web_sessions_ended SET until = ?`, time.Now().Add(-time.Second).UnixMicro()); err != nil {
		t.Fatal(err)
	}
	fw.cuts()
	if n := pl.count(`SELECT count(*) FROM web_sessions_ended`); n != 0 {
		t.Errorf("%d sessions ended long ago are kept", n)
	}
}

// A stream let in just before its session is reported ended, still on its
// way in, ends with the report.
func TestAStreamLetInAsItsSessionEndsEnds(t *testing.T) {
	pl := newPassLab(t)
	fw := newFakeWeb(pl)
	session, _ := fw.signIn(petraID, petraHandle)
	pl.signedIn(maintainerID).did("/people/mark", "handle", petraHandle, "as", "m-team")
	judged, goOn := make(chan struct{}), make(chan struct{})
	var once sync.Once
	hook := func(stage string) {
		if stage == "checked" {
			once.Do(func() { close(judged); <-goOn })
		}
	}
	pl.s.passes.hook.Store(&hook)
	ended := make(chan bool, 1)
	go func() {
		req, _ := http.NewRequestWithContext(t.Context(), "GET", "http://lab/api/stream", nil)
		req.Header.Set("User-Agent", "lab-web/0 (test)")
		req.Header.Set(webpass.Header, fw.pass(session, "GET", "/api/stream"))
		resp, err := pl.on.web.Do(req)
		if err != nil {
			ended <- true
			return
		}
		defer resp.Body.Close()
		io.Copy(io.Discard, resp.Body)
		ended <- true
	}()
	within(t, judged, "the stream on its way")
	if a := pl.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`); a.status != http.StatusOK {
		t.Fatalf("the session ended: %d %s", a.status, a.body)
	}
	close(goOn)
	within(t, ended, "the stream")
}

// A session cut while a lab sign-in waits approves nothing: after "Sign out
// everywhere", or after the web says the session ended, a pass of it is
// refused and the Mac is asked nothing; the sign-in waits on, and a session
// begun after the cut approves it.
func TestACutSessionApprovesNoLabSignIn(t *testing.T) {
	for _, cut := range []string{"Sign out everywhere", "the session ended"} {
		t.Run(cut, func(t *testing.T) {
			l, key := webSignInLab(t)
			ravi := l.lrMaintainer()
			v := l.lrMac("m2-max", "j416c", nil)
			ravi.mustLease("m2-max", "ravi@desk", 0)
			mac := l.answersSignIn(v, "m2-max")
			ravi.labToken()
			ticket := ravi.mustStartSignIn("m2-max", false)
			began := time.Now()
			const session = "web-session-of-ravi"
			ask := func(method, target string, began time.Time, session string) *httptest.ResponseRecorder {
				r := httptest.NewRequest(method, target, nil)
				r = r.WithContext(onListener(r.Context(), webSocket))
				r.RemoteAddr = "@"
				r.Header.Set(webAddrHeader, "203.0.113.9")
				r.Header.Set("User-Agent", "lab-web/0 (test)")
				r.Header.Set(webpass.Header, testPass(key, maintainerID, method, target, func(p *webpass.Pass) { p.Session, p.SessionBegan = session, began }))
				w := httptest.NewRecorder()
				l.h.ServeHTTP(w, r)
				return w
			}
			approve := func(began time.Time, session string) *httptest.ResponseRecorder {
				return ask("POST", "/api/sign-in/mac/"+ticket.ID+"/approve", began, session)
			}
			if w := ask("GET", "/api/sign-in/mac/"+ticket.ID, began, session); w.Code != http.StatusOK {
				t.Fatalf("the session, before the cut, read the sign-in: %d %s", w.Code, w.Body)
			}
			time.Sleep(2 * time.Millisecond)
			switch cut {
			case "Sign out everywhere":
				if w := ravi.form("/me/sign-out-everywhere", "sure", "yes"); w.Code >= 400 {
					t.Fatalf("Sign out everywhere: %d %s", w.Code, w.Body)
				}
			case "the session ended":
				target := "/api/web/sessions/ended"
				r := httptest.NewRequest("POST", target, strings.NewReader(`{"session":"`+session+`"}`))
				r = r.WithContext(onListener(r.Context(), webSocket))
				r.RemoteAddr = "@"
				r.Header.Set(webAddrHeader, "203.0.113.9")
				r.Header.Set("User-Agent", "lab-web/0 (test)")
				r.Header.Set("Content-Type", "application/json")
				now := time.Now()
				r.Header.Set(webpass.Header, webpass.Mint(key, webpass.Pass{Own: true, ID: nextPassID(), Method: "POST", Path: target, Made: now, Expires: now.Add(30 * time.Second)}))
				w := httptest.NewRecorder()
				l.h.ServeHTTP(w, r)
				if w.Code != http.StatusOK {
					t.Fatalf("the session ended: %d %s", w.Code, w.Body)
				}
			}
			if w := approve(began, session); w.Code != http.StatusUnauthorized || w.Header().Get(passRefusedHeader) != string(passSessionUp) {
				t.Errorf("an approval under the cut session: %d %q %s", w.Code, w.Header().Get(passRefusedHeader), w.Body)
			}
			if n := len(mac.commands()); n != 0 {
				t.Fatalf("an approval under the cut session asked the Mac %d times", n)
			}
			time.Sleep(2 * time.Millisecond)
			if w := approve(time.Now(), "web-session-after"); w.Code != http.StatusOK {
				t.Errorf("an approval under a session begun after the cut: %d %s", w.Code, w.Body)
			}
		})
	}
}
