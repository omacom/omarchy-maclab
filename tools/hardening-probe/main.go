// Command hardening-probe is what Hardening's tests (scripts/cutover/hardening/)
// cannot do with lab and curl alone: send one request under the saved login,
// a Lab token kept in a file or a browser's session, or as the lab's web with
// a Web pass for a signed-in person, hold a stream and say how it ended, act
// as a browser on the lab's own pages, and count who connects to a port.
//
// It prints key=value lines and never a token, a session, a pass or a page. Under
// the saved login it is the Go client the lab command is: the login is read
// by internal/client, which sends a saved Lab token only to the address it
// was saved for.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/client"
	"github.com/omacom/omarchy-maclab/internal/labhttp"
	"github.com/omacom/omarchy-maclab/internal/webpass"
)

const usage = `usage: hardening-probe <command>

  ask [--token-file F | --session F | --pass-key F --as ACCOUNT] [--json BODY] [--header "K: V"]... [--out FILE] [--rows K,K...] [--find REGEX] [--timeout 3m] METHOD PATH
      one request: its status and what it said in one line, and refused=
      the reason labd gave for refusing a Web pass, if it did. With no
      --token-file, --session or --pass-key it goes under the saved login. --rows prints
      one row= line for each object of a JSON array, the values of K,K...
      (a.b is the b inside a); --find each first group of REGEX found= in
      the answer's order, once
  hold [--token-file F | --session F | --pass-key F --as ACCOUNT] [--for SEC] PATH
      hold a stream (GET): opened=STATUS as soon as it answers, then
      ended=closed|timeout|error and seconds=N
  pass-key --key F --public F
      make a test key for Web passes, standing in for the web's: the
      private half into --key, the public half, as labd reads it
      (--web-pass-keys), into --public
  With --pass-key F --as ACCOUNT [--pass-session ID] a request goes as the
      lab's web sends it for a signed-in person: on the web's socket
      (LAB_WEB_SOCKET), with a Web pass of its own signed with the key in F,
      naming the GitHub account id ACCOUNT, the session ID (default
      "hardening-probe") and the one request
  web-sign-in --session F --as ACCOUNT --handle HANDLE
      sign in as the lab's web signs a person in, with the key in
      LAB_WEB_PASS_KEY: labd is told under the web's own pass, and the
      session the web keeps, its account, its id and when it began, goes
      into F. A request with --session F then goes as the web sends it for
      that session, with a Web pass of its own (never a cookie)
  sign-in --session F --as ACCOUNT [--return PATH]
      sign in as a browser does, at a lab whose GitHub is a stand-in that
      signs in any account it knows (tools/fake-github): the session goes
      into F; landed= is where the browser was sent afterwards
  form --session F [--page PATH] [--origin URL | --no-origin] [--fetch-site V] [--out FILE] PATH [NAME=VALUE]...
      post a form as the lab's own page does: the CSRF token is read from
      --page (default /me). --origin names another page's origin
  page --session F [--find REGEX] [--out FILE] PATH
      fetch a page as the browser of the session: its status, and each
      first group of REGEX found= in the page's order, once (never the page)
  listen
      take connections on a loopback port: port=N, then connection=N for
      each one, until stopped

The lab's address is the saved login's, or LAB_ADDRESS; the web's socket
is LAB_WEB_SOCKET, and the key of a session signed in at the web
LAB_WEB_PASS_KEY.
`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	fs := flag.NewFlagSet(os.Args[1], flag.ExitOnError)
	fs.Usage = func() { fmt.Fprint(os.Stderr, usage) }
	var err error
	switch os.Args[1] {
	case "ask":
		err = askCommand(fs, os.Args[2:])
	case "hold":
		err = holdCommand(fs, os.Args[2:])
	case "sign-in":
		err = signInCommand(fs, os.Args[2:])
	case "pass-key":
		err = passKeyCommand(fs, os.Args[2:])
	case "web-sign-in":
		err = webSignInCommand(fs, os.Args[2:])
	case "form":
		err = formCommand(fs, os.Args[2:])
	case "page":
		err = pageCommand(fs, os.Args[2:])
	case "listen":
		err = listenCommand()
	default:
		fs.Usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "hardening-probe:", err)
		os.Exit(1)
	}
}

