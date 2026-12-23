package server

import (
	"bufio"
	"crypto/ed25519"
	"encoding/json"
	"fmt"
	"github.com/omacom/omarchy-maclab/internal/webpass"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/agent"
	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/githubtest"
)

// signInLab is a labd at the Lab address, behind the tunnel, whose GitHub is
// the fake. Account 1 is the Admin its configuration names.
type signInLab struct {
	t          *testing.T
	s          *Server
	h          http.Handler
	gh         *githubtest.Server
	clock      *agent.FakeClock
	dir        string
	lendProofs map[string]*api.SignInProof
	// webKey signs the Web passes of the people signed in through the
	// lab's web, webSessions counts their sessions.
	webKey      ed25519.PrivateKey
	webSessions int
}

const ownerID = 1

func newSignInLab(t *testing.T, config func(*Config)) *signInLab {
	t.Helper()
	l := &signInLab{t: t, gh: githubtest.New("the-client-id", "the-client-secret"), clock: agent.NewFakeClock(time.Date(2026, time.November, 14, 12, 0, 0, 0, time.UTC))}
	fake := httptest.NewServer(l.gh)
	t.Cleanup(fake.Close)
	l.gh.AddUser(ownerID, "owner")
	l.s = labServer(t, labAddress, func(c *Config) {
		l.dir = c.DataDir
		c.Clock = l.clock
		c.GitHub = &GitHubApp{ClientID: l.gh.ClientID, ClientSecret: l.gh.ClientSecret, APIURL: fake.URL}
		c.Admins = []int64{ownerID}
		if config != nil {
			config(c)
		}
		l.webKey = webKeyFor(t, c)
	})
	l.h = l.s.Handler()
	l.offAtLabd()
	return l
}

// browser asks anonymously or with a Web pass.
type browser struct {
	l *signInLab
	// web is the session of the lab's web this browser is signed in with,
	// nil for none.
	web *webBrowser
}

func (l *signInLab) browser() *browser { return &browser{l: l} }

// do asks labd through the tunnel, by the Lab address; for a person signed
// in through the lab's web, as the web does (webBrowser.do).
func (b *browser) do(method, target, body string, hdr ...string) *httptest.ResponseRecorder {
	b.l.t.Helper()
	if b.web != nil {
		return b.web.do(b.l, method, target, strings.NewReader(body), hdr...)
	}
	r := httptest.NewRequest(method, "http://"+labHost+target, strings.NewReader(body))
	r = r.WithContext(onTunnel(r.Context()))
	r.RemoteAddr = "@"
	r.Header.Set("X-Forwarded-Proto", "https")
	r.Header.Set("CF-Connecting-IP", "203.0.113.9")
	r.Header.Set("User-Agent", "TestBrowser/9.75")
	for i := 0; i+1 < len(hdr); i += 2 {
		r.Header.Set(hdr[i], hdr[i+1])
	}
	w := httptest.NewRecorder()
	b.l.h.ServeHTTP(w, r)
	return w
}

func (b *browser) write(method, target, body string, hdr ...string) *httptest.ResponseRecorder {
	return b.do(method, target, body, hdr...)
}
func (b *browser) mustSignIn(id int64) { b.web = b.l.signInAtWeb(id) }
func (b *browser) signIn(id int64, _ string) *httptest.ResponseRecorder {
	l := b.l
	now := time.Now()
	own := webpass.Mint(l.webKey, webpass.Pass{Own: true, ID: nextPassID(), Method: "POST", Path: "/api/web/sign-in", Made: now, Expires: now.Add(30 * time.Second)})
	w := httptest.NewRecorder()
	l.h.ServeHTTP(w, l.webAsk("POST", "/api/web/sign-in", strings.NewReader(fmt.Sprintf(`{"account":%d,"handle":%q}`, id, l.gh.Login(id))), own, "Content-Type", "application/json"))
	return w
}

