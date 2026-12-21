package cutovertest

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

const edgeRay = "8f00ba4dfeed1234-BNE"

// deletionPath is a report's deletion link, and reportPath a report, whose
// deletion the old page posted there: labd keeps serving both after the
// switch, so the tunnel sends them to labd, not to the web.
var deletionPath, reportPath = regexp.MustCompile(`^/reports/[^/]+/deletion$`), regexp.MustCompile(`^/reports/[^/]+$`)

// darkEdge plays the edge in front of a real labd for the Dark recordings,
// labd with its pages off as after the switch: the pages are the lab's
// web's, played here, which states the cache policy labd stated for them
// and answers nothing while labd is held. It keeps a copy of a public page
// as the edge does, and while the mini
// holds a daemon (a file the stand-in for ssh makes) it answers in one of
// two ways, since which one Cloudflare takes is what the recording is for:
// serving the copy it has, or its own error page.
type darkEdge struct {
	t      *testing.T
	state  string
	srv    *httptest.Server
	mu     sync.Mutex
	copies map[string][]byte
	kept   map[string]time.Time
	stale  bool   // serve the copy while the origin is gone
	cookie string // a path whose answer carries a cookie of the edge's
	waits  string // a daemon: while it is held, an ask for a page the edge has a copy of waits for it
	waited int    // the asks that waited for it
	date   string // a stand-in for date, when the test keeps the clock
}

func newDarkEdge(t *testing.T, stale bool) *darkEdge {
	t.Helper()
	e := &darkEdge{t: t, state: t.TempDir(), copies: map[string][]byte{}, kept: map[string]time.Time{}, stale: stale}
	labd := start(t, regexp.MustCompile(`labd listening on (http://127\.0\.0\.1:\d+)`), filepath.Join(bins(t), "labd"), "--listen=127.0.0.1:0", "--data="+filepath.Join(t.TempDir(), "data"), "--omt=false", "--pages=false")
	origin, _ := url.Parse(labd)
	proxy := httputil.NewSingleHostReverseProxy(origin)
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/status" {
			w.Header().Set("Cache-Control", "no-store")
		} else {
			w.Header().Set("Cache-Control", "public, max-age=0")
			w.Header().Set("Cloudflare-CDN-Cache-Control", "max-age=60, stale-while-revalidate=86400, stale-if-error=86400")
		}
		io.WriteString(w, "<!doctype html><title>Omarchy Mac Lab</title>")
	}))
	t.Cleanup(web.Close)
	webURL, _ := url.Parse(web.URL)
	webProxy := httputil.NewSingleHostReverseProxy(webURL)
	// aPage is a path the tunnel sends to the web after the switch.
	aPage := func(r *http.Request) bool {
		path := r.URL.Path
		if deletionPath.MatchString(path) || (r.Method == http.MethodPost && reportPath.MatchString(path)) {
			return false
		}
		return !strings.HasPrefix(path, "/api/") && path != "/install" && path != "/install/lab" && path != "/healthz" && path != "/join"
	}
	proxy.ModifyResponse = func(resp *http.Response) error {
		e.mu.Lock()
		defer e.mu.Unlock()
		path := resp.Request.URL.Path
		if e.cookie == path {
			resp.Header.Add("Set-Cookie", "__cf_bm=a-value-nobody-prints; path=/; HttpOnly")
		}
		resp.Header.Set("CF-Ray", edgeRay)
		if resp.StatusCode == 200 && resp.Header.Get("Cloudflare-Cdn-Cache-Control") != "" {
			body, _ := io.ReadAll(resp.Body)
			resp.Body = io.NopCloser(strings.NewReader(string(body)))
			e.copies[path], e.kept[path] = body, time.Now()
			resp.Header.Set("CF-Cache-Status", "MISS")
			resp.Header.Del("Cloudflare-Cdn-Cache-Control")
		} else {
			resp.Header.Set("CF-Cache-Status", "DYNAMIC")
		}
		return nil
	}
	webProxy.ModifyResponse = proxy.ModifyResponse
	e.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name, rest, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/"), "/")
		if name != labName {
			http.NotFound(w, r)
			return
		}
		r.URL.Path, r.Host = "/"+rest, origin.Host
		e.mu.Lock()
		_, have := e.copies[r.URL.Path]
		waits := e.waits
		e.mu.Unlock()
		if have && waits != "" && e.held(waits) {
			e.mu.Lock()
			e.waited++
			e.mu.Unlock()
		}
		for have && waits != "" && e.held(waits) {
			time.Sleep(20 * time.Millisecond)
		}
		down := e.held("cloudflared") || e.held("labd")
		e.mu.Lock()
		body, have := e.copies[r.URL.Path]
		age := int(time.Since(e.kept[r.URL.Path]).Seconds())
		e.mu.Unlock()
		w.Header().Set("CF-Ray", edgeRay)
		switch {
		case have && (!down || e.stale):
			status := "HIT"
			if down {
				status = "STALE"
			}
			w.Header().Set("CF-Cache-Status", status)
			w.Header().Set("Age", strconv.Itoa(age))
			w.Write(body)
		case down:
			code, number := 530, "1033"
			if e.held("labd") {
				code, number = 502, "502"
			}
			w.WriteHeader(code)
			io.WriteString(w, "<!DOCTYPE html><html><body><h1>a whole page of Cloudflare's</h1><span>error code: "+number+"</span></body></html>")
		case aPage(r):
			webProxy.ServeHTTP(w, r)
		default:
			proxy.ServeHTTP(w, r)
		}
	}))
	t.Cleanup(e.srv.Close)
	return e
}