var out io.Writer = os.Stdout

func say(key string, value any) { fmt.Fprintf(out, "%s=%v\n", key, value) }

// credential is a token the lab hands out: a builder's, a Lab token, a Join
// command's.
var credential = regexp.MustCompile(`\b(bldr|lab|enr)_[0-9a-f]{16,}`)

// plain is what a caller said, fit for a record: one line of plain
// characters, never a page and never a credential.
func plain(b []byte) string {
	head := strings.ToLower(string(b[:min(len(b), 512)]))
	if strings.Contains(head, "<!doctype") || strings.Contains(head, "<html") || strings.Contains(head, "<body") {
		return "a page, not shown"
	}
	line, _, _ := strings.Cut(strings.TrimSpace(string(b)), "\n")
	line = credential.ReplaceAllString(line, "(a credential, not shown)")
	var o strings.Builder
	for _, r := range line {
		if r < ' ' || r > '~' || r == '<' || r == '>' {
			r = '?'
		}
		o.WriteRune(r)
		if o.Len() >= 300 {
			break
		}
	}
	return o.String()
}

// who is how a request is let in: the saved login, a Lab token in a file,
// a browser's session in a file, or a Web pass made for each request.
type who struct {
	base    string
	token   string
	session string
	pass    *passer
	agent   string
	http    *http.Client
}

// passer makes a Web pass for each request, as the lab's web does for a
// signed-in person.
type passer struct {
	key     ed25519.PrivateKey
	account int64
	session string
	// began is when the session began, for a session signed in at the
	// web (webSession); zero for a session begun with each request.
	began time.Time
}

// passOptions are the options a command that sends a Web pass takes.
type passOptions struct {
	keyFile, session string
	account          int64
}

func (o *passOptions) add(fs *flag.FlagSet) {
	fs.StringVar(&o.keyFile, "pass-key", "", "a test key for Web passes (pass-key): send as the lab's web, on its socket")
	fs.Int64Var(&o.account, "as", 0, "with --pass-key: the GitHub account id the pass names")
	fs.StringVar(&o.session, "pass-session", "hardening-probe", "with --pass-key: the web's session the pass names")
}

func (o *passOptions) passer() (*passer, error) {
	if o.keyFile == "" {
		return nil, nil
	}
	if o.account <= 0 {
		return nil, errors.New("--pass-key needs --as ACCOUNT, the GitHub account id the pass names")
	}
	key, err := passKey(o.keyFile)
	if err != nil {
		return nil, err
	}
	return &passer{key: key, account: o.account, session: o.session}, nil
}

// mint is a fresh pass for one request, in the session it names: one
// signed in at the web began then, any other now, after the person's
// record, as a session of the web's is.
func (p *passer) mint(method, target string) string {
	now := time.Now()
	began := p.began
	if began.IsZero() {
		began = now
	}
	return webpass.Mint(p.key, webpass.Pass{ID: newID(), Account: p.account, Session: p.session, SessionBegan: began,
		Method: method, Path: target, Made: now, Expires: now.Add(30 * time.Second)})
}

func newID() string {
	id := make([]byte, 12)
	rand.Read(id)
	return hex.EncodeToString(id)
}

// webSessionMark begins the file of a session signed in at the web:
// "web ACCOUNT SESSION BEGAN", BEGAN in Unix nanoseconds.
const webSessionMark = "web "