// whoami is what labd says of the browser on /api/auth.
func (b *browser) whoami() (out struct {
	Login     string `json:"login"`
	Kind      string `json:"kind"`
	AccountID int64  `json:"account_id"`
}) {
	json.Unmarshal(b.do("GET", "/api/auth", "").Body.Bytes(), &out)
	return out
}

// onDisk is every byte labd.db holds, its write-ahead log included.
func (l *signInLab) onDisk() []byte {
	l.t.Helper()
	var all []byte
	for _, name := range []string{"labd.db", "labd.db-wal", "reports.db", "reports.db-wal"} {
		b, err := os.ReadFile(filepath.Join(l.dir, name))
		if err != nil && !os.IsNotExist(err) {
			l.t.Fatal(err)
		}
		all = append(all, b...)
	}
	return all
}

func (l *signInLab) columns(table string) []string {
	l.t.Helper()
	rows, err := l.s.store.db.Query(`SELECT name FROM pragma_table_info(?) ORDER BY name`, table)
	if err != nil {
		l.t.Fatal(err)
	}
	defer rows.Close()
	var cols []string
	for rows.Next() {
		var c string
		rows.Scan(&c)
		cols = append(cols, c)
	}
	return cols
}

func (l *signInLab) count(query string, args ...any) (n int) {
	l.t.Helper()
	if err := l.s.store.db.QueryRow(query, args...).Scan(&n); err != nil {
		l.t.Fatal(err)
	}
	return n
}

// Sign-in makes a Person kept by GitHub's account id: a renamed handle is
// the same person. labd asks GitHub for no scope and keeps nothing GitHub
// says of the person but the id and the handle, and not GitHub's token.
func TestSignInFilesAreReadAsTheSpecSaysSecretsAre(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string, mode os.FileMode) {
		t.Helper()
		p := filepath.Join(dir, name)
		os.Remove(p)
		if err := os.WriteFile(p, []byte(content), mode); err != nil {
			t.Fatal(err)
		}
		os.Chmod(p, mode)
	}
	if app, admins, err := ReadSignIn("", ""); app != nil || admins != nil || err != nil {
		t.Errorf("no folder: %v %v %v", app, admins, err)
	}
	for _, d := range []string{dir, filepath.Join(dir, "not-made-yet")} {
		if app, admins, err := ReadSignIn(d, ""); app != nil || admins != nil || err != nil {
			t.Errorf("a folder without the files: %v %v %v, want sign-in off", app, admins, err)
		}
	}
	write("admins", "# the owner\n 4711 \n\n12\n", 0o644)
	if app, admins, err := ReadSignIn(dir, ""); app != nil || err != nil || !slices.Equal(admins, []int64{4711, 12}) {
		t.Errorf("admins alone: %v %v %v", app, admins, err)
	}
	write("github-client-id", "Iv1.abc\n", 0o644)
	if _, _, err := ReadSignIn(dir, ""); err == nil || !strings.Contains(err.Error(), "github-client-secret") {
		t.Errorf("a client id without its secret: %v", err)
	}
	write("github-client-secret", " s3cret\n", 0o644)
	if _, _, err := ReadSignIn(dir, ""); err == nil || !strings.Contains(err.Error(), "chmod 600") || strings.Contains(err.Error(), "s3cret") {
		t.Errorf("a secret others can read: %v", err)
	}
	write("github-client-secret", " s3cret\n", 0o600)
	app, _, err := ReadSignIn(dir, "")
	if err != nil || app == nil || app.ClientID != "Iv1.abc" || app.ClientSecret != "s3cret" || app.APIURL != "https://api.github.com" {
		t.Errorf("the app: %+v %v", app, err)
	}
	for _, bad := range []string{"0\n", "-4\n", "owner\n", "12 13\n", "1.5\n"} {
		write("admins", bad, 0o644)
		if _, _, err := ReadSignIn(dir, ""); err == nil || !strings.Contains(err.Error(), "admins") {
			t.Errorf("admins holding %q: %v", bad, err)
		}
	}
	write("admins", "4711\n", 0o644)

	// Another GitHub is for a lab under development: a loopback address only.
	app, _, err = ReadSignIn(dir, "http://127.0.0.1:7791/")
	if err != nil || app.APIURL != "http://127.0.0.1:7791" {
		t.Errorf("a GitHub stand-in on loopback: %+v %v", app, err)
	}
	for _, bad := range []string{"https://github.example", "http://192.168.1.20:7791", "http://lab.omarchy-mac.org", "127.0.0.1:7791", "http://127.0.0.1:7791/x?y"} {
		if _, _, err := ReadSignIn(dir, bad); err == nil {
			t.Errorf("--github-url %s was taken", bad)
		}
	}
}