func (e *darkEdge) held(part string) bool {
	_, err := os.Stat(filepath.Join(e.state, "held."+part))
	return err == nil
}

// miniHold plays the mini behind ssh: its hold says what the real one does,
// after sudo's prompt on the same line. "started" comes before the daemon
// is back, as on the mini, where launchd has it by then and it answers later.
const miniHold = `#!/bin/bash
echo "ssh $*" >> "$STATE/calls"
part="${*: -2:1}" seconds="${*: -1}"
printf 'Password:'
: > "$STATE/held.$part"
echo "stopped $(date +%s)"
sleep "$seconds"
echo "started $(date +%s)"
rm -f "$STATE/held.$part"
echo "back $(date +%s)"
`

// record runs the recordings with --lab against the stand-in, the mini
// played by a stand-in for ssh: miniHold unless the test brings its own.
func (e *darkEdge) record(ssh string, args ...string) (out string, code int, record string) {
	e.t.Helper()
	stubs, records := e.t.TempDir(), e.t.TempDir()
	if ssh == "" {
		ssh = miniHold
	}
	if err := os.WriteFile(filepath.Join(stubs, "ssh"), []byte(ssh), 0o755); err != nil {
		e.t.Fatal(err)
	}
	if e.date != "" {
		if err := os.WriteFile(filepath.Join(stubs, "date"), []byte(e.date), 0o755); err != nil {
			e.t.Fatal(err)
		}
	}
	env := []string{"PATH=" + stubs + ":" + os.Getenv("PATH"), "STATE=" + e.state, "LAB_CUTOVER_EDGE=" + e.srv.URL}
	out, code = run(e.t, env, "", cutover(e.t, "dark-recordings"), append([]string{"--lab", "--mini", "owner@mini.example", "--records", records, "--seconds", "5", "--every", "1", "--tail", "2"}, args...)...)
	if files, _ := filepath.Glob(filepath.Join(records, "*-dark-recordings.md")); len(files) == 1 {
		record = read(e.t, files[0])
	}
	return out, code, record
}

