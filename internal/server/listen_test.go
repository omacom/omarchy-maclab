package server

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/labhttp"
	"github.com/omacom/omarchy-maclab/internal/testpki"
)

// The whole path over https under a prefix: the simulated Mac reads the
// terms and enrolls with its activation key, checks in, downloads its kernel
// through the grant check, runs the job and uploads its files, all at
// https://127.0.0.1:<port>/maclab, trusting only the test CA.
func TestAMacOverHTTPSUnderAPrefixRunsAJob(t *testing.T) {
	l := newLabWith(t, labConfig{tls: testpki.NewCA(t), prefix: "/maclab"})
	if !strings.HasPrefix(l.url, "https://127.0.0.1:") || !strings.HasSuffix(l.url, "/maclab") {
		t.Fatalf("the lab's URL: %s", l.url)
	}
	l.baseline()
	kernel := l.artifact("krel=7.2-https behavior=ok")
	j := l.run(api.JobSpec{Kernel: kernel})
	l.expect(j, api.OutcomePass)
	got := l.waitJob(j.ID, func(j *api.Job) bool { return j.State == api.JobDone })
	if len(got.Result.Logs) == 0 {
		t.Fatal("no job files arrived over https")
	}
	if _, err := os.Stat(l.s.jobDir(j.ID) + "/" + got.Result.Logs[0]); err != nil {
		t.Errorf("job file %s: %v", got.Result.Logs[0], err)
	}
	if d := l.waitDevice(func(d api.Device) bool { return d.TermsSHA256 != "" }); d.TermsSHA256 != termsSum() {
		t.Errorf("the Mac's accepted terms: %q", d.TermsSHA256)
	}
	root := strings.TrimSuffix(l.url, "/maclab")
	req, _ := http.NewRequest("GET", root+"/api/devices", nil)
	req.Header.Set("Authorization", "Bearer "+harnessToken)
	if resp, err := l.client().Do(req); err != nil || resp.StatusCode != 404 {
		t.Errorf("the API outside the prefix: %v %v", resp, err)
	}
	// A client that doesn't trust the lab's CA gets nowhere, and sends nothing.
	plain, _ := labhttp.Policy{}.Client(5 * time.Second)
	if _, err := plain.Get(l.url + "/api/auth"); err == nil {
		t.Error("an untrusted certificate was accepted")
	}
}

// labd listens on this machine only: a loopback port, and a Unix socket.
func TestListenConfigTakesLoopbackOnly(t *testing.T) {
	for _, c := range []struct {
		lc ListenConfig
		ok bool
	}{
		{ListenConfig{Addr: "127.0.0.1:7770"}, true},
		{ListenConfig{Addr: "[::1]:7770"}, true},
		{ListenConfig{Addr: "localhost:7770"}, true},
		{ListenConfig{Addr: "127.0.0.1:7770", Socket: "/var/run/labd/labd.sock"}, true},
		{ListenConfig{Addr: "0.0.0.0:7770"}, false},
		{ListenConfig{Addr: ":7770"}, false},
		{ListenConfig{Addr: "10.1.1.55:7770"}, false},
		{ListenConfig{Addr: "192.168.1.20:7770"}, false},
		{ListenConfig{Addr: "100.64.0.1:7770"}, false},
		{ListenConfig{Addr: "labd.example.com:7770"}, false},
		{ListenConfig{Addr: "7770"}, false},
		{ListenConfig{}, false},
		{ListenConfig{Addr: "127.0.0.1:7770", Socket: "labd.sock"}, false},
	} {
		if err := c.lc.Check(); (err == nil) != c.ok {
			t.Errorf("%+v: %v", c.lc, err)
		}
	}
	hs, err := ListenConfig{Addr: "127.0.0.1:0"}.Server(http.NotFoundHandler())
	if err != nil {
		t.Fatal(err)
	}
	// Headers have a deadline; nothing else does, so long polls, streams,
	// exec and downloads run as long as they need. An idle connection is
	// kept 2 minutes, longer than cloudflared keeps one in its pool (90 s).
	if hs.ReadHeaderTimeout != 10*time.Second || hs.IdleTimeout != 2*time.Minute || hs.MaxHeaderBytes != 64<<10 || hs.ReadTimeout != 0 || hs.WriteTimeout != 0 || hs.TLSConfig != nil {
		t.Errorf("server limits: %+v", hs)
	}
	if _, err := (ListenConfig{Addr: "0.0.0.0:0"}).Listen(); err == nil {
		t.Error("labd listened beyond this machine")
	}
}

