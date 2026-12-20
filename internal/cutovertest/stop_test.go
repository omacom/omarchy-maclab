package cutovertest

import (
	"bufio"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/webpass"
	_ "modernc.org/sqlite"
)

// stoppedLabd is a labd process on the web's socket, which the test stops
// as launchd does: SIGTERM.
type stoppedLabd struct {
	t      *testing.T
	cmd    *exec.Cmd
	data   string
	socket string
	key    ed25519.PrivateKey
	web    *http.Client
	exited chan struct{}
	status error // how it exited, once exited is closed
	mu     sync.Mutex
	log    strings.Builder
}

func newStoppedLabd(t *testing.T, args ...string) *stoppedLabd {
	t.Helper()
	bin := bins(t)
	dir := shortTemp(t)
	l := &stoppedLabd{t: t, data: filepath.Join(dir, "data"), socket: filepath.Join(dir, "web", "labd.sock"), exited: make(chan struct{})}
	if err := os.Mkdir(filepath.Join(dir, "web"), 0o750); err != nil {
		t.Fatal(err)
	}
	pub, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	l.key = key
	keys := filepath.Join(dir, "web-pass.pub")
	if err := os.WriteFile(keys, webpass.MarshalPublicKey(pub), 0o600); err != nil {
		t.Fatal(err)
	}
	l.cmd = exec.Command(filepath.Join(bin, "labd"), append([]string{"--listen=127.0.0.1:0", "--data=" + l.data,
		"--web-socket=" + l.socket, "--web-pass-keys=" + keys, "--public-url=https://lab.example.org", "--omt=false"}, args...)...)
	l.cmd.Env = append(os.Environ(), "HOME="+t.TempDir())
	pipe, err := l.cmd.StderrPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := l.cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		l.cmd.Process.Kill()
		<-l.exited
	})
	listening := make(chan struct{})
	said := regexp.MustCompile(`labd listening on .* and the web's socket`)
	go func() {
		var once sync.Once
		sc := bufio.NewScanner(pipe)
		for sc.Scan() {
			l.mu.Lock()
			l.log.WriteString(sc.Text() + "\n")
			l.mu.Unlock()
			if said.MatchString(sc.Text()) {
				once.Do(func() { close(listening) })
			}
		}
		l.status = l.cmd.Wait()
		close(l.exited)
	}()
	select {
	case <-listening:
	case <-time.After(30 * time.Second):
		t.Fatalf("labd did not say it listens on the web's socket:\n%s", l.said())
	}
	l.web = &http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", l.socket)
	}}}
	return l
}

// shortTemp is a temporary folder with a path short enough for a socket.
func shortTemp(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "labd-stop")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	return dir
}

func (l *stoppedLabd) said() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.log.String()
}

