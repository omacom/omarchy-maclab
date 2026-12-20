package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

// A person's own account as JSON, for the lab's web (ticket 137): what
// their page shows, and each of its forms under /api/me/, with the form's
// limits, its ask-twice step and its refusals, under a Web pass alone.

// account is the person's own account as GET /api/me/account answers it.
func (wl *webLending) account(session string) mePage {
	wl.t.Helper()
	a := wl.fw.json(session, "GET", "/api/me/account", "")
	var page mePage
	if a.status != http.StatusOK || json.Unmarshal([]byte(a.body), &page) != nil {
		wl.t.Fatalf("the account: %d %s", a.status, noSecrets(a.body))
	}
	return page
}

// madeToken makes a Lab token under session as the web does, and gives the
// answer and the secret it carries, "" for none.
func (wl *webLending) madeToken(session, name, period string) (passAnswer, string) {
	wl.t.Helper()
	a := wl.fw.json(session, "POST", "/api/me/tokens", fmt.Sprintf(`{"name":%q,"period":%q}`, name, period))
	if n := len(reLabToken.FindAllString(a.body, -1)); n > 1 {
		wl.t.Errorf("the answer carries %d secrets", n)
	}
	var made tokenMade
	if a.status != http.StatusOK || json.Unmarshal([]byte(a.body), &made) != nil {
		return a, ""
	}
	return a, made.Secret
}

func (wl *webLending) tokenPath(account int64, name, action string) string {
	return fmt.Sprintf("/api/me/tokens/%d/%s", wl.tokenID(account, name), action)
}