func sendHeld(t *testing.T, h http.Handler, target string, hdr map[string]string, body string, length int, gap time.Duration) (answer string, took time.Duration) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r = r.WithContext(onTunnel(r.Context()))
		r.RemoteAddr = "@"
		h.ServeHTTP(w, r)
	}))
	defer srv.Close()
	c, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	head := fmt.Sprintf("POST %s HTTP/1.1\r\nHost: %s\r\nX-Forwarded-Proto: https\r\nCF-Connecting-IP: 203.0.113.9\r\nUser-Agent: TestBrowser/9.75\r\nOrigin: %s\r\nContent-Length: %d\r\n", target, labHost, labAddress, length)
	for name, value := range hdr {
		head += name + ": " + value + "\r\n"
	}
	start := time.Now()
	first, rest := body, ""
	if gap > 0 {
		first, rest = body[:min(len(body), 16)], body[min(len(body), 16):]
	}
	if _, err := io.WriteString(c, head+"\r\n"+first); err != nil {
		t.Fatal(err)
	}
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		for i := range len(rest) {
			select {
			case <-stop:
				return
			case <-time.After(gap):
			}
			if _, err := c.Write([]byte{rest[i]}); err != nil {
				return
			}
		}
	}()
	c.SetReadDeadline(time.Now().Add(10 * time.Second))
	answer, _ = bufio.NewReader(c).ReadString('\n')
	return answer, time.Since(start)
}

// A cookie that names no session leaves its body unread, and the body may
// not hold the connection either: Go's server drains a small unread body
// after the answer, and that drain meets the read deadline every body has
// from its start.
func TestASlowReportDeletionFormIsCutOff(t *testing.T) {
	old := formWait
	formWait = 300 * time.Millisecond
	defer func() { formWait = old }()
	l := rolesLab(t, nil)
	form := "_method=delete&token=" + strings.Repeat("a", 2000)
	answer, took := sendHeld(t, l.h, "/reports/8c1f02ab", map[string]string{"Content-Type": formType}, form, len(form), 20*time.Millisecond)
	if took > 3*time.Second || answer == "" {
		t.Errorf("a slow deletion form held the connection %s, answered %q", took, answer)
	}
}

func decodeAnswer(t *testing.T, body string, into any) {
	t.Helper()
	if err := json.Unmarshal([]byte(body), into); err != nil {
		t.Fatalf("%v: %s", err, body)
	}
}

