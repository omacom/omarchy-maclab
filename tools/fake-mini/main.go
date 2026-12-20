// Command fake-mini is a made-up mini for a labd under test, so that the
// Out-of-band wiring's tests (scripts/cutover/out-of-band/) can be tried with
// no hardware:
//
//	fake-mini --files DIR
//
// It serves three things, each on a loopback port it says at start:
//
//   - the Out-of-band controller: the controller's own code (internal/oobd)
//     over made-up ports and a made-up reset tool, whose resets land on
//     simulated Macs that this same process runs;
//   - a stand-in for GitHub (internal/githubtest), which labd asks of the
//     account that lends a Volunteer's Mac; that account signs in through
//     the lab's web as the web does (--web-pass-key, --web-socket), and
//     confirms the lend through labd's JSON under Web passes;
//   - a control port, which plays the owner's hands: a cable plugged, pulled
//     or moved, a Mac hung or shut down, the controller stopped, the mini
//     restarted.
//
// --files gets oobd.token (labd's --oobd-token-file) and sign-in/ (labd's
// --sign-in). It resets nothing real and is in no release.
package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/omacom/omarchy-maclab/internal/agent"
	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/githubtest"
	"github.com/omacom/omarchy-maclab/internal/labhttp"
	"github.com/omacom/omarchy-maclab/internal/oob"
	"github.com/omacom/omarchy-maclab/internal/oobd"
	"github.com/omacom/omarchy-maclab/internal/sshsig"
	"github.com/omacom/omarchy-maclab/internal/webpass"
)

// Product ids the real mini read on the M1 Pro and the M2 Max.
const (
	productM1Pro = 29448
	productM2Max = 29453
)

type cable struct {
	mac     string // the simulated Mac at its other end
	name    string // the name its Linux shows while it is up
	product int
	uuid    string
}

type run struct {
	rid          int
	began, ended time.Time
}

type mini struct {
	mu      sync.Mutex
	dir     string
	cables  map[int]*cable
	plugs   map[int]int
	sims    map[string]*agent.Sim
	silent  map[string]bool // hung or shut down: no name on its port
	runs    []run
	down    bool
	between map[int]bool // replug this port right after labd's next look
	toolFor time.Duration
	// replug makes a reset look like a pull to the port: its plug count goes
	// up and its connection id changes.
	replug bool
	// encrypted names a Mac whose disk waits for its passphrase at every
	// boot once it is cabled: one with no auto-unlock. watchdog brings a silenced Mac back by
	// itself: one whose watchdog was left on.
	encrypted string
	watchdog  bool
	// sloppy is a reset tool that does not keep to its port: every cabled
	// Mac restarts.
	sloppy bool
	// github is the stand-in for GitHub; webKey and webSocket are the test
	// key of the lab's web and labd's socket for it, where a Volunteer
	// signs in.
	github            *githubtest.Server
	webKey, webSocket string
	ctx               context.Context
}