// shortDir is a temporary directory with a short path: a Unix socket's path
// holds about a hundred bytes, and TMPDIR can be longer than that.
func shortDir(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "labd")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	return dir
}

// The socket tests pass whatever TMPDIR is: a test runner's own temporary
// folder can be too long for a socket's path.
func TestTheSocketTestsTakeALongTMPDIR(t *testing.T) {
	long := filepath.Join(t.TempDir(), strings.Repeat("t", 100))
	if err := os.Mkdir(long, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("TMPDIR", long)
	l := listenLab(t)
	if code := l.get(t, l.tunnel, "http://"+labHost+"/healthz"); code != 200 {
		t.Fatalf("GET /healthz through the socket: %d", code)
	}
}

// listening is a labd at its Lab address, serving on its listeners.
type listening struct {
	s         *Server
	loopback  string       // http://127.0.0.1:<port>
	socket    string       // the tunnel's socket's path
	tunnel    *http.Client // dials the tunnel's socket, as cloudflared does
	webSocket string       // the web's socket's path, "" when labd has none
	web       *http.Client // dials the web's socket, as the lab's web does
}

// listenLab is a labd on the loopback port and the tunnel's socket.
func listenLab(t *testing.T) *listening {
	t.Helper()
	return listenTo(t, aliasServer(t, nil))
}

// listenTo serves s on the loopback port and the tunnel's socket.
func listenTo(t *testing.T, s *Server) *listening {
	t.Helper()
	return listenOn(t, s, ListenConfig{Addr: "127.0.0.1:0", Socket: filepath.Join(shortDir(t), "labd.sock")}, 2)
}

// listenLabAndWeb is a labd on all three: the loopback port, the tunnel's
// socket and the web's socket, each socket in a folder of its own.
func listenLabAndWeb(t *testing.T) *listening {
	t.Helper()
	dir := shortDir(t)
	if err := os.Mkdir(filepath.Join(dir, "web"), 0o750); err != nil {
		t.Fatal(err)
	}
	return listenOn(t, aliasServer(t, nil), ListenConfig{Addr: "127.0.0.1:0", Socket: filepath.Join(dir, "labd.sock"), WebSocket: filepath.Join(dir, "web", "labd.sock")}, 3)
}

// listenOn serves s as lc says, on want listeners: the loopback port and
// each socket it opened.
func listenOn(t *testing.T, s *Server, lc ListenConfig, want int) *listening {
	t.Helper()
	hs, err := lc.Server(s.Handler())
	if err != nil {
		t.Fatal(err)
	}
	lns, err := lc.Listen()
	if err != nil {
		t.Fatal(err)
	}
	if len(lns) != want {
		for _, ln := range lns {
			ln.Close()
		}
		t.Fatalf("%d listeners, want %d: the loopback port and each socket", len(lns), want)
	}
	done := make(chan error, 1)
	go func() { done <- Serve(hs, lns...) }()
	t.Cleanup(func() {
		hs.Close()
		if err := <-done; err != http.ErrServerClosed {
			t.Errorf("Serve: %v", err)
		}
	})
	l := &listening{s: s, loopback: "http://" + lns[0].Addr().String(), socket: lc.Socket, tunnel: dials(lc.Socket)}
	if want == 3 {
		l.webSocket, l.web = lc.WebSocket, dials(lc.WebSocket)
	}
	return l
}

// dials is a client whose every connection goes to the Unix socket at path.
// It follows no redirect.
func dials(path string) *http.Client {
	return &http.Client{
		Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", path)
		}},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// get asks for target with hdr (key, value, ...; a key given twice is sent
// twice) and returns the status.
func (l *listening) get(t *testing.T, c *http.Client, target string, hdr ...string) int {
	t.Helper()
	req, err := http.NewRequest("GET", target, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Add(hdr[i], hdr[i+1])
	}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	return resp.StatusCode
}

// ask sends one request with hdr (key, value, ...) and returns its status,
// its headers and its body.
func (l *listening) ask(t *testing.T, c *http.Client, method, target string, hdr ...string) (int, http.Header, string) {
	t.Helper()
	req, err := http.NewRequest(method, target, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode, resp.Header, string(body)
}

// The socket is for the account labd runs as, and nobody else; the loopback
// port is on loopback. A socket left by a labd that died is replaced, and
// nothing that isn't a socket is.
func TestTheSocketIsItsOwnersAndThePortIsLoopback(t *testing.T) {
	l := listenLab(t)
	st, err := os.Stat(l.socket)
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode()&os.ModeSocket == 0 || st.Mode().Perm() != 0o600 {
		t.Errorf("the socket's mode: %v, want a socket at 0600", st.Mode())
	}
	host, _, _ := net.SplitHostPort(strings.TrimPrefix(l.loopback, "http://"))
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		t.Errorf("the port is at %s, not loopback", host)
	}
	if code := l.get(t, l.tunnel, "http://"+labHost+"/healthz"); code != 200 {
		t.Errorf("through the socket: %d", code)
	}
	if code := l.get(t, http.DefaultClient, l.loopback+"/healthz"); code != 200 {
		t.Errorf("at the loopback port: %d", code)
	}

	dir := shortDir(t)
	stale := filepath.Join(dir, "labd.sock")
	old, err := net.Listen("unix", stale)
	if err != nil {
		t.Fatal(err)
	}
	old.(*net.UnixListener).SetUnlinkOnClose(false)
	old.Close()
	lns, err := ListenConfig{Addr: "127.0.0.1:0", Socket: stale}.Listen()
	if err != nil {
		t.Fatalf("a socket left behind stopped labd: %v", err)
	}
	for _, ln := range lns {
		ln.Close()
	}
	file := filepath.Join(dir, "notes")
	os.WriteFile(file, []byte("keep"), 0o600)
	if _, err := (ListenConfig{Addr: "127.0.0.1:0", Socket: file}).Listen(); err == nil {
		t.Error("labd listened where a file was")
	}
	if b, _ := os.ReadFile(file); string(b) != "keep" {
		t.Error("labd replaced a file that was no socket")
	}
}

// Opening a socket leaves the process's umask alone: it is the whole
// process's, and a file made by anything else at that moment would be closed
// to its own readers too. Two sockets opened at once used to leave the
// process on the socket's umask for good.
func TestOpeningASocketLeavesTheProcessUmaskAlone(t *testing.T) {
	umask := syscall.Umask(0)
	syscall.Umask(umask)
	want := os.FileMode(0o666) &^ os.FileMode(umask)
	if want&0o066 == 0 {
		t.Skipf("under umask %04o a file is its owner's alone already: nothing to tell apart", umask)
	}
	dir := shortDir(t)
	stop := make(chan struct{})
	var wg sync.WaitGroup
	for i := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			path := filepath.Join(dir, "s"+string(rune('a'+i)))
			for {
				select {
				case <-stop:
					return
				default:
				}
				ln, err := listenSocket("--socket", path, 0o600)
				if err != nil {
					t.Errorf("opening %s: %v", path, err)
					return
				}
				if st, err := os.Lstat(path); err != nil || st.Mode()&os.ModeSocket == 0 || st.Mode().Perm() != 0o600 {
					t.Errorf("the socket at %s: %v, %v, want a socket at 0600", path, st, err)
				}
				ln.Close()
			}
		}()
	}
	file := filepath.Join(dir, "a-file")
	for n := 0; n < 3000 && !t.Failed(); n++ {
		f, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o666)
		if err != nil {
			t.Fatal(err)
		}
		st, err := f.Stat()
		f.Close()
		os.Remove(file)
		if err != nil {
			t.Fatal(err)
		}
		if st.Mode().Perm() != want {
			t.Errorf("a file made while a socket was opened got mode %04o, want %04o", st.Mode().Perm(), want)
		}
	}
	close(stop)
	wg.Wait()
	after := syscall.Umask(umask)
	if after != umask {
		t.Errorf("the process's umask is %04o after the sockets were opened, was %04o", after, umask)
	}
}