func passID() string {
	b := make([]byte, 12)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// own asks labd as the web does for itself, and is the status and body.
func (l *stoppedLabd) own(method, target, body string) (int, string) {
	l.t.Helper()
	now := time.Now()
	r, err := http.NewRequest(method, "http://labd"+target, strings.NewReader(body))
	if err != nil {
		l.t.Fatal(err)
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set(webpass.Header, webpass.Mint(l.key, webpass.Pass{Own: true, ID: passID(), Method: method, Path: target, Made: now, Expires: now.Add(30 * time.Second)}))
	resp, err := l.web.Do(r)
	if err != nil {
		l.t.Fatalf("%s %s: %v", method, target, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

// slowWrite starts a write under the person's session whose body comes
// only in part: labd holds the session's lock while it waits for the rest.
// It is the connection, to close.
func (l *stoppedLabd) slowWrite(account int64, session string, began time.Time) *slowConn {
	l.t.Helper()
	target := "/lend/confirm"
	now := time.Now()
	pass := webpass.Mint(l.key, webpass.Pass{ID: passID(), Account: account, Session: session, SessionBegan: began,
		Method: "POST", Path: target, Made: now, Expires: now.Add(30 * time.Second)})
	c, err := net.Dial("unix", l.socket)
	if err != nil {
		l.t.Fatal(err)
	}
	// With Expect: 100-continue labd says Continue only once the handler
	// reads the body, which is after the write took its session's lock.
	fmt.Fprintf(c, "POST %s HTTP/1.1\r\nHost: labd\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 1000\r\nExpect: 100-continue\r\n%s: %s\r\n\r\n", target, webpass.Header, pass)
	w := &slowConn{Conn: c, r: bufio.NewReader(c)}
	c.SetReadDeadline(time.Now().Add(10 * time.Second))
	line, err := w.r.ReadString('\n')
	if err != nil || !strings.HasPrefix(line, "HTTP/1.1 100 ") {
		l.t.Fatalf("the write was not let in to read its body: %q %v\n%s", line, err, l.said())
	}
	// The interim answer's blank line, which may come on its own.
	if line, err = w.r.ReadString('\n'); err != nil || line != "\r\n" {
		l.t.Fatalf("the 100 Continue did not end: %q %v", line, err)
	}
	// No byte of the body yet: labd's read waits, holding the lock, and
	// cannot find the session ending (which would cut it) until the test
	// sends the body.
	c.SetReadDeadline(time.Time{})
	return w
}

// slowConn is a write's connection with what labd answered on it read
// through r.
type slowConn struct {
	net.Conn
	r *bufio.Reader
}

// exitsCleanly waits for labd to exit, within 30 s, and checks it exited 0.
func (l *stoppedLabd) exitsCleanly() {
	l.t.Helper()
	select {
	case <-l.exited:
	case <-time.After(30 * time.Second):
		l.t.Fatalf("labd did not exit within 30 s of SIGTERM:\n%s", l.said())
	}
	if l.status != nil {
		l.t.Errorf("labd exited with %v:\n%s", l.status, l.said())
	}
}

// endKept is whether labd's database keeps session as ended.
func endKept(t *testing.T, data, session string) bool {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(data, "labd.db")+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM web_sessions_ended WHERE session = ?`, session).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n == 1
}

// A person signs out of one session while a write under it is still under
// way; past the grace labd answers the web that it keeps the end once the
// write is done. labd is then stopped, as every Deploy's restart stops it:
// the write, its body sent in full after the stop began, is answered, and
// the end is kept before labd exits.
func TestASignOutLeftPastTheGraceIsKeptWhenLabdIsStopped(t *testing.T) {
	l := newStoppedLabd(t)
	const account = 7700501
	if code, body := l.own("POST", "/api/web/sign-in", fmt.Sprintf(`{"account":%d,"handle":"petra"}`, account)); code != http.StatusOK {
		t.Fatalf("the sign-in: %d %s", code, body)
	}
	time.Sleep(5 * time.Millisecond)
	session, began := "a-session-of-petra", time.Now()
	write := l.slowWrite(account, session, began)
	defer write.Close()
	if code, body := l.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`); code != http.StatusServiceUnavailable {
		t.Fatalf("the report, a write still under way past the grace: %d %s\n%s", code, body, l.said())
	}
	if err := l.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	// The write's body comes a second into the stop: labd still reads it
	// and answers (refusing it, its session ending).
	time.Sleep(time.Second)
	write.SetDeadline(time.Now().Add(10 * time.Second))
	if _, err := write.Write([]byte("code=" + strings.Repeat("0", 1000-len("code=")))); err != nil {
		t.Fatalf("the write's body, labd stopping: %v\n%s", err, l.said())
	}
	status, err := write.r.ReadString('\n')
	if err != nil || !strings.HasPrefix(status, "HTTP/1.1 ") {
		t.Errorf("the write let in before the stop was not answered: %q %v\n%s", status, err, l.said())
	}
	l.exitsCleanly()
	if !endKept(t, l.data, session) {
		t.Errorf("labd exited without keeping the end it said it would keep:\n%s", l.said())
	}
}

// A write that does not end while labd stops is cut once two thirds of
// --stop-within are gone; the end it held up is then kept, and labd exits
// within --stop-within, saying it cut it.
func TestLabdStopsWithinItsBoundCuttingAWriteThatDoesNotEnd(t *testing.T) {
	l := newStoppedLabd(t, "--stop-within=3s")
	const account = 7700501
	if code, body := l.own("POST", "/api/web/sign-in", fmt.Sprintf(`{"account":%d,"handle":"petra"}`, account)); code != http.StatusOK {
		t.Fatalf("the sign-in: %d %s", code, body)
	}
	time.Sleep(5 * time.Millisecond)
	session := "a-session-of-petra"
	write := l.slowWrite(account, session, time.Now())
	defer write.Close()
	if code, body := l.own("POST", "/api/web/sessions/ended", `{"session":"`+session+`"}`); code != http.StatusServiceUnavailable {
		t.Fatalf("the report, a write still under way past the grace: %d %s\n%s", code, body, l.said())
	}
	sent := time.Now()
	if err := l.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	l.exitsCleanly()
	if took := time.Since(sent); took < 2*time.Second || took > 4*time.Second {
		t.Errorf("labd exited %s after SIGTERM, with --stop-within=3s and a write that did not end:\n%s", took, l.said())
	}
	if !strings.Contains(l.said(), "requests still under way after 2s were cut") || !strings.Contains(l.said(), "labd stopped in") {
		t.Errorf("labd did not say it cut the write, then stopped:\n%s", l.said())
	}
	if !endKept(t, l.data, session) {
		t.Errorf("labd exited without keeping the end the cut write held up:\n%s", l.said())
	}
}
