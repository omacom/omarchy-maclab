package server

import (
	"bufio"
	"crypto/ed25519"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/webpass"
)

// webKeyFor is the key the lab's web signs its people's passes with: one
// more key labd takes, beside the keys the test gave it, if any.
func webKeyFor(t *testing.T, c *Config) ed25519.PrivateKey {
	t.Helper()
	key := newKey(t)
	if c.WebPassKeys == "" {
		c.WebPassKeys = filepath.Join(t.TempDir(), "web-pass.pub")
		writeKeys(t, c.WebPassKeys, key)
		return key
	}
	f, err := os.OpenFile(c.WebPassKeys, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if _, err := f.Write(webpass.MarshalPublicKey(key.Public().(ed25519.PublicKey))); err != nil {
		t.Fatal(err)
	}
	return key
}

// offAtLabd checks that labd's own browser sign-in is off in this lab, and
// at the end of the test that it never made a browser session.
func (l *signInLab) offAtLabd() {
	l.t.Helper()

	if w := l.browser().do("GET", "/sign-in", ""); w.Code != http.StatusNotFound {
		l.t.Fatalf("labd's own sign-in with it off: %d", w.Code)
	}
	l.t.Cleanup(func() {
		if n := l.count(`SELECT count(*) FROM browser_sessions`); n != 0 {
			l.t.Errorf("labd made %d browser sessions of its own with its sign-in off", n)
		}
	})
}

// webBrowser is a session of the lab's web, as the web keeps it.
type webBrowser struct {
	account int64
	session string
	began   time.Time
}

// webAsk is a request on the web's socket, as the web sends it, with pass.
func (l *signInLab) webAsk(method, target string, body io.Reader, pass string, hdr ...string) *http.Request {
	r := httptest.NewRequest(method, target, body)
	r = r.WithContext(onListener(r.Context(), webSocket))
	r.Host = labHost
	r.RemoteAddr = "@"
	r.Header.Set(webAddrHeader, "203.0.113.9")
	r.Header.Set("User-Agent", "lab-web/0 (test)")
	r.Header.Set(webpass.Header, pass)
	for i := 0; i+1 < len(hdr); i += 2 {
		if hdr[i] != "X-CSRF-Token" {
			r.Header.Set(hdr[i], hdr[i+1])
		}
	}
	return r
}

// signInAtWeb signs the account in at the lab's web: labd is told first,
// under the web's own pass, then the session is made.
func (l *signInLab) signInAtWeb(id int64) *webBrowser {
	l.t.Helper()
	handle := l.gh.Login(id)
	if handle == "" {
		l.t.Fatalf("GitHub knows no account %d", id)
	}
	now := time.Now()
	own := webpass.Mint(l.webKey, webpass.Pass{Own: true, ID: nextPassID(), Method: "POST", Path: "/api/web/sign-in", Made: now, Expires: now.Add(30 * time.Second)})
	w := httptest.NewRecorder()
	l.h.ServeHTTP(w, l.webAsk("POST", "/api/web/sign-in", strings.NewReader(fmt.Sprintf(`{"account":%d,"handle":%q}`, id, handle)), own, "Content-Type", "application/json"))
	if w.Code != http.StatusOK {
		l.t.Fatalf("the web's sign-in of account %d: %d %s", id, w.Code, w.Body)
	}
	l.webSessions++

	return &webBrowser{account: id, session: fmt.Sprintf("web-session-%d", l.webSessions), began: time.Now()}
}

// pass is a Web pass of this session for one request.
func (wb *webBrowser) pass(l *signInLab, method, target string) string {
	return testPass(l.webKey, wb.account, method, target, func(p *webpass.Pass) { p.Session, p.SessionBegan = wb.session, wb.began })
}

func (wb *webBrowser) do(l *signInLab, method, target string, body io.Reader, hdr ...string) *httptest.ResponseRecorder {
	l.t.Helper()
	w := httptest.NewRecorder()
	l.h.ServeHTTP(w, l.webAsk(method, target, body, wb.pass(l, method, target), hdr...))
	return w
}

// signedOut reports whether w is what a browser that is no longer signed
// in gets on a page that needs a person: sent to sign in, or, through the
// lab's web, told that the session has ended or the person is Blocked.
func (b *browser) signedOut(w *httptest.ResponseRecorder) bool {
	if b.web != nil {
		refused := w.Header().Get(passRefusedHeader)
		return refused == string(passSessionUp) || refused == string(passBlocked)
	}
	return w.Code == http.StatusSeeOther
}

// stream opens /api/stream as this browser, and reports on ended when labd
// closes it.
func (b *browser) stream() (ended chan error) {
	b.l.t.Helper()

	l := b.l
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		l.h.ServeHTTP(w, l.webAsk("GET", "/api/stream", nil, b.web.pass(l, "GET", "/api/stream")).WithContext(onListener(r.Context(), webSocket)))
	}))
	l.t.Cleanup(srv.Close)
	res, err := http.Get(srv.URL)
	if err != nil {
		l.t.Fatal(err)
	}
	l.t.Cleanup(func() { res.Body.Close() })
	rd := bufio.NewReader(res.Body)
	if line, err := rd.ReadString('\n'); err != nil || res.StatusCode != http.StatusOK {
		l.t.Fatalf("the stream: %d %q %v", res.StatusCode, line, err)
	}
	ended = make(chan error, 1)
	go func() {
		for {
			if _, err := rd.ReadString('\n'); err != nil {
				ended <- err
				return
			}
		}
	}()
	return ended
}