func newUUID() string {
	b := make([]byte, 16)
	rand.Read(b)
	h := strings.ToUpper(hex.EncodeToString(b))
	return h[:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

func (m *mini) plugLocked(rid int, mac, name string, product int) {
	m.cables[rid] = &cable{mac: mac, name: name, product: product, uuid: newUUID()}
	m.plugs[rid]++
}

func (m *mini) look(rid int) oob.Port {
	m.mu.Lock()
	defer m.mu.Unlock()
	p := oob.Port{RID: rid, PlugCount: m.plugs[rid]}
	if c := m.cables[rid]; c != nil {
		p.Connected, p.ProductID = true, c.product
		if !m.silent[c.mac] {
			p.Name = c.name
		}
	}
	return p
}

func (m *mini) Read(_ context.Context, rid int) (oob.Port, error) {
	p := m.look(rid)
	m.mu.Lock()
	if c := m.cables[rid]; m.between[rid] && c != nil {
		delete(m.between, rid)
		m.plugLocked(rid, c.mac, c.name, c.product)
	}
	m.mu.Unlock()
	return p, nil
}

func (m *mini) Look(_ context.Context, rid int) (oob.Port, error) {
	p := m.look(rid)
	p.Name = ""
	return p, nil
}

// Run is the made-up reset tool: a reset takes toolFor, and restarts the
// simulated Mac on that port.
func (m *mini) Run(_ context.Context, rid int, command string) (string, error) {
	m.mu.Lock()
	c := m.cables[rid]
	var sim *agent.Sim
	if c != nil {
		sim = m.sims[c.mac]
	}
	m.mu.Unlock()
	if c == nil {
		return "No connection detected", fmt.Errorf("exit status 1")
	}
	if command != "reboot" {
		return "Connection: Source", nil
	}
	began := time.Now()
	time.Sleep(m.toolFor)
	if sim != nil {
		sim.PowerCycle()
	}
	m.mu.Lock()
	if m.sloppy {
		for _, other := range m.cables {
			if s := m.sims[other.mac]; s != nil && s != sim {
				go s.PowerCycle()
			}
		}
	}
	delete(m.silent, c.mac)
	if m.replug && m.cables[rid] == c {
		m.plugs[rid]++
		c.uuid = newUUID()
	}
	m.runs = append(m.runs, run{rid, began, time.Now()})
	m.mu.Unlock()
	return "Rebooting target", nil
}

// join enrolls a simulated Mac with a Join command's token and runs its
// lab-agent until this process ends.
func (m *mini) join(lab, name, token string) error {
	return m.joinWithSignIn(lab, name, token, nil)
}

func (m *mini) joinWithSignIn(lab, name, token string, signIn *api.SignInProof) error {
	dir, err := os.MkdirTemp(m.dir, "mac-")
	if err != nil {
		return err
	}
	sim := agent.NewSim(dir)
	sim.RebootDelay = 500 * time.Millisecond
	terms, err := agent.FetchTerms(m.ctx, lab, token, labhttp.Policy{})
	if err != nil {
		return err
	}
	if err := agent.Setup(m.ctx, agent.SetupOptions{Server: lab, Token: token, AcceptTerms: terms.SHA256, SignIn: signIn, Mac: sim, Log: func(string, ...any) {}}); err != nil {
		return err
	}
	cfg, err := agent.LoadConfig(filepath.Join(dir, "agent.json"))
	if err != nil {
		return err
	}
	if cfg.Name != name {
		return fmt.Errorf("the Mac joined as %s, not %s", cfg.Name, name)
	}
	m.mu.Lock()
	m.sims[name] = sim
	m.mu.Unlock()
	go agent.New(cfg, sim, log.New(io.Discard, "", 0)).Run(m.ctx)
	return nil
}

type named struct{ http.RoundTripper }

func (n named) RoundTrip(r *http.Request) (*http.Response, error) {
	r.Header.Set("User-Agent", "fake-mini/1")
	return n.RoundTripper.RoundTrip(r)
}

// web is the lab's web as far as a Volunteer needs it: a person signed in
// there, whose every request goes on labd's web socket with a Web pass of
// its own, signed with the test key the probe made, and no cookie.
type web struct {
	key     ed25519.PrivateKey
	http    *http.Client
	account int64
	session string
	began   time.Time
}

func randomID() string {
	b := make([]byte, 12)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// signInAtWeb signs the account in as the lab's web does: labd is told
// under the web's own pass, and the session begins once it answered.
func (m *mini) signInAtWeb(account int64) (*web, error) {
	if m.webKey == "" || m.webSocket == "" {
		return nil, fmt.Errorf("the made-up mini was started without --web-pass-key and --web-socket: no Volunteer signs in")
	}
	b, err := os.ReadFile(m.webKey)
	if err != nil {
		return nil, err
	}
	key, err := webpass.ParsePrivateKey(b)
	if err != nil {
		return nil, err
	}
	handle := m.github.Login(account)
	if handle == "" {
		return nil, fmt.Errorf("the stand-in for GitHub knows no account %d", account)
	}
	socket := m.webSocket
	wb := &web{key: key, account: account, http: &http.Client{Timeout: time.Minute, Transport: named{&http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", socket)
		}}}}}
	body, _ := json.Marshal(map[string]any{"account": account, "handle": handle})
	if _, err := wb.do("POST", "/api/web/sign-in", body, true); err != nil {
		return nil, err
	}
	wb.session, wb.began = "fake-mini-"+randomID(), time.Now()
	return wb, nil
}

// do sends one request as the web does, with a fresh pass for it: the web's
// own when own, else the signed-in person's.
func (wb *web) do(method, path string, body []byte, own bool) ([]byte, error) {
	req, err := http.NewRequest(method, "http://lab"+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	now := time.Now()
	p := webpass.Pass{Own: own, ID: randomID(), Method: method, Path: req.URL.RequestURI(), Made: now, Expires: now.Add(30 * time.Second)}
	if !own {
		p.Account, p.Session, p.SessionBegan = wb.account, wb.session, wb.began
	}
	req.Header.Set(webpass.Header, webpass.Mint(wb.key, p))
	resp, err := wb.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if len(resp.Header.Values("Set-Cookie")) > 0 {
		return nil, fmt.Errorf("%s %s set a cookie: the web holds none of labd's", method, path)
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("%s %s: %s", method, path, resp.Status)
	}
	return b, nil
}

// volunteer has the account sign in at the lab's web, confirm a `lab lend`
// session for a Mac to lend through labd's JSON, and Join a simulated Mac
// with it. It says how it went.
func (m *mini) volunteer(lab, name, account string) (string, error) {
	id, err := strconv.ParseInt(account, 10, 64)
	if err != nil {
		return "", fmt.Errorf("account %q is no GitHub account id", account)
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return "", err
	}
	pubStr := sshsig.PublicKey(pub)
	startBody, _ := json.Marshal(api.LendStartRequest{
		Compatible:       []string{"apple,j314s"},
		MachinePublicKey: pubStr,
		Portable:         true,
	})
	c := &http.Client{Transport: named{http.DefaultTransport}, Timeout: time.Minute}
	answer := func(resp *http.Response, err error) ([]byte, error) {
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		if resp.StatusCode >= 400 {
			return nil, fmt.Errorf("%s %s: %s", resp.Request.Method, resp.Request.URL.Path, resp.Status)
		}
		return b, nil
	}
	startResp, err := answer(c.Post(lab+"/api/lend/start", "application/json", bytes.NewReader(startBody)))
	if err != nil {
		return "", err
	}
	var start api.LendStart
	if err := json.Unmarshal(startResp, &start); err != nil {
		return "", err
	}
	sig := sshsig.Sign(priv, api.SignInNamespace, []byte(start.Challenge))
	proof := &api.SignInProof{PublicKey: pubStr, Signature: string(sig)}
	proofBody, _ := json.Marshal(proof)
	proofReq, _ := http.NewRequest("POST", lab+"/api/lend/session/proof", bytes.NewReader(proofBody))
	proofReq.Header.Set("Content-Type", "application/json")
	proofReq.Header.Set("Authorization", "Bearer "+start.ID)
	if _, err := answer(c.Do(proofReq)); err != nil {
		return "", err
	}

	wb, err := m.signInAtWeb(id)
	if err != nil {
		return "", err
	}
	b, err := wb.do("GET", "/api/lend/confirm", nil, false)
	if err != nil {
		return "", err
	}
	var opened struct {
		Terms struct {
			SHA256 string `json:"sha256"`
		} `json:"terms"`
	}
	if err := json.Unmarshal(b, &opened); err != nil || opened.Terms.SHA256 == "" {
		return "", fmt.Errorf("the confirmation named no terms to accept")
	}
	code, _ := json.Marshal(map[string]string{"code": start.Code})
	if b, err = wb.do("POST", "/api/lend/confirm", code, false); err != nil {
		return "", err
	}
	var looked struct {
		Lend    *struct{ Code string } `json:"lend"`
		Request json.RawMessage        `json:"request"`
	}
	if err := json.Unmarshal(b, &looked); err != nil || looked.Lend == nil {
		return "", fmt.Errorf("the code opened no Mac to lend for %s: account %d has no leave to lend", name, id)
	}
	approve, _ := json.Marshal(map[string]string{"code": start.Code, "name": name, "accept_terms": opened.Terms.SHA256})
	if b, err = wb.do("POST", "/api/lend/confirm/approve", approve, false); err != nil {
		return "", err
	}
	var done struct {
		Done   string `json:"done"`
		MyMacs bool   `json:"my_macs"`
	}
	if err := json.Unmarshal(b, &done); err != nil || done.Done == "" {
		return "", fmt.Errorf("the approval of %s did not say it was done", name)
	}

	pollReq, _ := http.NewRequest("GET", lab+"/api/lend/session?wait=1", nil)
	pollReq.Header.Set("Authorization", "Bearer "+start.ID)
	statusBody, err := answer(c.Do(pollReq))
	if err != nil {
		return "", err
	}
	var st api.LendStatus
	if err := json.Unmarshal(statusBody, &st); err != nil {
		return "", err
	}
	if st.Token == "" {
		return "", fmt.Errorf("the lab handed out no token for %s (%s: %s)", name, st.State, st.Message)
	}
	if err := m.joinWithSignIn(lab, name, st.Token, proof); err != nil {
		return "", err
	}
	return "its code and its approval as labd's JSON under Web passes, no cookie", nil
}

func ridOf(r *http.Request) (int, error) {
	rid, ok := oob.RIDOf(r.FormValue("port"))
	if !ok {
		return 0, fmt.Errorf("port is left, middle or right, not %q", r.FormValue("port"))
	}
	return rid, nil
}

func (m *mini) control() http.Handler {
	mux := http.NewServeMux()
	do := func(pattern string, f func(r *http.Request) error) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if err := f(r); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			fmt.Fprintln(w, "ok")
		})
	}
	do("POST /join", func(r *http.Request) error {
		return m.join(r.FormValue("lab"), r.FormValue("name"), r.FormValue("token"))
	})
	mux.HandleFunc("POST /volunteer", func(w http.ResponseWriter, r *http.Request) {
		said, err := m.volunteer(r.FormValue("lab"), r.FormValue("name"), r.FormValue("account"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		fmt.Fprintln(w, said)
	})
	do("POST /plug", func(r *http.Request) error {
		rid, err := ridOf(r)
		if err != nil {
			return err
		}
		mac := r.FormValue("mac")
		name, product := mac, productM2Max
		if r.Form.Has("name") {
			name = r.FormValue("name")
		}
		if strings.HasPrefix(mac, "m1") {
			product = productM1Pro
		}
		if r.Form.Has("product") {
			if product, err = strconv.Atoi(r.FormValue("product")); err != nil {
				return err
			}
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if sim := m.sims[mac]; sim != nil && mac == m.encrypted {
			sim.Encrypted = true
		}
		m.plugLocked(rid, mac, name, product)
		return nil
	})
	do("POST /unplug", func(r *http.Request) error {
		rid, err := ridOf(r)
		m.mu.Lock()
		defer m.mu.Unlock()
		delete(m.cables, rid)
		return err
	})
	do("POST /between", func(r *http.Request) error {
		rid, err := ridOf(r)
		m.mu.Lock()
		defer m.mu.Unlock()
		m.between[rid] = err == nil
		return err
	})
	// A Mac hung or shut down: silent, and its port shows no name, until a
	// reset reaches it.
	do("POST /silence", func(r *http.Request) error {
		m.mu.Lock()
		sim := m.sims[r.FormValue("mac")]
		if sim != nil {
			m.silent[r.FormValue("mac")] = true
		}
		m.mu.Unlock()
		if sim == nil {
			return fmt.Errorf("no simulated Mac %q", r.FormValue("mac"))
		}
		go sim.Quiet(24 * time.Hour)
		if m.watchdog {
			time.AfterFunc(time.Second, sim.PowerCycle)
		}
		return nil
	})
	do("POST /controller", func(r *http.Request) error {
		m.mu.Lock()
		defer m.mu.Unlock()
		m.down = r.FormValue("state") == "stopped"
		return nil
	})
	// The mini restarted: every port counts its plugs from the start.
	do("POST /restart", func(*http.Request) error {
		m.mu.Lock()
		defer m.mu.Unlock()
		for _, rid := range oob.RIDs {
			m.plugs[rid] = 0
			if c := m.cables[rid]; c != nil {
				m.plugs[rid], c.uuid = 1, newUUID()
			}
		}
		return nil
	})
	// The ports as scripts/mini/ports --seen says them.
	mux.HandleFunc("GET /seen", func(w http.ResponseWriter, _ *http.Request) {
		for _, rid := range oob.RIDs {
			p := m.look(rid)
			m.mu.Lock()
			c := m.cables[rid]
			m.mu.Unlock()
			if c == nil {
				fmt.Fprintf(w, "rid=%d port=%s connected=no product=none plugs=%d connection=none\n", rid, oob.PortName(rid), p.PlugCount)
				continue
			}
			fmt.Fprintf(w, "rid=%d port=%s connected=yes product=%d plugs=%d connection=%s\n", rid, oob.PortName(rid), p.ProductID, p.PlugCount, c.uuid)
		}
	})
	// The reset tool's runs, in order, in milliseconds since 1970.
	mux.HandleFunc("GET /resets", func(w http.ResponseWriter, _ *http.Request) {
		m.mu.Lock()
		defer m.mu.Unlock()
		for _, r := range m.runs {
			fmt.Fprintf(w, "rid=%d port=%s began=%d ended=%d\n", r.rid, oob.PortName(r.rid), r.began.UnixMilli(), r.ended.UnixMilli())
		}
	})
	return mux
}

func serve(what string, h http.Handler) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("%s http://%s\n", what, ln.Addr())
	go func() { log.Fatal((&http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second}).Serve(ln)) }()
}