// A Lab token is made under a Web pass as on the own page: a name and a
// period checked, up to 10, its secret in its one answer and nowhere else,
// never in the account's JSON, a log or the store. It is revoked as there
// too: asked twice, and only one's own.
func TestALabTokenIsMadeAndRevokedAsJSONAsOnItsPage(t *testing.T) {
	wl := newWebLending(t)
	logs := &lockedBuffer{b: &bytes.Buffer{}}
	wl.s.log.SetOutput(logs)
	page := wl.account(wl.lena)
	if page.Handle != webLenderName || page.Count != 0 || page.Cap != labTokenCap || page.Tokens == nil || len(page.Tokens) != 0 {
		t.Errorf("the account before a token: %+v", page)
	}
	var periods []string
	for _, p := range page.Periods {
		periods = append(periods, fmt.Sprintf("%s=%s,%v", p.Value, p.Label, p.Default))
	}
	if got := strings.Join(periods, " "); got != "30=30 days unused,false 90=90 days unused,true 365=1 year unused,false never=never,false" {
		t.Errorf("the periods: %s", got)
	}

	a, secret := wl.madeToken(wl.lena, "laptop", "90")
	want := tokenMade{Name: "laptop", Secret: secret, Expires: "expires on " + wl.s.now().Add(90*24*time.Hour).UTC().Format(pageDate) + " if it is not used"}
	if b, _ := json.Marshal(want); a.status != http.StatusOK || secret == "" || strings.TrimSpace(a.body) != string(b) {
		t.Fatalf("a Lab token made: %d %s", a.status, noSecrets(a.body))
	}
	if a.header.Get("Cache-Control") != "no-store" {
		t.Errorf("the answer with the secret may be kept: Cache-Control %q", a.header.Get("Cache-Control"))
	}
	if a := wl.withLabToken(secret, "GET", "/api/auth"); a.status != http.StatusOK || !strings.Contains(a.body, `"login":"`+webLenderName+`"`) {
		t.Errorf("the new token: %d %s", a.status, a.body)
	}
	a = wl.fw.json(wl.lena, "GET", "/api/me/account", "")
	if strings.Contains(a.body, secret) || reLabToken.MatchString(a.body) {
		t.Error("the account shows the secret again")
	}
	if page := wl.account(wl.lena); page.Count != 1 || page.Tokens[0].Name != "laptop" || page.Tokens[0].Period != "90 days unused" ||
		page.Tokens[0].Expires != wl.s.now().Add(90*24*time.Hour).UTC().Format(pageDate) || page.Tokens[0].Never {
		t.Errorf("the account with the token: %+v", page.Tokens)
	}
	if strings.Contains(string(wl.onDisk()), secret) || strings.Contains(logs.String(), secret) || strings.Contains(wl.s.callers.rawForTest(t), secret) {
		t.Error("the secret is kept or logged")
	}

	// The periods and the name, as the page checks them.
	if a, s := wl.madeToken(wl.lena, "mcp", "never"); s == "" || !strings.Contains(a.body, `"expires":"never expires"`) {
		t.Errorf("a token that never expires: %d %s", a.status, noSecrets(a.body))
	}
	if a, s := wl.madeToken(wl.lena, "agent", "30"); s == "" || !strings.Contains(a.body, wl.s.now().Add(30*24*time.Hour).UTC().Format(pageDate)) {
		t.Errorf("a token of 30 days: %d %s", a.status, noSecrets(a.body))
	}
	if a := wl.fw.json(wl.lena, "POST", "/api/me/tokens", `{"name":"no period"}`); a.status != http.StatusOK || !strings.Contains(a.body, wl.s.now().Add(90*24*time.Hour).UTC().Format(pageDate)) {
		t.Errorf("a token with no period: %d %s", a.status, noSecrets(a.body))
	}
	wantSaid(t, "a name with a double quote", wl.fw.json(wl.lena, "POST", "/api/me/tokens", `{"name":"a \"quoted\" name"}`),
		"400 A Lab token's name is one line of up to 64 characters, without a double quote.")
	wantSaid(t, "a period of a week", wl.fw.json(wl.lena, "POST", "/api/me/tokens", `{"name":"weekly","period":"7"}`),
		"400 A Lab token lasts 30 days, 90 days or 1 year unused, or never expires.")
	if a := wl.fw.json(wl.lena, "POST", "/api/me/tokens", `{"name":"x","scope":"all"}`); a.status != http.StatusBadRequest {
		t.Errorf("a body with a member it does not take: %d %s", a.status, a.body)
	}
	for i := wl.account(wl.lena).Count; i < labTokenCap; i++ {
		if _, s := wl.madeToken(wl.lena, fmt.Sprintf("token %d", i), "90"); s == "" {
			t.Fatalf("token %d not made", i)
		}
	}
	wantSaid(t, "the 11th token", wl.fw.json(wl.lena, "POST", "/api/me/tokens", `{"name":"one too many"}`),
		fmt.Sprintf("409 You have %d Lab tokens, which is the most a person has. Revoke one first.", labTokenCap))
	if n := wl.count(`SELECT count(*) FROM lab_tokens WHERE account_id = ?`, webLenderID); n != labTokenCap {
		t.Errorf("%d tokens kept, want %d", n, labTokenCap)
	}

	// Revoked: asked twice, then it stops; another person's is not found.
	revoke := wl.tokenPath(webLenderID, "laptop", "revoke")
	wantSaid(t, "Revoke, asked", wl.fw.json(wl.lena, "POST", revoke, "{}"), `200 {"confirm":"Revoke “laptop”: whatever uses it stops now"}`)
	if a := wl.withLabToken(secret, "GET", "/api/auth"); a.status != http.StatusOK {
		t.Errorf("the token once Revoke was asked, not confirmed: %d", a.status)
	}
	wantSaid(t, "Revoke, confirmed", wl.fw.json(wl.lena, "POST", revoke, `{"confirm":true}`), `200 {"done":true}`)
	if a := wl.withLabToken(secret, "GET", "/api/auth"); a.status != http.StatusUnauthorized {
		t.Errorf("the revoked token: %d %s", a.status, a.body)
	}
	if n := wl.count(`SELECT count(*) FROM people_record WHERE what LIKE '%revoked their Lab token "laptop"%'`); n != 1 {
		t.Errorf("%d lines of the People record for the revoking", n)
	}
	wl.makeToken(wl.ravi, "ravi's")
	wantSaid(t, "Revoke of another person's token", wl.fw.json(wl.lena, "POST", wl.tokenPath(maintainerID, "ravi's", "revoke"), `{"confirm":true}`), "404 Not found.")

	// A Lab token reaches none of it.
	other, _ := wl.madeToken(wl.ravi, "ravi's other", "90")
	var made tokenMade
	json.Unmarshal([]byte(other.body), &made)
	for _, call := range [][2]string{{"GET", "/api/me/account"}, {"POST", "/api/me/tokens"}, {"POST", "/api/me/forget"}} {
		if a := wl.withLabToken(made.Secret, call[0], call[1]); a.status != http.StatusForbidden {
			t.Errorf("%s %s with a Lab token: %d %s", call[0], call[1], a.status, a.body)
		}
	}
}