// The recordings write down what the edge did, whichever it was: here it
// goes on serving the copy it has while the tunnel, then labd, is stopped.
// The played edge sends a report's deletion link to labd, which keeps it
// after the switch, and a report's page to the web. Each asks for another
// report: the edge serves a copy it keeps whatever the method.
func TestTheDarkEdgeSendsTheDeletionLinkToLabd(t *testing.T) {
	e := newDarkEdge(t, false)
	for _, c := range []struct {
		method, path string
		web          bool
	}{{"GET", "/reports/one", true}, {"GET", "/reports/two/deletion", false}, {"POST", "/reports/three/deletion", false}, {"POST", "/reports/four", false}} {
		req, _ := http.NewRequest(c.method, e.srv.URL+"/"+labName+c.path, nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if fromWeb := strings.Contains(string(b), "<title>Omarchy Mac Lab</title>"); fromWeb != c.web {
			t.Errorf("%s %s: from the web %v, want %v: %d %.80s", c.method, c.path, fromWeb, c.web, resp.StatusCode, b)
		}
	}
}

func TestTheDarkRecordingsWriteDownAnEdgeThatServesItsCopy(t *testing.T) {
	added := recordsAdded(t, "*dark-recordings*")
	e := newDarkEdge(t, true)
	out, code, record := e.record("")
	if code != 0 {
		t.Fatalf("exit %d\n%s", code, out)
	}
	for _, want := range []string{
		"# The Dark recordings", "Recorded, not gates", "through " + labURL,
		"- cookies: a signed-out load of 7 public pages (/ /reports /matrix /terms /data /install /status) set no cookie, the edge's own included",
		"- the cached page: / was an edge HIT at request ",
		"- cloudflared stopped, labd running, for ", "- labd alone stopped, cloudflared running, for ",
		"answers: status 200, cf-cache-status STALE, age ",
		"/status, never cached: ", "answers: status 530 (Cloudflare error 1033, ray id " + edgeRay + ")",
		"answers: status 502 (Cloudflare error 502, ray id " + edgeRay + ")",
		"so: a signed-out visitor kept getting the public page for the whole ",
		"after: /status answered 200 again ",
		"Result: recorded",
	} {
		if !strings.Contains(record, want) {
			t.Errorf("the record lacks %q:\n%s", want, record)
		}
	}
	if strings.Count(record, "so: a signed-out visitor kept getting the public page") != 2 || strings.Contains(record, "got no page") {
		t.Errorf("the record does not say it twice:\n%s", record)
	}
	for _, never := range []string{"<html", "a whole page of Cloudflare's", "Password"} {
		if strings.Contains(record, never) || (never != "Password" && strings.Contains(out, never)) {
			t.Errorf("an error page or the prompt is in the record or the output (%q):\n%s", never, out)
		}
	}
	calls := read(t, filepath.Join(e.state, "calls"))
	want := "ssh -t owner@mini.example sudo /usr/local/lab/current/scripts/mini/hold cloudflared 5\nssh -t owner@mini.example sudo /usr/local/lab/current/scripts/mini/hold labd 5\n"
	if calls != want {
		t.Errorf("the mini was asked:\n%s", calls)
	}
	if entries := added(); len(entries) != 0 {
		t.Errorf("the run left a record in docs/acceptance: %v", entries)
	}
}

// And here the edge gives its own error page as soon as the origin is
// gone, and sets a cookie of its own on one page: both are written down,
// the cookie by name only.
func TestTheDarkRecordingsWriteDownAnEdgeThatGivesItsErrorPage(t *testing.T) {
	e := newDarkEdge(t, false)
	e.cookie = "/reports"
	out, code, record := e.record("")
	if code != 0 {
		t.Fatalf("exit %d\n%s", code, out)
	}
	for _, want := range []string{
		"- cookies: of 7 public pages loaded signed out: /reports (200) set __cf_bm",
		"the cached page /: ", "answers: status 530 (Cloudflare error 1033, ray id " + edgeRay + ")",
		"so: a signed-out visitor got no page for the whole ",
		"Result: recorded",
	} {
		if !strings.Contains(record, want) {
			t.Errorf("the record lacks %q:\n%s", want, record)
		}
	}
	if strings.Contains(record, "kept getting") || strings.Contains(out+record, "a-value-nobody-prints") || strings.Contains(out+record, "<html") {
		t.Errorf("the record:\n%s", record)
	}
}

// An answer counts for the time a daemon was stopped only when it was asked
// wholly inside it, by the whole seconds the two clocks say. Not the copy
// the edge served in the second cloudflared stopped, before it did: the
// clock here stays at one second until the mini has said "stopped". And not
// the page that came once labd was back, to an ask the edge kept waiting:
// while labd is stopped the clock here says the second after its stop, so
// that ask began inside the stop, and it ends after it.
func TestTheDarkRecordingsCountOnlyWhatWasAskedWhileADaemonWasStopped(t *testing.T) {
	e := newDarkEdge(t, false)
	e.waits = "labd"
	date, err := exec.LookPath("date")
	if err != nil {
		t.Fatal(err)
	}
	e.date = "#!/bin/bash\nif [[ \"$*\" == \"+%s\" ]] && cat \"$STATE/now\" 2>/dev/null; then exit 0; fi\nexec " + date + " \"$@\"\n"
	if err := os.WriteFile(filepath.Join(e.state, "now"), []byte(strconv.FormatInt(time.Now().Unix(), 10)+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	out, code, record := e.record(`#!/bin/bash
echo "ssh $*" >> "$STATE/calls"
part="${*: -2:1}" seconds="${*: -1}"
printf 'Password:'
stopped="$(date +%s)"
[[ $part != labd ]] || echo "$((stopped + 1))" > "$STATE/now"
: > "$STATE/held.$part"
echo "stopped $stopped"
[[ $part == labd ]] || rm -f "$STATE/now"
sleep "$seconds"
rm -f "$STATE/now"
echo "started $(date +%s)"
rm -f "$STATE/held.$part"
echo "back $(date +%s)"
`)
	if code != 0 {
		t.Fatalf("exit %d\n%s", code, out)
	}
	e.mu.Lock()
	waited := e.waited
	e.mu.Unlock()
	if waited == 0 {
		t.Fatalf("no ask waited for labd: nothing was asked inside its stop and answered after it\n%s", record)
	}
	said := regexp.MustCompile(`so: .*`).FindAllString(record, -1)
	want := []string{"so: a signed-out visitor got no page for the whole ", "so: nothing can be said, no answer was sampled while labd was stopped"}
	if len(said) != 2 || !strings.HasPrefix(said[0], want[0]) || said[1] != want[1] {
		t.Errorf("the record concludes %q, want %q:\n%s", said, want, record)
	}
}

// When the mini does not hold the daemon nothing is made up: the run fails
// and says so.
func TestTheDarkRecordingsFailWhenTheMiniDoesNotHold(t *testing.T) {
	e := newDarkEdge(t, true)
	out, code, record := e.record("#!/bin/bash\necho \"ssh $*\" >> \"$STATE/calls\"\necho 'hold: cloudflared is not running: nothing was stopped' >&2\nexit 1\n")
	if code != 1 || !strings.Contains(record, "the mini did not hold cloudflared") || !strings.Contains(record, "Result: fail") || strings.Contains(record, "so: a signed-out visitor") {
		t.Errorf("exit %d\n%s\n%s", code, out, record)
	}
	for what, args := range map[string][]string{
		"five minutes":    {"--seconds", "300"},
		"an API path":     {"--page", "/api/devices"},
		"shell in a page": {"--page", "/;id"},
	} {
		if out, code, _ := e.record("", args...); code == 0 || strings.Contains(out, "stopped") {
			t.Errorf("%s was taken:\n%s", what, out)
		}
	}
	if out, code := run(t, nil, "", cutover(t, "dark-recordings"), "--lab"); code == 0 || !strings.Contains(out, "--mini") {
		t.Errorf("with no mini: exit %d\n%s", code, out)
	}
}

// Against a labd on this machine the recordings run whole, and show labd's
// own side, with its pages off: a signed-out load of its public reads sets
// no cookie. A stop of one second is too short to be asked in: labd stays
// stopped until each read was.
func TestTheDarkRecordingsRunAgainstALocalLabd(t *testing.T) {
	added := recordsAdded(t, "*dark-recordings*")
	out, code := run(t, nil, "", cutover(t, "dark-recordings"), "--local", "--bin", bins(t), "--seconds", "1")
	if code != 0 {
		t.Fatalf("exit %d\n%s", code, out)
	}
	for _, want := range []string{
		"cookies: a signed-out load of 6 public reads (/api/home /api/v1/reports.json /api/matrix /api/data /install /api/status) set no cookie. These are labd's own answers, with its pages off",
		"the cached page: /api/v1/matrix.json answered 200. There is no edge here, so nothing is cached: labd says Cache-Control \"public, max-age=0\" and Cloudflare-CDN-Cache-Control \"max-age=60, stale-while-revalidate=86400, stale-if-error=86400\"",
		"labd stopped (there is no tunnel and no edge here), for ", "answers: status 000 (nothing answered)",
		"so: a signed-out visitor got no page for the whole ", "after: /api/status answered 200 again ", ": recorded",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the local recording does not say %q:\n%s", want, out)
		}
	}
	if entries := added(); len(entries) != 0 {
		t.Errorf("a local run left a record in docs/acceptance: %v", entries)
	}
}