// passKey is the test key for Web passes in the file at path.
func passKey(path string) (ed25519.PrivateKey, error) {
	if path == "" {
		return nil, errors.New("a session signed in at the web needs the key of its passes: no LAB_WEB_PASS_KEY")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	key, err := webpass.ParsePrivateKey(b)
	if err != nil {
		return nil, fmt.Errorf("%s: %v", path, err)
	}
	return key, nil
}

// webSession is the session signed in at the web that line holds.
func webSession(line string) (*passer, error) {
	var account, began int64
	var session string
	if n, _ := fmt.Sscanf(strings.TrimPrefix(line, webSessionMark), "%d %s %d", &account, &session, &began); n != 3 || account <= 0 || began <= 0 {
		return nil, errors.New("the file does not hold a session signed in at the web")
	}
	key, err := passKey(os.Getenv("LAB_WEB_PASS_KEY"))
	if err != nil {
		return nil, err
	}
	return &passer{key: key, account: account, session: session, began: time.Unix(0, began)}, nil
}

// webSocket is a client whose every connection goes to the web's socket.
func webSocket() (*http.Client, error) {
	path := os.Getenv("LAB_WEB_SOCKET")
	if path == "" {
		return nil, errors.New("a Web pass goes on the web's socket: no LAB_WEB_SOCKET")
	}
	return &http.Client{
		Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", path)
		}},
		CheckRedirect: noRedirect,
	}, nil
}

const browserAgent = "Mozilla/5.0 (hardening probe)"

func readSecret(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	v := strings.TrimSpace(string(b))
	if v == "" || strings.ContainsAny(v, "\n\r ") {
		return "", fmt.Errorf("%s does not hold one line", path)
	}
	return v, nil
}

func noRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

func address() (string, error) {
	a := strings.TrimRight(os.Getenv("LAB_ADDRESS"), "/")
	if a == "" {
		return "", errors.New("no LAB_ADDRESS")
	}
	if u, err := url.Parse(a); err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return "", fmt.Errorf("LAB_ADDRESS %q is not a lab's address", a)
	}
	return a, nil
}

func newWho(tokenFile, sessionFile string, pass ...*passOptions) (*who, error) {
	w := &who{agent: "lab/" + strings.TrimPrefix(client.Release, "v") + " (hardening probe)"}
	var err error
	if len(pass) > 0 {
		if w.pass, err = pass[0].passer(); err != nil {
			return nil, err
		}
	}
	switch {
	case (tokenFile != "" && sessionFile != "") || (w.pass != nil && (tokenFile != "" || sessionFile != "")):
		return nil, errors.New("--token-file, --session or --pass-key: one of them")
	case w.pass != nil:
		// The web's socket answers for the Lab address whatever the name.
		w.base, w.agent = "http://lab", "lab-web (hardening probe)"
		if w.http, err = webSocket(); err != nil {
			return nil, err
		}
		return w, nil
	case tokenFile != "":
		if w.token, err = readSecret(tokenFile); err != nil {
			return nil, err
		}
		if w.base, err = address(); err != nil {
			return nil, err
		}
	case sessionFile != "":
		if b, e := os.ReadFile(sessionFile); e == nil && strings.TrimSpace(string(b)) == "" {
			w.session = "" // signed out: a browser with no session
		} else if e == nil && strings.HasPrefix(string(b), webSessionMark) {
			if w.pass, err = webSession(strings.TrimSpace(string(b))); err != nil {
				return nil, fmt.Errorf("%s: %v", sessionFile, err)
			}
			w.base, w.agent = "http://lab", "lab-web (hardening probe)"
			if w.http, err = webSocket(); err != nil {
				return nil, err
			}
			return w, nil
		} else if w.session, err = readSecret(sessionFile); err != nil {
			return nil, err
		}
		if w.base, err = address(); err != nil {
			return nil, err
		}
		w.agent = browserAgent
	default:
		c, err := client.Load()
		if err != nil {
			return nil, err
		}
		w.base, w.token = strings.TrimRight(c.URL, "/"), c.Token
		p := labhttp.Policy{AllowPlainHTTP: c.AllowPlainHTTP, UserAgent: w.agent}
		if c.CAFile != "" {
			if p.CAPEM, err = labhttp.ReadCAFile(c.CAFile); err != nil {
				return nil, err
			}
		}
		if w.http, err = p.Client(0); err != nil {
			return nil, err
		}
		w.http.CheckRedirect = noRedirect
		return w, nil
	}
	w.http = &http.Client{CheckRedirect: noRedirect}
	return w, nil
}