// A token revoked as JSON stops on its next request and its open streams
// end; the person's other token and the session's own stream go on. Ravi,
// a Maintainer, is one the lab streams to.
func TestARevokedTokenStopsOnItsNextRequestAndItsStreamsEnd(t *testing.T) {
	wl := newWebLending(t)
	_, stolen := wl.madeToken(wl.ravi, "stolen", "90")
	_, kept := wl.madeToken(wl.ravi, "kept", "90")
	stolenStream, keptStream := wl.stream(stolen, nil), wl.stream(kept, nil)
	sessionStream := wl.streamOf(wl.fw.pass(wl.raviLater, "GET", "/api/stream"))
	wantSaid(t, "Revoke", wl.fw.json(wl.ravi, "POST", wl.tokenPath(maintainerID, "stolen", "revoke"), `{"confirm":true}`), `200 {"done":true}`)
	if !closes(stolenStream) {
		t.Error("the revoked token's stream stayed open")
	}
	if a := wl.withLabToken(stolen, "GET", "/api/devices"); a.status != http.StatusUnauthorized {
		t.Errorf("the revoked token's next request: %d", a.status)
	}
	if !open(keptStream) {
		t.Error("revoking one token ended another token's stream")
	}
	select {
	case <-sessionStream:
		t.Error("revoking a token ended the session's stream")
	case <-time.After(300 * time.Millisecond):
	}
	if a := wl.withLabToken(kept, "GET", "/api/devices"); a.status != http.StatusOK {
		t.Errorf("the person's other token: %d", a.status)
	}
}

// expireToken has the person's token named so lapse unused.
func (wl *webLending) expireToken(account int64, name string) {
	wl.t.Helper()
	if _, err := wl.s.store.db.Exec(`UPDATE lab_tokens SET expires = ? WHERE account_id = ? AND name = ?`, wl.s.now().Add(-time.Hour).UnixMicro(), account, name); err != nil {
		wl.t.Fatal(err)
	}
}

// tokenExpires is when the person's token named so expires, zero when it is
// gone.
func (wl *webLending) tokenExpires(account int64, name string) time.Time {
	wl.t.Helper()
	var at int64
	wl.s.store.db.QueryRow(`SELECT coalesce(expires, 0) FROM lab_tokens WHERE account_id = ? AND name = ?`, account, name).Scan(&at)
	if at == 0 {
		return time.Time{}
	}
	return time.UnixMicro(at)
}

// An expired token is renewed as JSON as on the page: for its period from
// now, the same secret working again; one not expired stays as it is, and
// another person's is not found.
func TestAnExpiredLabTokenIsRenewedAsJSON(t *testing.T) {
	wl := newWebLending(t)
	_, secret := wl.madeToken(wl.lena, "laptop", "30")
	wl.expireToken(webLenderID, "laptop")
	if page := wl.account(wl.lena); !page.Tokens[0].Expired {
		t.Errorf("the account with the expired token: %+v", page.Tokens)
	}
	if a := wl.withLabToken(secret, "GET", "/api/devices"); a.status == http.StatusOK {
		t.Error("the expired token still works")
	}
	wantSaid(t, "Renew", wl.fw.json(wl.lena, "POST", wl.tokenPath(webLenderID, "laptop", "renew"), ""), `200 {"done":true}`)
	if got, want := wl.tokenExpires(webLenderID, "laptop"), wl.s.now().Add(30*24*time.Hour); got.Unix() != want.Unix() {
		t.Errorf("the renewed token expires at %s, want %s", got, want)
	}
	if a := wl.withLabToken(secret, "GET", "/api/auth"); a.status != http.StatusOK {
		t.Errorf("the renewed token: %d %s", a.status, a.body)
	}
	if page := wl.account(wl.lena); page.Tokens[0].Expired {
		t.Errorf("the account with the renewed token: %+v", page.Tokens)
	}
	before := wl.tokenExpires(webLenderID, "laptop")
	wantSaid(t, "Renew of a token not expired", wl.fw.json(wl.lena, "POST", wl.tokenPath(webLenderID, "laptop", "renew"), ""), `200 {"done":true}`)
	if !wl.tokenExpires(webLenderID, "laptop").Equal(before) {
		t.Error("a token not expired was renewed")
	}
	wl.makeToken(wl.ravi, "ravi's")
	wl.expireToken(maintainerID, "ravi's")
	wantSaid(t, "Renew of another person's token", wl.fw.json(wl.lena, "POST", wl.tokenPath(maintainerID, "ravi's", "renew"), ""), "404 Not found.")
}

