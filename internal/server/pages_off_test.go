package server

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func TestLabdServesNoPageButTheDeletionOnes(t *testing.T) {
	l := newDeletionLab(t, func(c *Config) {
		c.GitHub = &GitHubApp{ClientID: "the-client-id", ClientSecret: "the-client-secret", APIURL: "http://127.0.0.1:1"}
	})
	id, token, link := l.upload("m2-max-image2")
	otherID, otherToken, _ := l.upload("m2-max-image2-awkward-kernel")

	for _, target := range []string{"/", "/macs", "/macs/m1-pro", "/jobs", "/people", "/me", "/status", "/terms", "/reports", "/reports/" + id,
		"/lend", "/my-macs", "/sign-in", "/sign-in?return=/me", "/sign-in/mac/abc", "/auth/github/callback?code=x&state=y",
		"/assets/app.css", "/robots.txt", "/a-made-up-page"} {
		w := l.ask("GET", target, "")
		// A report's address still takes the deletion as the old page sent
		// it, and nothing else.
		notServed := w.code == http.StatusNotFound || (target == "/reports/"+id && w.code == http.StatusMethodNotAllowed)
		if !notServed || isPage(w.body) {
			t.Errorf("GET %s: %d %q", target, w.code, w.body)
		}
	}
	for _, target := range []string{"/sign-out", "/people/mark", "/me/tokens", "/reports/" + id + "/hide"} {
		w := l.ask("POST", target, "", "Content-Type", "application/x-www-form-urlencoded", "Origin", "https://"+labHost)
		if w.code != http.StatusNotFound || isPage(w.body) {
			t.Errorf("POST %s: %d %q", target, w.code, w.body)
		}
	}
	for target, want := range map[string]int{"/healthz": 200, "/install": 200, "/install/lab": 200, "/api/v1/reports.json": 200} {
		if w := l.ask("GET", target, ""); w.code != want {
			t.Errorf("GET %s: %d, want %d", target, w.code, want)
		}
	}

	page := l.ask("GET", link, "")
	if page.code != http.StatusOK || !strings.Contains(page.body, "<h1>Delete this report?</h1>") {
		t.Fatalf("the deletion link: %d %s", page.code, page.body)
	}
	if done := l.ask("POST", "/reports/"+id+"/deletion", secretForm(token), asTheForm...); done.code != http.StatusOK || !strings.Contains(done.body, "<h1>Report deleted</h1>") {
		t.Fatalf("the deletion: %d %s", done.code, done.body)
	}
	old := url.Values{"token": {otherToken}, "_method": {"delete"}}.Encode()
	if done := l.ask("POST", "/reports/"+otherID, old, asTheForm...); done.code != http.StatusOK || !strings.Contains(done.body, "<h1>Report deleted</h1>") {
		t.Fatalf("the deletion as the old page sent it,: %d %s", done.code, done.body)
	}
	if n := l.lab.stored(); n != 0 {
		t.Fatalf("%d reports left after both deletions", n)
	}
}

func isPage(body string) bool {
	head := strings.ToLower(body[:min(len(body), 512)])
	return strings.Contains(head, "<!doctype") || strings.Contains(head, "<html") || strings.Contains(head, "<body")
}

// Restart against the same database, with a signed-in browser and a Lab
// token issued before the switch. A Web pass still works, a cookie cannot sign in.
func TestSwitchLeavesLabTokensAndRefusesOldBrowserSessions(t *testing.T) {
	l := newSignInLab(t, func(c *Config) { c.Alias = aliasHost })
	b := l.browser()
	b.mustSignIn(ownerID)
	token := b.labToken()
	l.addMac("study", 0)
	testBuilder(t, l.s)
	check := func() {
		t.Helper()
		if me := meOf(t, b.do("GET", "/api/me", "")); !me.SignedIn {
			t.Errorf("Web pass signed in %v", me.SignedIn)
		}
		if me := meOf(t, l.meWith(token)); !me.SignedIn || me.Person == nil || me.Person.AccountID != ownerID {
			t.Error("lost the owner's Lab token")
		}
		// lab status and its MCP tool both ask for the devices.
		for path, secret := range map[string]string{"/api/devices": token, "/api/agent/enrollment": "dev_study", "/api/builder/self": "bld"} {
			if w := l.withToken(secret, "GET", path, ""); w.Code != http.StatusOK {
				t.Errorf("%s: %d", path, w.Code)
			}
		}
		for path, want := range map[string]int{"/api/devices": 421, "/sign-in": 308} {
			if w := edgeAt(l.h, "GET", aliasHost, path, viaProxy, fromIngress); w.Code != want {
				t.Errorf("Alias %s: %d, want %d", path, w.Code, want)
			}
		}
	}
	check()
	// Reproduce the data left by the last release that took browser cookies.
	if _, err := l.s.store.db.Exec(`DELETE FROM retired_sessions;
 INSERT INTO browser_sessions(hash,account_id,created,last_used) VALUES ('obsolete',1,1,1)`); err != nil {
		t.Fatal(err)
	}
	cfg := l.s.cfg
	stopLabd(t, l.s)
	l.s = labServer(t, labAddress, func(c *Config) { *c = cfg })
	l.h = l.s.Handler()
	if l.count("SELECT count(*) FROM browser_sessions") != 0 || l.count("SELECT count(*) FROM retired_sessions") != 1 {
		t.Fatal("the old sessions were not retired")
	}
	check()
	if meOf(t, l.browser().do("GET", "/api/me", "", "Cookie", "__Host-lab_session=obsolete")).SignedIn {
		t.Error("retired cookie signed in")
	}
}