// cookieName is the session cookie's name at the lab's address.
func (w *who) cookieName() string {
	if strings.HasPrefix(w.base, "https://") {
		return "__Host-lab_session"
	}
	return "lab_session"
}

func (w *who) request(ctx context.Context, method, path string, body io.Reader) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, method, w.base+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", w.agent)
	if w.token != "" {
		req.Header.Set("Authorization", "Bearer "+w.token)
	}
	if w.session != "" {
		req.AddCookie(&http.Cookie{Name: w.cookieName(), Value: w.session})
	}
	if w.pass != nil {
		req.Header.Set(webpass.Header, w.pass.mint(method, req.URL.RequestURI()))
	}
	return req, nil
}

type headers []string

func (h *headers) String() string     { return strings.Join(*h, ", ") }
func (h *headers) Set(v string) error { *h = append(*h, v); return nil }

func sayAnswer(resp *http.Response, b []byte, outFile string) error {
	say("status", resp.StatusCode)
	say("said", plain(b))
	if why := resp.Header.Get("X-Lab-Pass-Refused"); why != "" {
		say("refused", plain([]byte(why)))
	}
	if loc := resp.Header.Get("Location"); loc != "" {
		say("location", plain([]byte(loc)))
	}
	if outFile != "" {
		return os.WriteFile(outFile, b, 0o600)
	}
	return nil
}

func askCommand(fs *flag.FlagSet, args []string) error {
	tokenFile := fs.String("token-file", "", "a file that holds a Lab token")
	sessionFile := fs.String("session", "", "a file that holds a browser's session")
	var po passOptions
	po.add(fs)
	body := fs.String("json", "", "a JSON body")
	outFile := fs.String("out", "", "write the answer's body here")
	rows := fs.String("rows", "", "for a JSON array: one row= line for each object, these keys")
	find := fs.String("find", "", "a regular expression whose first group is said for each match")
	timeout := fs.Duration("timeout", 3*time.Minute, "how long to wait for the answer")
	var hs headers
	fs.Var(&hs, "header", `a header, "Name: value"; repeat for more`)
	fs.Parse(args)
	if fs.NArg() != 2 {
		fs.Usage()
		return errors.New("ask: METHOD PATH")
	}
	w, err := newWho(*tokenFile, *sessionFile, &po)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), *timeout)
	defer cancel()
	var rd io.Reader
	if *body != "" {
		rd = strings.NewReader(*body)
	}
	req, err := w.request(ctx, fs.Arg(0), fs.Arg(1), rd)
	if err != nil {
		return err
	}
	if *body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for _, h := range hs {
		k, v, ok := strings.Cut(h, ":")
		if !ok {
			return fmt.Errorf("--header %q is not Name: value", h)
		}
		req.Header.Set(strings.TrimSpace(k), strings.TrimSpace(v))
	}
	resp, err := w.http.Do(req)
	if err != nil {
		say("status", 0)
		say("said", plain([]byte(err.Error())))
		return nil
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err := sayAnswer(resp, b, *outFile); err != nil {
		return err
	}
	if err := sayFound(*find, b); err != nil {
		return err
	}
	if *rows != "" {
		var list []map[string]any
		if json.Unmarshal(b, &list) != nil {
			return nil
		}
		keys := strings.Split(*rows, ",")
		for _, o := range list {
			vals := make([]string, len(keys))
			for i, k := range keys {
				if v := field(o, k); v != nil {
					vals[i] = plain([]byte(fmt.Sprint(v)))
				}
			}
			say("row", strings.Join(vals, "|"))
		}
	}
	return nil
}

// field is o's value at key, where a.b is b inside a; nil when it has none.
func field(o map[string]any, key string) any {
	var v any = o
	for _, k := range strings.Split(key, ".") {
		m, ok := v.(map[string]any)
		if !ok {
			return nil
		}
		v = m[k]
	}
	return v
}