// The caller's address is CF-Connecting-IP on the tunnel's socket, and the
// ray id is the edge's. A caller on the mini can forge both headers at the
// loopback port: there the logged address is the connection's own and no ray
// id is taken.
func TestAForgedCallerAddressIsBelievedOnlyOnTheSocket(t *testing.T) {
	l := listenLab(t)
	forged := []string{"CF-Connecting-IP", "203.0.113.7", "CF-Ray", "8f1e2d3c4b5a6978-BNE", "X-Forwarded-For", "203.0.113.7", "X-Real-IP", "203.0.113.7"}
	if code := l.get(t, http.DefaultClient, l.loopback+"/healthz", forged...); code != 200 {
		t.Fatalf("at the loopback port: %d", code)
	}
	if code := l.get(t, l.tunnel, "http://"+labHost+"/healthz", forged...); code != 200 {
		t.Fatalf("through the socket: %d", code)
	}
	if code := l.get(t, l.tunnel, "http://"+labHost+"/healthz", "CF-Connecting-IP", "2001:db8::7"); code != 200 {
		t.Fatalf("through the socket over IPv6: %d", code)
	}
	if code := l.get(t, l.tunnel, "http://"+labHost+"/healthz", "CF-Connecting-IP", "not an address\"}", "CF-Ray", "x y"); code != 200 {
		t.Fatalf("through the socket with a broken header: %d", code)
	}
	lines := l.s.callers.linesForTest(t)
	if len(lines) != 4 {
		t.Fatalf("%d lines in the caller log, want 4: %+v", len(lines), lines)
	}
	if lines[0].Addr != "127.0.0.1" || lines[0].Ray != "" {
		t.Errorf("at the loopback port the forged headers were believed: %+v", lines[0])
	}
	if lines[1].Addr != "203.0.113.7" || lines[1].Ray != "8f1e2d3c4b5a6978-BNE" {
		t.Errorf("through the socket the edge's headers were not believed: %+v", lines[1])
	}
	if lines[2].Addr != "2001:db8::7" {
		t.Errorf("through the socket over IPv6: %+v", lines[2])
	}
	if lines[3].Addr != "" || lines[3].Ray != "" {
		t.Errorf("a broken header was logged as an address or ray id: %+v", lines[3])
	}
	// What a handler asks is the same address.
	for _, c := range []struct {
		tunnel bool
		want   string
	}{{true, "203.0.113.7"}, {false, "192.0.2.1"}} {
		r := httptest.NewRequest("GET", "http://"+labHost+"/", nil)
		r.Header.Set("CF-Connecting-IP", "203.0.113.7")
		if c.tunnel {
			r = r.WithContext(onTunnel(r.Context()))
		}
		if got := callerAddr(r); got != c.want {
			t.Errorf("callerAddr (tunnel %v): %q, want %q", c.tunnel, got, c.want)
		}
	}
}