func TestARoleChangeTakesEffectOnTheNextRequest(t *testing.T) {
	l := newSignInLab(t, nil)
	l.gh.AddUser(8, "grace")
	b := l.browser()
	b.mustSignIn(8)
	if w := b.do("GET", "/api/devices", ""); w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), "@grace") {
		t.Fatalf("a signed-in person with no role on a Maintainer's route: %d %s", w.Code, w.Body)
	}
	if err := l.s.setMaintainer(8, true); err != nil {
		t.Fatal(err)
	}
	if w := b.do("GET", "/api/devices", ""); w.Code != http.StatusOK {
		t.Fatalf("made a Maintainer, the next request: %d %s", w.Code, w.Body)
	}
	if me := b.whoami(); me.Kind != "Maintainer" {
		t.Errorf("a Maintainer reads as %+v", me)
	}
	if w := b.write("POST", "/api/builders", `{"name":"new"}`); w.Code != http.StatusOK {
		t.Errorf("a Maintainer's write with a Web pass: %d %s", w.Code, w.Body)
	}

	// An open stream ends with the role.
	ended := b.stream()
	if err := l.s.setMaintainer(8, false); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ended:
	case <-time.After(10 * time.Second):
		t.Error("the stream stayed open after the role went")
	}
	if w := b.do("GET", "/api/devices", ""); w.Code != http.StatusForbidden {
		t.Errorf("no longer a Maintainer, the next request: %d %s", w.Code, w.Body)
	}

	owner := l.browser()
	owner.mustSignIn(ownerID)
	if me := owner.whoami(); me.Kind != "Admin" || me.Login != "owner" {
		t.Errorf("the account the configuration names reads as %+v", me)
	}
	if w := owner.do("GET", "/api/builders", ""); w.Code != http.StatusOK {
		t.Errorf("an Admin on a Maintainer's route: %d %s", w.Code, w.Body)
	}
	if n := l.count(`SELECT count(*) FROM people WHERE maintainer != 0 AND account_id != ?`, testAccount("ada")); n != 0 {
		t.Errorf("%d people stored as Maintainers: the Admin is named in the configuration, on no screen", n)
	}
}

func TestAnAdminIsWhoeverTheConfigurationNamesNow(t *testing.T) {
	l := newSignInLab(t, nil)
	b := l.browser()
	b.mustSignIn(ownerID)
	if me := b.whoami(); me.Kind != "Admin" {
		t.Fatalf("named in the configuration: %+v", me)
	}
	again := labServer(t, labAddress, func(c *Config) {
		c.DataDir = l.dir
		c.Clock = l.clock
		c.WebPassKeys = l.s.cfg.WebPassKeys
		c.GitHub = l.s.cfg.GitHub
		c.Admins = []int64{4711}
	})
	b.l = &signInLab{t: t, s: again, webKey: l.webKey, h: again.Handler(), gh: l.gh, clock: l.clock, dir: l.dir}
	if me := b.whoami(); me.AccountID != ownerID || me.Kind != "Signed in, no role" {
		t.Errorf("no longer named in the configuration: %+v", me)
	}
	if w := b.do("GET", "/api/maintainers", ""); w.Code != http.StatusForbidden {
		t.Errorf("no longer an Admin, on a Maintainer's route: %d %s", w.Code, w.Body)
	}
}

func TestNoRouteAddsOrRemovesAMaintainer(t *testing.T) {
	l := newSignInLab(t, nil)
	l.gh.AddUser(8, "grace")
	grace, owner := l.browser(), l.browser()
	grace.mustSignIn(8)
	owner.mustSignIn(ownerID)
	if err := l.s.setMaintainer(8, true); err != nil {
		t.Fatal(err)
	}
	before := l.count(`SELECT count(*) FROM people WHERE maintainer != 0`)
	for who, b := range map[string]*browser{"a Maintainer": grace, "an Admin": owner} {
		if w := b.do("GET", "/api/maintainers", ""); w.Code != http.StatusGone {
			t.Errorf("%s reading maclab's Maintainers: %d %s", who, w.Code, w.Body)
		}
		if w := b.write("POST", "/api/maintainers", `{"name":"new"}`); w.Code != http.StatusGone || strings.Contains(w.Body.String(), "token\"") {
			t.Errorf("%s adding a Maintainer: %d %s", who, w.Code, w.Body)
		}
		if w := b.write("DELETE", "/api/maintainers/grace", ""); w.Code != http.StatusGone {
			t.Errorf("%s removing a Maintainer: %d %s", who, w.Code, w.Body)
		}
	}
	if after := l.count(`SELECT count(*) FROM people WHERE maintainer != 0`); after != before || l.count(`SELECT count(*) FROM maintainers`) != 0 {
		t.Errorf("the tries changed who is a Maintainer: %d people before, %d after", before, after)
	}
	if me := grace.whoami(); me.Kind != "Maintainer" {
		t.Errorf("grace reads as %+v", me)
	}
}