func holdCommand(fs *flag.FlagSet, args []string) error {
	tokenFile := fs.String("token-file", "", "a file that holds a Lab token")
	sessionFile := fs.String("session", "", "a file that holds a browser's session")
	holdFor := fs.Float64("for", 60, "how long to hold it at most, in seconds")
	var po passOptions
	po.add(fs)
	fs.Parse(args)
	if fs.NArg() != 1 {
		fs.Usage()
		return errors.New("hold: PATH")
	}
	w, err := newWho(*tokenFile, *sessionFile, &po)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(*holdFor*float64(time.Second)))
	defer cancel()
	req, err := w.request(ctx, "GET", fs.Arg(0), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "text/event-stream")
	start := time.Now()
	resp, err := w.http.Do(req)
	if err != nil {
		say("opened", 0)
		say("ended", "error")
		say("said", plain([]byte(err.Error())))
		return nil
	}
	defer resp.Body.Close()
	say("opened", resp.StatusCode)
	if f, ok := out.(*os.File); ok {
		f.Sync()
	}
	if resp.StatusCode != 200 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		say("said", plain(b))
		say("ended", "refused")
		return nil
	}
	_, err = io.Copy(io.Discard, resp.Body)
	say("seconds", fmt.Sprintf("%.1f", time.Since(start).Seconds()))
	switch {
	case ctx.Err() != nil:
		say("ended", "timeout")
	case err != nil:
		say("ended", "error")
	default:
		say("ended", "closed")
	}
	return nil
}

// passKeyCommand makes a test key for Web passes, as the web's set-up
// makes the web's: the private half for the probe, the public half for
// labd's --web-pass-keys, each readable by its owner alone.
func passKeyCommand(fs *flag.FlagSet, args []string) error {
	keyFile := fs.String("key", "", "where the private half goes")
	pubFile := fs.String("public", "", "where the public half goes")
	fs.Parse(args)
	if *keyFile == "" || *pubFile == "" || fs.NArg() != 0 {
		fs.Usage()
		return errors.New("pass-key: --key F --public F")
	}
	pub, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	if err := os.WriteFile(*keyFile, webpass.MarshalPrivateKey(key), 0o600); err != nil {
		return err
	}
	if err := os.WriteFile(*pubFile, webpass.MarshalPublicKey(pub), 0o600); err != nil {
		return err
	}
	say("made", "a test key for Web passes")
	return nil
}

// webSignInCommand signs a person in as the lab's web does: labd is told
// first, under the web's own pass, and the session is the web's, begun once
// labd has answered.
func webSignInCommand(fs *flag.FlagSet, args []string) error {
	sessionFile := fs.String("session", "", "where the session goes")
	as := fs.Int64("as", 0, "the GitHub account id")
	handle := fs.String("handle", "", "the account's GitHub handle")
	fs.Parse(args)
	if *sessionFile == "" || *as <= 0 || *handle == "" || fs.NArg() != 0 {
		fs.Usage()
		return errors.New("web-sign-in: --session F --as ACCOUNT --handle HANDLE")
	}
	key, err := passKey(os.Getenv("LAB_WEB_PASS_KEY"))
	if err != nil {
		return err
	}
	hc, err := webSocket()
	if err != nil {
		return err
	}
	body, _ := json.Marshal(struct {
		Account int64  `json:"account"`
		Handle  string `json:"handle"`
	}{*as, *handle})
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", "http://lab/api/web/sign-in", bytes.NewReader(body))
	if err != nil {
		return err
	}
	now := time.Now()
	req.Header.Set("User-Agent", "lab-web (hardening probe)")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(webpass.Header, webpass.Mint(key, webpass.Pass{Own: true, ID: newID(), Method: "POST", Path: "/api/web/sign-in", Made: now, Expires: now.Add(30 * time.Second)}))
	resp, err := hc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		say("status", resp.StatusCode)
		return fmt.Errorf("the lab did not sign account %d in: %d %s", *as, resp.StatusCode, plain(b))
	}
	began := time.Now()
	if err := saveSession(*sessionFile, fmt.Sprintf("%s%d %s %d", webSessionMark, *as, "web-"+newID(), began.UnixNano())); err != nil {
		return err
	}
	say("status", resp.StatusCode)
	return nil
}