// webHost is the name the web asks labd by on the web's socket: any name,
// since a request there is one for the Lab address.
const webHost = "labd"

// Each listener takes the caller's address from its own place, and from
// nowhere else: the web's socket from X-Lab-Client-IP, which the web sets
// from the tunnel's header; the tunnel's socket from the edge's
// CF-Connecting-IP; the loopback port from the connection. A request that
// carries every one of them is logged under its listener's own.
func TestEachListenerLogsTheCallerUnderItsOwnAddress(t *testing.T) {
	l := listenLabAndWeb(t)
	every := []string{"X-Lab-Client-IP", "198.51.100.9", "CF-Connecting-IP", "203.0.113.7", "CF-Ray", "8f1e2d3c4b5a6978-BNE",
		"X-Forwarded-For", "192.0.2.44", "X-Real-IP", "192.0.2.44", "True-Client-IP", "192.0.2.44"}
	asks := []struct {
		name   string
		client *http.Client
		target string
		hdr    []string
		addr   string
		ray    string
	}{
		{"the loopback port, every header", http.DefaultClient, l.loopback + "/healthz", every, "127.0.0.1", ""},
		{"the tunnel's socket, every header", l.tunnel, "http://" + labHost + "/healthz", every, "203.0.113.7", "8f1e2d3c4b5a6978-BNE"},
		{"the web's socket, every header", l.web, "http://" + webHost + "/healthz", every, "198.51.100.9", ""},
		// The web's header alone, where it means nothing: as if the request carried none.
		{"the tunnel's socket, the web's header alone", l.tunnel, "http://" + labHost + "/healthz", []string{"X-Lab-Client-IP", "198.51.100.9"}, "", ""},
		{"the loopback port, the web's header alone", http.DefaultClient, l.loopback + "/healthz", []string{"X-Lab-Client-IP", "198.51.100.9"}, "127.0.0.1", ""},
		// The edge's headers alone on the web's socket: the web did not name the browser.
		{"the web's socket, the edge's headers alone", l.web, "http://" + webHost + "/healthz", []string{"CF-Connecting-IP", "203.0.113.7", "CF-Ray", "8f1e2d3c4b5a6978-BNE", "X-Forwarded-For", "203.0.113.7"}, "", ""},
		{"the web's socket, over IPv6", l.web, "http://" + webHost + "/healthz", []string{"X-Lab-Client-IP", "2001:db8::9"}, "2001:db8::9", ""},
		{"the web's socket, a broken header", l.web, "http://" + webHost + "/healthz", []string{"X-Lab-Client-IP", "not an address\"}"}, "", ""},
		// More than one address is not the one the web names: whichever the
		// browser sent along would be among them.
		{"the web's socket, the header twice", l.web, "http://" + webHost + "/healthz", []string{"X-Lab-Client-IP", "192.0.2.66", "X-Lab-Client-IP", "198.51.100.9"}, "", ""},
		{"the web's socket, two addresses in the header", l.web, "http://" + webHost + "/healthz", []string{"X-Lab-Client-IP", "192.0.2.66, 198.51.100.9"}, "", ""},
	}
	for _, a := range asks {
		if code := l.get(t, a.client, a.target, a.hdr...); code != 200 {
			t.Fatalf("%s: %d", a.name, code)
		}
	}
	lines := l.s.callers.linesForTest(t)
	if len(lines) != len(asks) {
		t.Fatalf("%d lines in the caller log, want %d: %+v", len(lines), len(asks), lines)
	}
	for i, a := range asks {
		if lines[i].Addr != a.addr || lines[i].Ray != a.ray {
			t.Errorf("%s: logged from %q with ray id %q, want %q and %q", a.name, lines[i].Addr, lines[i].Ray, a.addr, a.ray)
		}
	}
}

