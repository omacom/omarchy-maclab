package server

import (
	"bufio"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/roles"
	"github.com/omacom/omarchy-maclab/internal/webpass"
)

// A Web pass over labd's listeners: the lab's web signs one for each call
// it makes for a signed-in person, on the web's socket.

// passLab is rolesLab served on its three listeners, with a file of the
// web's public keys that holds key.
type passLab struct {
	*signInLab
	on      *listening
	key     ed25519.PrivateKey
	keyFile string
}

func newKey(t *testing.T) ed25519.PrivateKey {
	t.Helper()
	_, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

func newPassLab(t *testing.T) *passLab {
	t.Helper()
	dir := shortDir(t)
	if err := os.Mkdir(filepath.Join(dir, "web"), 0o750); err != nil {
		t.Fatal(err)
	}
	pl := &passLab{key: newKey(t), keyFile: filepath.Join(dir, "web-pass.pub")}
	writeKeys(t, pl.keyFile, pl.key)
	pl.signInLab = rolesLab(t, func(c *Config) { c.WebPassKeys = pl.keyFile })
	pl.on = listenOn(t, pl.s, ListenConfig{Addr: "127.0.0.1:0", Socket: filepath.Join(dir, "labd.sock"), WebSocket: filepath.Join(dir, "web", "labd.sock")}, 3)
	return pl
}

// keys writes the file of the web's public keys: these, as the web's
// set-up writes it.
func (pl *passLab) keys(keys ...ed25519.PrivateKey) {
	pl.t.Helper()
	writeKeys(pl.t, pl.keyFile, keys...)
}

func writeKeys(t *testing.T, path string, keys ...ed25519.PrivateKey) {
	t.Helper()
	var b []byte
	for _, k := range keys {
		b = append(b, webpass.MarshalPublicKey(k.Public().(ed25519.PublicKey))...)
	}
	tmp := path + ".new"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(tmp, path); err != nil {
		t.Fatal(err)
	}
}

var passIDs atomic.Int64

func nextPassID() string { return "pass-" + strconv.FormatInt(passIDs.Add(1), 10) }

// testPass is a good pass of account's for one request, signed with key,
// in their session "session-of-<account>", begun as the pass was made: after
// the person's record; change makes it otherwise.
func testPass(key ed25519.PrivateKey, account int64, method, target string, change ...func(*webpass.Pass)) string {
	now := time.Now()
	p := webpass.Pass{ID: nextPassID(), Account: account, Session: "session-of-" + strconv.FormatInt(account, 10), SessionBegan: now,
		Method: method, Path: target, Made: now, Expires: now.Add(30 * time.Second)}
	for _, c := range change {
		c(&p)
	}
	return webpass.Mint(key, p)
}

func (pl *passLab) pass(account int64, method, target string, change ...func(*webpass.Pass)) string {
	return testPass(pl.key, account, method, target, change...)
}

// withPass asks labd as the lab's web does for account: on the web's
// socket, with a Web pass signed with key.
func (l *signInLab) withPass(key ed25519.PrivateKey, account int64, method, target, body string) *httptest.ResponseRecorder {
	l.t.Helper()
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	r = r.WithContext(onListener(r.Context(), webSocket))
	r.RemoteAddr = "@"
	r.Header.Set(webAddrHeader, "203.0.113.9")
	r.Header.Set("User-Agent", "lab-web/0 (test)")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set(webpass.Header, testPass(key, account, method, target))
	w := httptest.NewRecorder()
	l.h.ServeHTTP(w, r)
	return w
}

// passAnswer is what labd answered on a listener.
type passAnswer struct {
	status  int
	header  http.Header
	body    string
	refused string // X-Lab-Pass-Refused
}

// web sends a request on the web's socket, with pass when it is not "".
func (pl *passLab) web(method, target, pass, body string, hdr ...string) passAnswer {
	pl.t.Helper()
	return pl.send(pl.on.web, method, target, pass, body, hdr...)
}

func (pl *passLab) send(c *http.Client, method, target, pass, body string, hdr ...string) passAnswer {
	pl.t.Helper()
	req, err := http.NewRequest(method, "http://lab"+target, strings.NewReader(body))
	if err != nil {
		pl.t.Fatal(err)
	}
	if body == "" {
		req.Body = http.NoBody
	}
	req.Host = labHost
	req.Header.Set("User-Agent", "lab-web/0 (test)")
	req.Header.Set("X-Forwarded-Proto", "https")
	if pass != "" {
		req.Header.Set(webpass.Header, pass)
	}
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := c.Do(req)
	if err != nil {
		pl.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return passAnswer{resp.StatusCode, resp.Header, string(b), resp.Header.Get("X-Lab-Pass-Refused")}
}

// as asks on the web's socket with a fresh good pass of account's.
func (pl *passLab) as(account int64, method, target, body string, hdr ...string) passAnswer {
	pl.t.Helper()
	return pl.web(method, target, pl.pass(account, method, target), body, hdr...)
}

func kindOf(t *testing.T, body string) string {
	t.Helper()
	var who struct {
		Kind string `json:"kind"`
	}
	if err := json.Unmarshal([]byte(body), &who); err != nil {
		t.Fatalf("/api/auth: %v: %s", err, body)
	}
	return who.Kind
}

// A good pass gives its person what their browser session gives them: the
// same answer on every page and API route a browser reaches with no more
// than its path, for every kind of person.
func TestAGoodPassActsAsItsPerson(t *testing.T) {
	pl := newPassLab(t)
	owner, ravi := pl.signedIn(ownerID), pl.signedIn(maintainerID)
	grace, edith := pl.signedIn(graceID), pl.signedIn(edithID)
	ravi.did("/people/mark", "handle", "grace", "as", "m-team")
	linus := pl.signedIn(linusID)
	pl.lrMac("loaner", "j314s", func(d *api.Device) {
		lrVolunteers(api.AccessFull, time.Time{})(d)
		d.VolunteerID = linusID
	})
	var targets []string
	for _, p := range pageRoutes {
		if method, path, _ := strings.Cut(p.pattern, " "); method == "GET" && !strings.Contains(path, "{") && !strings.HasPrefix(path, "/test-only/") && !strings.HasSuffix(path, "/") {
			targets = append(targets, path)
		}
	}
	for _, rt := range pl.s.apiRoutes() {
		method, path, _ := strings.Cut(rt.pattern, " ")
		if method == "GET" && !strings.Contains(path, "{") && path != "/api/stream" && !strings.HasSuffix(path, "/") && !strings.Contains(path, "wait") {
			targets = append(targets, path)
		}
	}
	if len(targets) < 30 {
		t.Fatalf("only %d routes to ask", len(targets))
	}
	for _, c := range []struct {
		b    *browser
		id   int64
		kind string
	}{{owner, ownerID, "Admin"}, {ravi, maintainerID, "Maintainer"}, {grace, graceID, "M team member"}, {linus, linusID, "External volunteer"}, {edith, edithID, "Signed in, no role"}} {
		if got := kindOf(t, pl.as(c.id, "GET", "/api/auth", "").body); got != c.kind {
			t.Errorf("account %d's pass is asked as %q, want %q", c.id, got, c.kind)
		}
		for _, target := range targets {
			byBrowser := c.b.do("GET", target, "")
			byPass := pl.as(c.id, "GET", target, "")
			if byPass.status != byBrowser.Code {
				t.Errorf("%s, %s: %d with a pass, %d with a browser session: %s", target, c.kind, byPass.status, byBrowser.Code, refusalIn(byPass.body))
			}
		}
	}
	// A write: a Maintainer marks a person, with no CSRF token, which a
	// pass needs none of.
	if a := pl.as(maintainerID, "POST", "/people/mark", "handle=linus&as=m-team", "Content-Type", "application/x-www-form-urlencoded"); a.status != http.StatusSeeOther {
		t.Fatalf("a Maintainer's mark with a pass: %d %s", a.status, a.body)
	}
	if p, err := pl.s.person(linusID); err != nil || !p.MTeam {
		t.Errorf("the mark made with a pass did not hold: %+v %v", p, err)
	}
	byBrowser := edith.post("/people/mark", "handle", "owner", "as", "m-team")
	if a := pl.as(edithID, "POST", "/people/mark", "handle=owner&as=m-team", "Content-Type", "application/x-www-form-urlencoded"); a.status != byBrowser.Code || a.status == http.StatusSeeOther {
		t.Errorf("a person with no role marking someone: %d with a pass, %d with a browser", a.status, byBrowser.Code)
	}
}

// A pass counts on the web's socket alone. On the tunnel's socket and the
// loopback port its header means nothing: the caller is signed out.
func TestAPassMeansNothingOffTheWebsSocket(t *testing.T) {
	pl := newPassLab(t)
	pl.signedIn(maintainerID)
	// Signed out, /api/auth knows nobody (404) and /api/devices wants a
	// credential (401).
	for name, c := range map[string]*http.Client{"the tunnel's socket": pl.on.tunnel, "the loopback port": http.DefaultClient} {
		for target, want := range map[string]int{"/api/auth": 404, "/api/devices": 401} {
			host := pl.on.loopback
			if c != http.DefaultClient {
				host = "http://" + labHost
			}
			req, _ := http.NewRequest("GET", host+target, nil)
			req.Header.Set("User-Agent", "lab-web/0 (test)")
			if c != http.DefaultClient {
				req.Header.Set("X-Forwarded-Proto", "https")
			}
			req.Header.Set(webpass.Header, pl.pass(maintainerID, "GET", target))
			resp, err := c.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			b, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			if resp.StatusCode != want || resp.Header.Get("X-Lab-Pass-Refused") != "" {
				t.Errorf("a pass on %s, %s: %d %s %q, want %d as for nobody", name, target, resp.StatusCode, b, resp.Header.Get("X-Lab-Pass-Refused"), want)
			}
		}
	}
	if a := pl.web("GET", "/api/auth", "", ""); a.status != 404 {
		t.Errorf("no pass on the web's socket: /api/auth %d %s", a.status, a.body)
	}
}

// Every pass labd does not take is refused in one of three forms the web
// can act on: the pass itself (made again, it may pass), the session ended,
// or the person Blocked. A refused pass of the first form says nothing of
// why: what was wrong is in labd's log alone.
func TestEachBadPassIsRefused(t *testing.T) {
	pl := newPassLab(t)
	pl.signedIn(maintainerID)
	pl.signedIn(linusID)
	ravi := pl.signedIn(maintainerID)
	ravi.did("/people/"+strconv.Itoa(linusID)+"/block", "reason", "spam", "sure", "yes")
	const target = "/api/devices?state=ready"
	other := newKey(t)
	used := pl.pass(maintainerID, "GET", target)
	if a := pl.web("GET", target, used, ""); a.status != 200 {
		t.Fatalf("a good pass: %d %s", a.status, a.body)
	}
	pl.s.passes.mu.Lock()
	started := pl.s.passes.started
	pl.s.passes.mu.Unlock()
	signed := func(header string) string {
		now := time.Now()
		p := webpass.Mint(pl.key, webpass.Pass{ID: nextPassID(), Account: maintainerID, Session: "s", SessionBegan: now.Add(-time.Hour), Method: "GET", Path: target, Made: now, Expires: now.Add(30 * time.Second)})
		claims := strings.Split(p, ".")[1]
		raw, _ := base64.RawURLEncoding.DecodeString(claims)
		return webpass.Sign(pl.key, []byte(header), raw)
	}
	// Each from its own browser, so that the limiter's count of refused
	// credentials (TestRefusedPassesAreCountedUnderTheBrowsersAddress)
	// stays out of it.
	var said string
	for i, c := range []struct {
		name, pass, refused string
		status              int
	}{
		{"expired", pl.pass(maintainerID, "GET", target, func(p *webpass.Pass) {
			p.Made, p.Expires = time.Now().Add(-40*time.Second), time.Now().Add(-10*time.Second)
		}), "pass", 401},
		{"made before labd started", pl.pass(maintainerID, "GET", target, func(p *webpass.Pass) { p.Made = started.Add(-time.Second) }), "pass", 401},
		{"used twice", used, "pass", 401},
		{"signed by an unknown key", webpass.Mint(other, webpass.Pass{ID: nextPassID(), Account: maintainerID, Session: "s", Method: "GET", Path: target, Made: time.Now(), Expires: time.Now().Add(30 * time.Second)}), "pass", 401},
		{"another algorithm", signed(`{"alg":"HS256","typ":"` + webpass.Type + `"}`), "pass", 401},
		{"no algorithm", signed(`{"alg":"none","typ":"` + webpass.Type + `"}`), "pass", 401},
		{"another type", signed(`{"alg":"EdDSA","typ":"JWT"}`), "pass", 401},
		{"another method", pl.pass(maintainerID, "POST", target), "pass", 401},
		{"another path", pl.pass(maintainerID, "GET", "/api/jobs?state=ready"), "pass", 401},
		{"another query", pl.pass(maintainerID, "GET", "/api/devices?state=busy"), "pass", 401},
		{"the path without its query", pl.pass(maintainerID, "GET", "/api/devices"), "pass", 401},
		{"not a pass", "nonsense", "pass", 401},
		{"a Blocked person", pl.pass(linusID, "GET", target), "blocked", 403},
		{"a person the lab does not know", pl.pass(graceID, "GET", target), "session", 401},
	} {
		a := pl.web("GET", target, c.pass, "", webAddrHeader, fmt.Sprintf("198.51.100.%d", i+1))
		if a.status != c.status || a.refused != c.refused {
			t.Errorf("%s: %d %q %s, want %d %q", c.name, a.status, a.refused, a.body, c.status, c.refused)
		}
		if c.refused == "pass" {
			if said == "" {
				said = a.body
			} else if a.body != said {
				t.Errorf("%s: said %q where another bad pass said %q: a refusal tells a guesser nothing", c.name, a.body, said)
			}
		}
	}
	if !strings.Contains(said, "Web pass") {
		t.Errorf("a bad pass is refused with %q", said)
	}
	// A pass and a Lab token on one call: one credential is believed, so
	// neither is.
	if a := pl.web("GET", target, pl.pass(maintainerID, "GET", target), "", "Authorization", "Bearer lab_adm_secret", webAddrHeader, "198.51.100.99"); a.status != 401 || a.refused != "pass" {
		t.Errorf("a pass with a Lab token: %d %q", a.status, a.refused)
	}
}

// The key file holds the web's key, and its next one for a change of key:
// both sign passes; once one is taken out, its passes stop. With no file
// labd takes no pass and serves as before.
func TestBothKeysWorkAndARemovedOneStops(t *testing.T) {
	pl := newPassLab(t)
	pl.signedIn(maintainerID)
	next := newKey(t)
	signedBy := func(key ed25519.PrivateKey) int {
		now := time.Now()
		return pl.web("GET", "/api/devices", webpass.Mint(key, webpass.Pass{ID: nextPassID(), Account: maintainerID, Session: "s", SessionBegan: now, Method: "GET", Path: "/api/devices", Made: now, Expires: now.Add(30 * time.Second)}), "").status
	}
	if got := signedBy(next); got != 401 {
		t.Fatalf("a key not yet in the file: %d", got)
	}
	pl.keys(pl.key, next)
	if a, b := signedBy(pl.key), signedBy(next); a != 200 || b != 200 {
		t.Errorf("with both keys in the file: %d and %d", a, b)
	}
	pl.keys(next)
	if a, b := signedBy(pl.key), signedBy(next); a != 401 || b != 200 {
		t.Errorf("with the old key taken out: old %d, new %d", a, b)
	}
	if err := os.Remove(pl.keyFile); err != nil {
		t.Fatal(err)
	}
	if got := signedBy(next); got != 401 {
		t.Errorf("with no key file: %d", got)
	}
	if a := pl.web("GET", "/api/devices", "", "", "Authorization", "Bearer lab_adm_secret"); a.status != 200 {
		t.Errorf("a Lab token on the web's socket with no key file: %d %s", a.status, a.body)
	}
	// A file others can write is no key file.
	pl.keys(next)
	if err := os.Chmod(pl.keyFile, 0o622); err != nil {
		t.Fatal(err)
	}
	if got := signedBy(next); got != 401 {
		t.Errorf("a key file others can write: %d", got)
	}
}

// A person's open stream under a pass ends when their role changes, and
// when they are Blocked; another person's stays.
func TestAPassStreamEndsWhenItsPersonsRoleChangesOrTheyAreBlocked(t *testing.T) {
	pl := newPassLab(t)
	ravi := pl.signedIn(maintainerID)
	pl.signedIn(graceID)
	pl.signedIn(linusID)
	ravi.did("/people/mark", "handle", "grace", "as", "m-team")
	ravi.did("/people/mark", "handle", "linus", "as", "m-team")
	pl.signedIn(edithID)
	lent := func(name string, by int64) *dev {
		return pl.lrMac(name, "j314s", func(d *api.Device) {
			lrVolunteers(api.AccessFull, time.Time{})(d)
			d.VolunteerID = by
		})
	}
	edithsMac, gracesMac, ravisMac := lent("ediths", edithID), lent("graces", graceID), lent("ravis", maintainerID)
	open := func(account int64) (ended <-chan error) {
		t.Helper()
		req, _ := http.NewRequestWithContext(t.Context(), "GET", "http://lab/api/stream", nil)
		req.Header.Set("User-Agent", "lab-web/0 (test)")
		req.Header.Set(webpass.Header, pl.pass(account, "GET", "/api/stream"))
		resp, err := pl.on.web.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != 200 {
			t.Fatalf("the stream of %d: %d", account, resp.StatusCode)
		}
		rd := bufio.NewReader(resp.Body)
		if _, err := rd.ReadString('\n'); err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() {
			defer resp.Body.Close()
			_, err := io.Copy(io.Discard, rd)
			done <- err
		}()
		return done
	}
	endsSoon := func(what string, ended <-chan error) {
		t.Helper()
		select {
		case <-ended:
		case <-time.After(5 * time.Second):
			t.Errorf("the stream did not end when %s", what)
		}
	}
	staysOpen := func(what string, ended <-chan error) {
		t.Helper()
		select {
		case err := <-ended:
			t.Errorf("another person's stream ended when %s: %v", what, err)
		case <-time.After(200 * time.Millisecond):
		}
	}
	grace, linus := open(graceID), open(linusID)
	ravi.did("/people/"+strconv.Itoa(graceID)+"/m-team/remove", "sure", "yes")
	endsSoon("grace lost the M team's mark", grace)
	staysOpen("grace lost the M team's mark", linus)
	ravi.did("/people/"+strconv.Itoa(linusID)+"/block", "reason", "spam", "sure", "yes")
	endsSoon("linus was Blocked", linus)
	// An External volunteer is one while a Mac of theirs is in the lab:
	// their stream ends when the last leaves it (lab-agent uninstall) or its
	// enrollment ends. A Maintainer who lends one stays a Maintainer, and
	// their stream stays open.
	edith, grace, ravi2 := open(edithID), open(graceID), open(maintainerID)
	if _, err := pl.s.leave(edithsMac, "lab-agent uninstall"); err != nil {
		t.Fatal(err)
	}
	endsSoon("edith's last Mac left the lab, and with it her External volunteer's role", edith)
	staysOpen("edith's last Mac left the lab", grace)
	by := leaving{how: leftByMaintainer, by: Person{AccountID: maintainerID, Handle: "ravi", Maintainer: true}}
	if err := pl.s.endEnrollment(gracesMac, by); err != nil {
		t.Fatal(err)
	}
	endsSoon("grace's last Mac's enrollment ended, and with it her External volunteer's role", grace)
	if err := pl.s.endEnrollment(ravisMac, by); err != nil {
		t.Fatal(err)
	}
	staysOpen("ravi's own Mac's enrollment ended, and he is a Maintainer still", ravi2)
}

// Lab tokens are taken as before on both sockets, a pass beside one on the
// tunnel's socket changes nothing, and a Mac's and the Builder's own
// credentials are theirs alone.
func TestLabTokensAndMacsAreUntouchedOnBothSockets(t *testing.T) {
	pl := newPassLab(t)
	pl.lrMac("m1-pro", "j316s", nil)
	testBuilder(t, pl.s)
	checkin, _ := json.Marshal(api.Checkin{BootID: "boot-1", Kernel: lrKnownGood})
	for name, c := range map[string]*http.Client{"the tunnel's socket": pl.on.tunnel, "the web's socket": pl.on.web} {
		for _, pass := range []string{"", "anything"} {
			if c == pl.on.web && pass != "" {
				continue
			}
			a := pl.send(c, "GET", "/api/auth", pass, "", "Authorization", "Bearer lab_adm_secret")
			if a.status != 200 || kindOf(t, a.body) != "Maintainer" {
				t.Errorf("a Lab token on %s (pass %q): %d %s", name, pass, a.status, a.body)
			}
		}
		if a := pl.send(c, "POST", "/api/agent/checkin", "", `{}`, "Authorization", "Bearer dev_nothing", "Content-Type", "application/json"); a.status != 401 && a.status != 403 {
			t.Errorf("a Mac's made-up credential on %s: %d %s", name, a.status, a.body)
		}
		if a := pl.send(c, "POST", "/api/builder/poll", "", `{}`, "Authorization", "Bearer bldr_nothing", "Content-Type", "application/json"); a.status != 401 {
			t.Errorf("a Builder's made-up token on %s: %d %s", name, a.status, a.body)
		}
		if a := pl.send(c, "POST", "/api/agent/checkin", "", string(checkin), "Authorization", "Bearer dev_m1-pro", "Content-Type", "application/json"); a.status != 200 {
			t.Errorf("the Mac's own secret on %s: %d %s", name, a.status, a.body)
		}
		if a := pl.send(c, "GET", "/api/builder/self", "", "", "Authorization", "Bearer bld"); a.status != 200 {
			t.Errorf("the Builder's own token on %s: %d %s", name, a.status, a.body)
		}
	}
}

// Every request under a pass is in the caller log with the web's session
// it was made in.
func TestTheCallerLogNamesThePassSession(t *testing.T) {
	pl := newPassLab(t)
	pl.signedIn(maintainerID)
	pl.s.callers.clearForTest(t)
	if a := pl.as(maintainerID, "GET", "/api/devices", ""); a.status != 200 {
		t.Fatalf("%d %s", a.status, a.body)
	}
	if a := pl.as(maintainerID, "POST", "/api/devices/none/lease", `{}`, "Content-Type", "application/json"); a.status == 200 {
		t.Fatalf("a Lease on no Mac: %d", a.status)
	}
	lines := pl.s.callers.linesForTest(t)
	if len(lines) != 2 {
		t.Fatalf("%d lines: %+v", len(lines), lines)
	}
	for _, l := range lines {
		if l.Session != "session-of-"+strconv.Itoa(maintainerID) || l.Who != "person:ravi" {
			t.Errorf("%s %s: who %q, session %q", l.Method, l.Path, l.Who, l.Session)
		}
	}
	raw := pl.s.callers.rawForTest(t)
	if strings.Contains(raw, "eyJ") {
		t.Error("a pass is in the caller log")
	}
}

// A write's body under a pass is read only while its person is as the pass
// let them in: Blocked on the way, what they sent is not done.
func TestAPassWriteCutOnItsWayIsNotDone(t *testing.T) {
	pl := newPassLab(t)
	ravi := pl.signedIn(maintainerID)
	pl.signedIn(graceID)
	ravi.did("/people/mark", "handle", "grace", "as", "m-team")
	pr, pw := io.Pipe()
	req, _ := http.NewRequestWithContext(context.Background(), "POST", "http://lab/api/jobs", pr)
	req.Header.Set(webpass.Header, pl.pass(graceID, "POST", "/api/jobs"))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "lab-web/0 (test)")
	got := make(chan *http.Response, 1)
	go func() {
		resp, err := pl.on.web.Do(req)
		if err != nil {
			t.Error(err)
		}
		got <- resp
	}()
	fmt.Fprint(pw, `{"device":`)
	time.Sleep(100 * time.Millisecond)
	ravi.did("/people/"+strconv.Itoa(graceID)+"/block", "reason", "spam", "sure", "yes")
	fmt.Fprint(pw, `"none"}`)
	pw.Close()
	resp := <-got
	if resp == nil {
		return
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden || !strings.Contains(string(b), blockedSentence) || resp.Header.Get("X-Lab-Pass-Refused") != "blocked" {
		t.Errorf("a body cut by a Block: %d %q %s", resp.StatusCode, resp.Header.Get("X-Lab-Pass-Refused"), b)
	}
}

// A refused pass is a refused credential: counted against the browser's
// address the web names, and past the limit answered 429, while a good
// pass from that address still passes.
func TestRefusedPassesAreCountedUnderTheBrowsersAddress(t *testing.T) {
	pl := newPassLab(t)
	pl.signedIn(maintainerID)
	const browser = "198.51.100.7"
	pl.s.callers.clearForTest(t)
	for i := range 10 {
		if a := pl.web("GET", "/api/devices", "nonsense", "", webAddrHeader, browser); a.status != 401 || a.refused != "pass" {
			t.Fatalf("bad pass %d: %d %q", i+1, a.status, a.refused)
		}
	}
	if a := pl.web("GET", "/api/devices", "nonsense", "", webAddrHeader, browser); a.status != http.StatusTooManyRequests || a.refused != "" {
		t.Errorf("the 11th bad pass: %d %q %s", a.status, a.refused, a.body)
	}
	if a := pl.web("GET", "/api/devices", pl.pass(maintainerID, "GET", "/api/devices"), "", webAddrHeader, browser); a.status != 200 {
		t.Errorf("a good pass from that address: %d %s", a.status, a.body)
	}
	refused := 0
	for _, l := range pl.s.callers.linesForTest(t) {
		if l.Refused {
			refused++
			if l.Addr != browser {
				t.Errorf("a refused pass is logged under %q", l.Addr)
			}
		}
	}
	if refused != 11 {
		t.Errorf("%d lines marked refused, want 11", refused)
	}
}

// A lender's open requests end when their role goes with the Mac, and only
// then: a Maintainer's Lab-token stream stays open as their own Mac
// leaves. When labd cannot read their role before or after, it ends them:
// a person who may have lost a role keeps no access on the strength of it.
func TestALendersRequestsEndOnlyWithTheirRole(t *testing.T) {
	pl := newPassLab(t)
	ada := testAccount(harnessMaintainer)
	open := func() <-chan error {
		t.Helper()
		req, _ := http.NewRequestWithContext(t.Context(), "GET", "http://lab/api/stream", nil)
		req.Host = labHost
		req.Header.Set("User-Agent", "lab-web/0 (test)")
		req.Header.Set("X-Forwarded-Proto", "https")
		req.Header.Set("Authorization", "Bearer lab_adm_secret")
		resp, err := pl.on.tunnel.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != 200 {
			t.Fatalf("ada's stream: %d", resp.StatusCode)
		}
		done := make(chan error, 1)
		go func() {
			defer resp.Body.Close()
			_, err := io.Copy(io.Discard, resp.Body)
			done <- err
		}()
		return done
	}
	ended := func(ch <-chan error) bool {
		select {
		case <-ch:
			return true
		case <-time.After(time.Second):
			return false
		}
	}
	lent := func(name string) *dev {
		return pl.lrMac(name, "j314s", func(d *api.Device) {
			lrVolunteers(api.AccessFull, time.Time{})(d)
			d.VolunteerID = ada
		})
	}
	unreadable := func(do func()) {
		t.Helper()
		if _, err := pl.s.store.db.Exec(`ALTER TABLE people RENAME TO people_away`); err != nil {
			t.Fatal(err)
		}
		do()
		if _, err := pl.s.store.db.Exec(`ALTER TABLE people_away RENAME TO people`); err != nil {
			t.Fatal(err)
		}
	}
	first, second, third := lent("adas-1"), lent("adas-2"), lent("adas-3")
	if was := pl.s.lenderOf(first); was.err != nil || was.role != roles.Maintainer {
		t.Fatalf("ada lends as %+v", was)
	}

	stream := open()
	if err := pl.s.endEnrollment(first, leaving{how: leftByMaintainer, by: Person{AccountID: ada, Handle: harnessMaintainer, Maintainer: true}}); err != nil {
		t.Fatal(err)
	}
	if ended(stream) {
		t.Error("a Maintainer's Lab-token stream ended as a Mac she lends left, and her role stayed")
	}

	stream = open()
	was := pl.s.lenderOf(second)
	unreadable(func() { pl.s.lenderAfter(was) })
	if !ended(stream) {
		t.Error("her stream stayed open when labd could not read her role after the Mac left")
	}

	stream = open()
	unreadable(func() { was = pl.s.lenderOf(third) })
	pl.s.lenderAfter(was)
	if !ended(stream) {
		t.Error("her stream stayed open when labd could not read her role before the Mac left")
	}
}

// A person a pass names meets the Lease rule as their browser session does:
// may is asked of them, they act on a Mac under their own Lease, and Admin
// alone acts on a free one, never under another person's Lease.
func TestAPassMeetsTheLeaseRuleAsABrowserDoes(t *testing.T) {
	pl := newPassLab(t)
	pl.lrMac("m1-pro", "j316s", nil)
	ravi, owner := pl.signedIn(maintainerID), pl.signedIn(ownerID)
	var asked sync.Map
	hear := func(who actor, _ *dev, _ act) { asked.Store(who.AccountID, true) }
	pl.s.asked.Store(&hear)
	job := func(holder string) string {
		b, _ := json.Marshal(api.JobSpec{Device: "m1-pro", Holder: holder, Baseline: true})
		return string(b)
	}
	both := func(what string, b *browser, account int64, want int) {
		t.Helper()
		if w := pl.withPass(pl.key, account, "POST", "/api/jobs", job("web")); w.Code != want {
			t.Errorf("%s, with a pass: %d %s, want %d", what, w.Code, w.Body, want)
		}
		if w := b.write("POST", "/api/jobs", job("web"), "Content-Type", "application/json"); w.Code != want {
			t.Errorf("%s, with a browser session: %d %s, want %d", what, w.Code, w.Body, want)
		}
	}
	both("a Maintainer's job on a free Mac", ravi, maintainerID, http.StatusForbidden)
	both("Admin's job on a free Mac", owner, ownerID, http.StatusOK)
	for _, id := range []int64{maintainerID, ownerID} {
		if _, ok := asked.Load(id); !ok {
			t.Errorf("may was not asked of account %d", id)
		}
	}
	lease, _ := json.Marshal(api.LeaseRequest{Holder: "ravi@web"})
	if w := pl.withPass(pl.key, maintainerID, "POST", "/api/devices/m1-pro/lease", string(lease)); w.Code != http.StatusOK {
		t.Fatalf("a Maintainer's Lease, with a pass: %d %s", w.Code, w.Body)
	}
	both("the Lease holder's job", ravi, maintainerID, http.StatusOK)
	both("Admin's job under another person's Lease", owner, ownerID, http.StatusConflict)
}