// No Lab token is made or renewed under a pass whose session has ended or
// been cut: a cut that lands once the request was let in, before the
// write, wins in the write's own transaction, and the web is told why in
// the form it acts on. A session ended before the request is refused at
// once.
func TestNoLabTokenIsMadeOrRenewedUnderASessionEndedOrCut(t *testing.T) {
	writes := []struct {
		name  string
		hook  *func()
		ready func(wl *webLending)
		write func(wl *webLending, session string) passAnswer
		done  func(wl *webLending) bool
	}{
		{"made", &beforeLabTokenMade, func(*webLending) {},
			func(wl *webLending, session string) passAnswer {
				a, _ := wl.madeToken(session, "kept past the cut", "90")
				return a
			},
			func(wl *webLending) bool {
				return wl.count(`SELECT count(*) FROM lab_tokens WHERE name = 'kept past the cut'`) != 0
			}},
		{"renewed", &beforeLabTokenRenewed, func(wl *webLending) {
			wl.madeToken(wl.lenaLater, "lapsed", "30")
			wl.expireToken(webLenderID, "lapsed")
		},
			func(wl *webLending, session string) passAnswer {
				return wl.fw.json(session, "POST", wl.tokenPath(webLenderID, "lapsed", "renew"), "")
			},
			func(wl *webLending) bool {
				return wl.tokenExpires(webLenderID, "lapsed").After(wl.s.now())
			}},
	}
	for _, w := range writes {
		t.Run(w.name+", the session ended before", func(t *testing.T) {
			wl := newWebLending(t)
			w.ready(wl)
			if a := wl.own("POST", "/api/web/sessions/ended", `{"session":"`+wl.lena+`"}`); a.status != http.StatusOK {
				t.Fatalf("the session's end: %d %s", a.status, a.body)
			}
			if a := w.write(wl, wl.lena); a.status != http.StatusUnauthorized || a.refused != "session" || w.done(wl) {
				t.Errorf("under the ended session: %d %q %s", a.status, a.refused, noSecrets(a.body))
			}
		})
		for _, c := range webCutCases {
			t.Run(w.name+", "+c.name, func(t *testing.T) {
				wl := newWebLending(t)
				w.ready(wl)
				session, later := wl.lena, wl.lenaLater
				began := wl.fw.sessions[session].began
				cutDone := make(chan passAnswer, 1)
				var once sync.Once
				*w.hook = func() {
					once.Do(func() {
						go func() { cutDone <- c.cut(wl, webLenderID, session, later) }()
						deadline := time.Now().Add(5 * time.Second)
						for {
							p, err := wl.s.person(webLenderID)
							counts, _ := wl.s.store.webSessionCounts(webLenderID, session, began)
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
				if w.done(wl) {
					t.Errorf("%s across the cut", w.name)
				}
				if reLabToken.MatchString(a.body) {
					t.Error("the answer carries a secret made across the cut")
				}
				if a.status != c.write || a.refused != c.pass {
					t.Errorf("the write: %d %q %s", a.status, a.refused, noSecrets(a.body))
				}
				if got := within(t, cutDone, "the cut"); got.status != c.ok {
					t.Errorf("the cut: %d %s", got.status, got.body)
				}
				if n := wl.count(`SELECT count(*) FROM people_record WHERE what LIKE '%kept past the cut%' OR what LIKE '%renewed the Lab token "lapsed"%'`); n != 0 {
					t.Errorf("the People record has %d lines for what was not done", n)
				}
			})
		}
	}
}

// Asking to be forgotten as JSON is recorded as the page records it: the
// day on the person's row and a line of the People record, once; asked
// again, it is refused with that day.
func TestTheForgottenRequestIsRecordedAsJSONAsOnThePage(t *testing.T) {
	wl := newWebLending(t)
	wantSaid(t, "Ask to be forgotten, asked", wl.fw.json(wl.lena, "POST", "/api/me/forget", "{}"), `200 {"confirm":"`+askToBeForgotten+`"}`)
	if asked, _ := wl.s.store.forgetAsked(webLenderID); !asked.IsZero() {
		t.Fatal("asking once, unconfirmed, recorded the request")
	}
	wantSaid(t, "Ask to be forgotten, confirmed", wl.fw.json(wl.lena, "POST", "/api/me/forget", `{"confirm":true}`), `200 {"done":true}`)
	if a := wl.fw.form(wl.ravi, "/me/forget", "sure", "yes"); a.status != http.StatusSeeOther {
		t.Fatalf("the page's form: %d %s", a.status, a.body)
	}
	asJSON, _ := wl.s.store.forgetAsked(webLenderID)
	onPage, _ := wl.s.store.forgetAsked(maintainerID)
	if asJSON.IsZero() || asJSON.Sub(onPage).Abs() > time.Minute {
		t.Errorf("asked as JSON at %s, on the page at %s", asJSON, onPage)
	}
	for _, who := range []string{webLenderName, "ravi"} {
		if n := wl.count(`SELECT count(*) FROM people_record WHERE what LIKE '%asked to be forgotten%' AND actor = ?`, who); n != 1 {
			t.Errorf("%d lines of the People record for @%s's request", n, who)
		}
	}
	day := asJSON.UTC().Format(pageDate)
	if page := wl.account(wl.lena); page.ForgetAsked != day || page.ForgetBy != asJSON.Add(forgetWithin).UTC().Format(pageDate) {
		t.Errorf("the account: asked %q, by %q", page.ForgetAsked, page.ForgetBy)
	}
	wantSaid(t, "asked again", wl.fw.json(wl.lena, "POST", "/api/me/forget", `{"confirm":true}`), "409 You asked already, on "+day+".")
	if n := wl.s.forgetRequestsWaiting(); n != 2 {
		t.Errorf("%d requests to be forgotten wait, want 2", n)
	}
}

// Signing one's Mac out, "Sign out everywhere" and End all access, as JSON:
// each asked twice, as on the page; the two cuts are told to the web in its
// cut list, and no cookie of labd's own is set.
func TestTheCutsOfOnesOwnAccountAnswerAsJSON(t *testing.T) {
	wl := newWebLending(t)
	wl.gh.AddUser(webLenderID, webLenderName)
	wl.mustMacSignIn("lenas-mac", webLenderID)
	id := wl.macSignIns(webLenderID)[0].ID
	if page := wl.account(wl.lena); len(page.Macs) != 1 || page.Macs[0].ID != id {
		t.Errorf("the account's Macs: %+v", page.Macs)
	}
	signOut := fmt.Sprintf("/api/me/macs/%d/sign-out", id)
	wantSaid(t, "Sign out a Mac, asked", wl.fw.json(wl.lena, "POST", signOut, "{}"), `200 {"confirm":"Sign out: this Mac's runs are Community runs from now on"}`)
	wantSaid(t, "Sign out a Mac, confirmed", wl.fw.json(wl.lena, "POST", signOut, `{"confirm":true}`), `200 {"done":true}`)
	if n := len(wl.macSignIns(webLenderID)); n != 0 {
		t.Errorf("%d Macs signed in after Sign out", n)
	}
	wantSaid(t, "Sign out a Mac not signed in", wl.fw.json(wl.lena, "POST", signOut, `{"confirm":true}`), "404 Not found.")

	_, secret := wl.madeToken(wl.lena, "laptop", "90")
	wantSaid(t, "Sign out everywhere, asked", wl.fw.json(wl.lena, "POST", "/api/me/sign-out-everywhere", "{}"), `200 {"confirm":"`+signOutEverywhereSentence+`"}`)
	if a := wl.fw.json(wl.lenaLater, "GET", "/api/auth", ""); a.status != http.StatusOK {
		t.Fatalf("a session once Sign out everywhere was asked, not confirmed: %d %q", a.status, a.refused)
	}
	a := wl.fw.json(wl.lena, "POST", "/api/me/sign-out-everywhere", `{"confirm":true}`)
	wantSaid(t, "Sign out everywhere, confirmed", a, `200 {"done":true}`)
	if c := a.header.Values("Set-Cookie"); len(c) != 0 {
		t.Errorf("the answer sets a cookie: %q", c)
	}
	if a := wl.fw.json(wl.lenaLater, "GET", "/api/auth", ""); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("another session after Sign out everywhere: %d %q", a.status, a.refused)
	}
	if a := wl.withLabToken(secret, "GET", "/api/auth"); a.status != http.StatusOK {
		t.Errorf("the Lab token after Sign out everywhere: %d", a.status)
	}
	cut := func() bool {
		for _, c := range wl.fw.cuts() {
			if c.Account == webLenderID && !c.Erase {
				return true
			}
		}
		return false
	}
	if !cut() {
		t.Error("the web's cut list has no cut of the person's sessions")
	}

	now := wl.fw.signedInAtWeb(webLenderID, webLenderName)
	wantSaid(t, "End all access, asked", wl.fw.json(now, "POST", "/api/me/end-all-access", "{}"), `200 {"confirm":"`+endAllSentence(1)+`"}`)
	wantSaid(t, "End all access, confirmed", wl.fw.json(now, "POST", "/api/me/end-all-access", `{"confirm":true}`), `200 {"done":true}`)
	if a := wl.withLabToken(secret, "GET", "/api/auth"); a.status != http.StatusUnauthorized {
		t.Errorf("the Lab token after End all access: %d", a.status)
	}
	if a := wl.fw.json(now, "GET", "/api/auth", ""); a.status != http.StatusUnauthorized || a.refused != "session" {
		t.Errorf("the session after End all access: %d %q", a.status, a.refused)
	}
}