// A request on the web's socket is one for the Lab address over HTTPS, by
// whatever name the web asks and whatever it says was forwarded: labd
// believes no forwarded header there but the caller's address. On the
// tunnel's socket and at the loopback port the name checks stand.
func TestARequestOnTheWebsSocketIsOneForTheLabAddressOverHTTPS(t *testing.T) {
	l := listenLabAndWeb(t)
	for _, host := range []string{webHost, labHost, aliasHost, "localhost"} {
		code, hdr, _ := l.ask(t, l.web, "GET", "http://"+host+"/healthz", "X-Forwarded-Proto", "http")
		if code != 200 || hdr.Get("Strict-Transport-Security") == "" {
			t.Errorf("on the web's socket, asked as %s: %d, HSTS %q: want 200 as the Lab address over https", host, code, hdr.Get("Strict-Transport-Security"))
		}
	}
	// A browser's write is checked against the Lab address's own origin.
	code, _, body := l.ask(t, l.web, "POST", "http://"+webHost+"/api/agent/enroll", "Origin", "http://"+labHost)
	if want := "asked labd at " + labAddress + " to change something"; code != 403 || !strings.Contains(body, want) {
		t.Errorf("a write from a page at http on the web's socket: %d %q, want 403 naming %q", code, body, want)
	}
	if code, _, body := l.ask(t, l.web, "POST", "http://"+webHost+"/api/agent/enroll", "Origin", labAddress); code == 403 || code == 421 {
		t.Errorf("a write from the Lab address's own page on the web's socket: %d %q", code, body)
	}

	// The other listeners keep their own checks.
	if code := l.get(t, l.tunnel, "http://"+webHost+"/healthz"); code != http.StatusMisdirectedRequest {
		t.Errorf("on the tunnel's socket, asked as %s: %d, want 421", webHost, code)
	}
	if code := l.get(t, l.tunnel, "http://"+labHost+"/healthz", "X-Forwarded-Proto", "http"); code != http.StatusMisdirectedRequest {
		t.Errorf("on the tunnel's socket, over http as the edge says: %d, want 421", code)
	}
	if code := l.get(t, l.tunnel, "http://"+aliasHost+"/healthz"); code != http.StatusPermanentRedirect {
		t.Errorf("on the tunnel's socket, asked as the Alias: %d, want 308", code)
	}
	req, _ := http.NewRequest("GET", l.loopback+"/healthz", nil)
	req.Host = labHost
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusMisdirectedRequest {
		t.Errorf("at the loopback port, asked as %s: %d, want 421", labHost, resp.StatusCode)
	}
}