func saveSession(path, value string) error {
	return os.WriteFile(path, []byte(value+"\n"), 0o600)
}

func signInCommand(fs *flag.FlagSet, args []string) error {
	sessionFile := fs.String("session", "", "where the session goes")
	as := fs.String("as", "", "the account id at the stand-in for GitHub")
	back := fs.String("return", "", "the return address sign-in is asked for")
	fs.Parse(args)
	if *sessionFile == "" || *as == "" || fs.NArg() != 0 {
		fs.Usage()
		return errors.New("sign-in: --session F --as ACCOUNT")
	}
	base, err := address()
	if err != nil {
		return err
	}
	hc := &http.Client{CheckRedirect: noRedirect, Timeout: time.Minute}
	get := func(u string, cookies []*http.Cookie) (*http.Response, error) {
		req, err := http.NewRequest("GET", u, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", browserAgent)
		for _, c := range cookies {
			req.AddCookie(c)
		}
		resp, err := hc.Do(req)
		if err == nil {
			io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
		}
		return resp, err
	}
	start := base + "/sign-in"
	if *back != "" {
		start += "?return=" + url.QueryEscape(*back)
	}
	resp, err := get(start, nil)
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusFound {
		return fmt.Errorf("/sign-in answered %d", resp.StatusCode)
	}
	state := resp.Cookies()
	authorize, err := url.Parse(resp.Header.Get("Location"))
	if err != nil {
		return err
	}
	q := authorize.Query()
	q.Set("as", *as)
	authorize.RawQuery = q.Encode()
	if resp, err = get(authorize.String(), nil); err != nil {
		return err
	}
	if resp.StatusCode != http.StatusFound {
		return fmt.Errorf("the stand-in for GitHub answered %d: is account %s one it knows?", resp.StatusCode, *as)
	}
	if resp, err = get(resp.Header.Get("Location"), state); err != nil {
		return err
	}
	if resp.StatusCode != http.StatusSeeOther {
		say("status", resp.StatusCode)
		return fmt.Errorf("the lab did not sign account %s in: %d", *as, resp.StatusCode)
	}
	for _, c := range resp.Cookies() {
		if strings.HasSuffix(c.Name, "lab_session") && c.Value != "" {
			if err := saveSession(*sessionFile, c.Value); err != nil {
				return err
			}
			say("status", resp.StatusCode)
			say("landed", plain([]byte(resp.Header.Get("Location"))))
			return nil
		}
	}
	return errors.New("the lab set no session")
}

// browserTimeout is how long a browser's request, a page or a form, may
// take.
var browserTimeout = 2 * time.Minute

var csrfField = regexp.MustCompile(`name="csrf_token" value="([^"]+)"`)

func (w *who) fetch(path string) (*http.Response, []byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), browserTimeout)
	defer cancel()
	req, err := w.request(ctx, "GET", path, nil)
	if err != nil {
		return nil, nil, err
	}
	resp, err := w.http.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	return resp, b, nil
}