func main() {
	files := flag.String("files", "", "a folder for oobd.token, sign-in/ and the simulated Macs' own files")
	toolFor := flag.Duration("tool-time", 400*time.Millisecond, "how long the made-up reset tool takes for one reset")
	replug := flag.Bool("reset-counts-as-plug", false, "a reset moves the port's plug count and connection id, as a pull would")
	encrypted := flag.String("encrypted", "", "a Mac that stops at its passphrase after every reset: no auto-unlock")
	watchdog := flag.Bool("watchdog", false, "a hung Mac comes back by itself after a second: its watchdog was left on")
	sloppy := flag.Bool("reset-disturbs-all", false, "a reset restarts every cabled Mac, not only the one on its port")
	webKey := flag.String("web-pass-key", "", "the test key of the lab's web (hardening-probe pass-key), which a Volunteer's Web passes are signed with")
	webSocket := flag.String("web-socket", "", "labd's socket for the lab's web (labd --web-socket), where a Volunteer signs in")
	flag.Parse()
	if *files == "" || flag.NArg() != 0 {
		log.Fatal("usage: fake-mini --files DIR")
	}
	m := &mini{dir: *files, cables: map[int]*cable{}, plugs: map[int]int{1: 27, 0: 42, 2: 40}, sims: map[string]*agent.Sim{},
		silent: map[string]bool{}, between: map[int]bool{}, toolFor: *toolFor, replug: *replug, encrypted: *encrypted, watchdog: *watchdog, sloppy: *sloppy, webKey: *webKey, webSocket: *webSocket, ctx: context.Background()}

	secret := make([]byte, 32)
	rand.Read(secret)
	token := hex.EncodeToString(secret)
	signIn := filepath.Join(*files, "sign-in")
	if err := os.MkdirAll(signIn, 0o700); err != nil {
		log.Fatal(err)
	}
	g := githubtest.New("fake-client-id", "fake-client-secret")
	g.AddUser(1001, "owner")
	m.github = g
	for name, value := range map[string]string{"oobd.token": token, "sign-in/github-client-id": g.ClientID, "sign-in/github-client-secret": g.ClientSecret, "sign-in/admins": "1001"} {
		if err := os.WriteFile(filepath.Join(*files, name), []byte(value+"\n"), 0o600); err != nil {
			log.Fatal(err)
		}
	}
	ctl, err := oobd.New(oobd.Config{Token: token, Tool: m, Ports: m}, log.New(os.Stderr, "oobd: ", log.LstdFlags))
	if err != nil {
		log.Fatal(err)
	}
	serve("controller", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m.mu.Lock()
		down := m.down
		m.mu.Unlock()
		if !down {
			ctl.Handler().ServeHTTP(w, r)
			return
		}
		// A stopped controller answers nothing at all.
		if hj, ok := w.(http.Hijacker); ok {
			if conn, _, err := hj.Hijack(); err == nil {
				conn.Close()
			}
		}
	}))
	serve("github", g)
	serve("control", m.control())
	select {}
}