// The refused-credential limiter counts a browser on the web's socket under
// the address the web names for it, not under the web's own, which every
// browser shares; through the tunnel it counts under the edge's address, as
// before. Each header counts on its own socket alone, and the loopback port
// is never counted, whatever a request names there.
func TestTheLimiterCountsEachListenerUnderItsOwnAddress(t *testing.T) {
	l := listenLabAndWeb(t)
	const third = "192.0.2.61"
	web, tunnel := "http://"+webHost, "http://"+labHost
	bad := func(c *http.Client, base string, hdr ...string) int {
		t.Helper()
		return l.get(t, c, base+"/api/devices", append([]string{"User-Agent", "lab/0.2.0", "Authorization", "Bearer lab_00000000000000000000000000000000"}, hdr...)...)
	}

	// On the web's socket: ten from one browser are refused one by one, and
	// the eleventh gets 429.
	for i := 1; i <= 10; i++ {
		if code := bad(l.web, web, "X-Lab-Client-IP", house); code != http.StatusUnauthorized {
			t.Fatalf("bad credential %d from one browser on the web's socket: %d, want 401", i, code)
		}
	}
	if code := bad(l.web, web, "X-Lab-Client-IP", house); code != http.StatusTooManyRequests {
		t.Fatalf("the eleventh from that browser: %d, want 429", code)
	}
	// Another browser behind the same web is not that one, and the edge's
	// header moves nobody there.
	if code := bad(l.web, web, "X-Lab-Client-IP", elsewhere, "CF-Connecting-IP", house); code != http.StatusUnauthorized {
		t.Errorf("another browser on the web's socket: %d, want 401", code)
	}
	if code := l.get(t, l.web, web+"/api/devices", "User-Agent", "lab/0.2.0", "Authorization", "Bearer lab_adm_secret", "X-Lab-Client-IP", house); code != 200 {
		t.Errorf("a valid Lab token from the refused browser: %d, want 200", code)
	}

	// On the tunnel's socket the web's header means nothing: naming the
	// refused browser in it refuses nobody, and the count is the edge's
	// address's.
	for i := 1; i <= 10; i++ {
		if code := bad(l.tunnel, tunnel, "CF-Connecting-IP", third, "X-Lab-Client-IP", house); code != http.StatusUnauthorized {
			t.Fatalf("bad credential %d through the tunnel, naming the refused browser in the web's header: %d, want 401", i, code)
		}
	}
	if code := bad(l.tunnel, tunnel, "CF-Connecting-IP", third, "X-Lab-Client-IP", elsewhere); code != http.StatusTooManyRequests {
		t.Errorf("the eleventh through the tunnel from one address: %d, want 429", code)
	}

	// At the loopback port nothing is counted, whichever address a request
	// names.
	for i := 1; i <= 12; i++ {
		if code := bad(http.DefaultClient, l.loopback, "X-Lab-Client-IP", house, "CF-Connecting-IP", third); code != http.StatusUnauthorized {
			t.Fatalf("bad credential %d at the loopback port: %d, want 401", i, code)
		}
	}

	// The caller log marks each counted refusal under the address it was
	// counted against.
	counted := map[string]int{}
	for _, line := range l.s.callers.linesForTest(t) {
		if line.Refused {
			counted[line.Addr]++
		}
	}
	if counted[house] < 10 || counted[elsewhere] != 1 || counted[third] < 10 || len(counted) != 3 {
		t.Errorf("refusals marked in the caller log, by address: %v, want the two browsers and the tunnel's caller and nobody else", counted)
	}
}