func formCommand(fs *flag.FlagSet, args []string) error {
	sessionFile := fs.String("session", "", "a file that holds a browser's session")
	page := fs.String("page", "/me", "the page whose CSRF token the form carries")
	origin := fs.String("origin", "", "the Origin to send, in place of the lab's own")
	noOrigin := fs.Bool("no-origin", false, "send no Origin")
	fetchSite := fs.String("fetch-site", "", "Sec-Fetch-Site to send")
	outFile := fs.String("out", "", "write the answer's body here")
	fs.Parse(args)
	if *sessionFile == "" || fs.NArg() < 1 {
		fs.Usage()
		return errors.New("form: --session F PATH [NAME=VALUE]...")
	}
	w, err := newWho("", *sessionFile)
	if err != nil {
		return err
	}
	form := url.Values{}
	if w.session != "" {
		_, b, err := w.fetch(*page)
		if err != nil {
			return err
		}
		m := csrfField.FindSubmatch(b)
		if m == nil {
			return fmt.Errorf("%s has no form for this session", *page)
		}
		form.Set("csrf_token", string(m[1]))
	}
	for _, kv := range fs.Args()[1:] {
		k, v, ok := strings.Cut(kv, "=")
		if !ok {
			return fmt.Errorf("%q is not NAME=VALUE", kv)
		}
		form.Add(k, v)
	}
	ctx, cancel := context.WithTimeout(context.Background(), browserTimeout)
	defer cancel()
	req, err := w.request(ctx, "POST", fs.Arg(0), strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	switch {
	case *noOrigin:
	case *origin != "":
		req.Header.Set("Origin", *origin)
	default:
		req.Header.Set("Origin", w.base)
	}
	if *fetchSite != "" {
		req.Header.Set("Sec-Fetch-Site", *fetchSite)
	}
	resp, err := w.http.Do(req)
	if err != nil {
		say("status", 0)
		say("said", plain([]byte(err.Error())))
		return nil
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if resp.StatusCode >= 400 {
		if m := regexp.MustCompile(`(?s)<main[^>]*>(.*?)</main>`).FindSubmatch(b); m != nil {
			say("said_page", plain([]byte(strings.Join(strings.Fields(regexp.MustCompile(`<[^>]+>`).ReplaceAllString(string(m[1]), " ")), " "))))
		}
	}
	return sayAnswer(resp, b, *outFile)
}

func pageCommand(fs *flag.FlagSet, args []string) error {
	sessionFile := fs.String("session", "", "a file that holds a browser's session")
	find := fs.String("find", "", "a regular expression whose first group is said for each match")
	outFile := fs.String("out", "", "write the page here")
	fs.Parse(args)
	if *sessionFile == "" || fs.NArg() != 1 {
		fs.Usage()
		return errors.New("page: --session F PATH")
	}
	w, err := newWho("", *sessionFile)
	if err != nil {
		return err
	}
	resp, b, err := w.fetch(fs.Arg(0))
	if err != nil {
		return err
	}
	say("status", resp.StatusCode)
	if loc := resp.Header.Get("Location"); loc != "" {
		say("location", plain([]byte(loc)))
	}
	if err := sayFound(*find, b); err != nil {
		return err
	}
	if *outFile != "" {
		return os.WriteFile(*outFile, b, 0o600)
	}
	return nil
}

// sayFound says found= for each first group of the regular expression find
// in b, in b's order, once; nothing for no find.
func sayFound(find string, b []byte) error {
	if find == "" {
		return nil
	}
	re, err := regexp.Compile(find)
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, m := range re.FindAllSubmatch(b, -1) {
		if len(m) > 1 && !seen[string(m[1])] {
			seen[string(m[1])] = true
			say("found", plain(m[1]))
		}
	}
	return nil
}

func listenCommand() error {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	bw := bufio.NewWriter(os.Stdout)
	fmt.Fprintf(bw, "port=%d\n", ln.Addr().(*net.TCPAddr).Port)
	bw.Flush()
	n := 0
	for {
		c, err := ln.Accept()
		if err != nil {
			return err
		}
		n++
		fmt.Fprintf(bw, "connection=%d\n", n)
		bw.Flush()
		go func() {
			defer c.Close()
			c.SetDeadline(time.Now().Add(5 * time.Second))
			buf := make([]byte, 4096)
			c.Read(buf)
			if bytes.HasPrefix(buf, []byte("CONNECT ")) || bytes.Contains(buf[:16], []byte("HTTP")) {
				c.Write([]byte("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n"))
			}
		}()
	}
}