// A request belongs to the listener it came in on, and nothing it carries
// moves it to another. A Web pass counts on the web's socket alone: a
// request that carries one through the tunnel or at the loopback port is
// not the web's, whatever else it names.
func TestARequestKeepsTheNameOfTheListenerItCameInOn(t *testing.T) {
	dir := shortDir(t)
	if err := os.Mkdir(filepath.Join(dir, "web"), 0o750); err != nil {
		t.Fatal(err)
	}
	lc := ListenConfig{Addr: "127.0.0.1:0", Socket: filepath.Join(dir, "labd.sock"), WebSocket: filepath.Join(dir, "web", "labd.sock")}
	type arrival struct {
		on  listener
		web bool
	}
	seen := make(chan arrival, 1)
	hs, err := lc.Server(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { seen <- arrival{arrivedOn(r), viaWeb(r)} }))
	if err != nil {
		t.Fatal(err)
	}
	lns, err := lc.Listen()
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- Serve(hs, lns...) }()
	t.Cleanup(func() {
		hs.Close()
		<-done
	})
	l := &listening{}
	carried := []string{"X-Lab-Client-IP", "198.51.100.9", "CF-Connecting-IP", "203.0.113.7", "X-Forwarded-Proto", "https", "X-Forwarded-For", "198.51.100.9",
		"Authorization", "Bearer eyJhbGciOiJFZERTQSJ9.e30.c2lnbmVk"}
	for _, c := range []struct {
		client *http.Client
		target string
		want   arrival
	}{
		{http.DefaultClient, "http://" + lns[0].Addr().String() + "/", arrival{loopbackPort, false}},
		{dials(lc.Socket), "http://" + labHost + "/", arrival{tunnelSocket, false}},
		{dials(lc.WebSocket), "http://" + webHost + "/", arrival{webSocket, true}},
	} {
		for _, hdr := range [][]string{nil, carried} {
			l.get(t, c.client, c.target, hdr...)
			if got := <-seen; got != c.want {
				t.Errorf("a request on %s carrying %d headers came in as %s (the web's: %v)", c.want.on, len(hdr)/2, got.on, got.web)
			}
		}
	}
}

// The web's socket is for the account labd runs as and for one group, and
// nobody else: 0660. The tunnel's socket beside it stays its owner's alone,
// and nothing of the socket's making is left in its folder.
func TestTheWebsSocketIsItsOwnersAndOneGroups(t *testing.T) {
	l := listenLabAndWeb(t)
	for _, c := range []struct {
		name, path string
		want       os.FileMode
	}{{"the web's socket", l.webSocket, 0o660}, {"the tunnel's socket", l.socket, 0o600}} {
		st, err := os.Stat(c.path)
		if err != nil {
			t.Fatal(err)
		}
		if st.Mode()&os.ModeSocket == 0 || st.Mode().Perm() != c.want {
			t.Errorf("%s is %v, want a socket at %04o", c.name, st.Mode(), c.want)
		}
	}
	if code := l.get(t, l.web, "http://"+webHost+"/healthz"); code != 200 {
		t.Errorf("through the web's socket: %d", code)
	}
	left, err := os.ReadDir(filepath.Dir(l.webSocket))
	if err != nil {
		t.Fatal(err)
	}
	if len(left) != 1 || left[0].Name() != filepath.Base(l.webSocket) {
		t.Errorf("the web's socket's folder holds %v, want the socket alone", left)
	}
}

// Which group that is, labd leaves to the socket's folder: macOS gives a
// new socket its folder's group, and on the mini the set-up makes that
// folder the web's group's. labd's own account is not in that group and
// could not give the socket to it.
func TestTheWebsSocketTakesItsFoldersGroup(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("only macOS, which the mini runs, gives a new socket its folder's group")
	}
	groups, err := os.Getgroups()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(shortDir(t), "web")
	if err := os.Mkdir(dir, 0o750); err != nil {
		t.Fatal(err)
	}
	other := -1
	for _, g := range groups {
		if g != os.Getegid() && os.Chown(dir, -1, g) == nil {
			other = g
			break
		}
	}
	if other < 0 {
		t.Skip("the account running the tests has no second group to give a folder to")
	}
	path := filepath.Join(dir, "labd.sock")
	lns, err := ListenConfig{Addr: "127.0.0.1:0", WebSocket: path}.Listen()
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		for _, ln := range lns {
			ln.Close()
		}
	}()
	st, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if gid := int(st.Sys().(*syscall.Stat_t).Gid); gid != other {
		t.Errorf("the web's socket is group %d's, want its folder's group %d", gid, other)
	}
}

// A labd told of a web's socket whose folder is not there yet serves as one
// that was told of none: on the loopback port and the tunnel's socket, each
// as it was. The mini's set-up makes that folder when the mini is set up for
// the web; labd makes nothing in its place.
func TestWithoutItsFolderTheWebsSocketIsLeftOutAndLabdServesAsBefore(t *testing.T) {
	dir := shortDir(t)
	folder := filepath.Join(dir, "lab-web", "run")
	l := listenOn(t, aliasServer(t, nil), ListenConfig{Addr: "127.0.0.1:0", Socket: filepath.Join(dir, "labd.sock"), WebSocket: filepath.Join(folder, "labd.sock")}, 2)
	if _, err := os.Lstat(filepath.Dir(folder)); !os.IsNotExist(err) {
		t.Errorf("labd made something where the web's folders go: %v", err)
	}
	if st, err := os.Stat(l.socket); err != nil || st.Mode()&os.ModeSocket == 0 || st.Mode().Perm() != 0o600 {
		t.Errorf("the tunnel's socket: %v, %v, want a socket at 0600", st, err)
	}
	every := []string{"X-Lab-Client-IP", "198.51.100.9", "CF-Connecting-IP", "203.0.113.7", "CF-Ray", "8f1e2d3c4b5a6978-BNE"}
	if code := l.get(t, http.DefaultClient, l.loopback+"/healthz", every...); code != 200 {
		t.Errorf("at the loopback port: %d", code)
	}
	if code := l.get(t, l.tunnel, "http://"+labHost+"/healthz", every...); code != 200 {
		t.Errorf("through the tunnel's socket: %d", code)
	}
	lines := l.s.callers.linesForTest(t)
	if len(lines) != 2 || lines[0].Addr != "127.0.0.1" || lines[0].Ray != "" || lines[1].Addr != "203.0.113.7" || lines[1].Ray != "8f1e2d3c4b5a6978-BNE" {
		t.Errorf("the caller log: %+v, want the port's own address, then the edge's with its ray id", lines)
	}
}

// Only a folder that is not there leaves the web's socket out. Anything
// else in the socket's way stops labd, as it does for the tunnel's socket,
// and nothing stays open behind it.
func TestAnythingElseInTheWebsSocketsWayStopsLabd(t *testing.T) {
	dir := shortDir(t)
	file := filepath.Join(dir, "run")
	if err := os.WriteFile(file, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	tunnel := filepath.Join(dir, "labd.sock")
	// The file is where the socket's folder goes, or where the folder above
	// that one goes: neither is a folder that is only not there yet.
	for _, web := range []string{filepath.Join(file, "labd.sock"), filepath.Join(file, "run", "labd.sock")} {
		if lns, err := (ListenConfig{Addr: "127.0.0.1:0", Socket: tunnel, WebSocket: web}).Listen(); err == nil {
			for _, ln := range lns {
				ln.Close()
			}
			t.Fatalf("labd listened with a file in the way of %s", web)
		}
		if _, err := os.Lstat(tunnel); !os.IsNotExist(err) {
			t.Errorf("the tunnel's socket was left behind: %v", err)
		}
	}
	if b, _ := os.ReadFile(file); string(b) != "keep" {
		t.Error("labd replaced the file")
	}
	// The same path twice is two listeners for one socket.
	for _, lc := range []ListenConfig{
		{Addr: "127.0.0.1:0", Socket: tunnel, WebSocket: tunnel},
		{Addr: "127.0.0.1:0", WebSocket: "labd.sock"},
	} {
		if err := lc.Check(); err == nil {
			t.Errorf("%+v passed the check", lc)
		}
	}
}

// Each socket's listener says where it serves: the path labd was given,
// which is how labd says at its start which sockets it opened.
func TestASocketsListenerNamesThePathItServesAt(t *testing.T) {
	dir := shortDir(t)
	if err := os.Mkdir(filepath.Join(dir, "web"), 0o750); err != nil {
		t.Fatal(err)
	}
	lc := ListenConfig{Addr: "127.0.0.1:0", Socket: filepath.Join(dir, "labd.sock"), WebSocket: filepath.Join(dir, "web", "labd.sock")}
	lns, err := lc.Listen()
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		for _, ln := range lns {
			ln.Close()
		}
	}()
	if len(lns) != 3 || lns[1].Addr().String() != lc.Socket || lns[2].Addr().String() != lc.WebSocket {
		t.Errorf("the listeners serve at %v, want the loopback port, %s and %s", lns, lc.Socket, lc.WebSocket)
	}
}
