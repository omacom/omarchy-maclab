package server

import (
	"context"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"log"
	"maps"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/roles"
)

// Every route says what it asks of a Mac, and the ones that ask something
// ask may: no handler or page decides for itself who may act on a Mac.

// routeReaches is every route labd serves, the API's and the pages', and
// who may reach it: a reach, or a page's roles.Access.
func routeReaches(s *Server) map[string]any {
	reaches := map[string]any{}
	for _, rt := range s.apiRoutes() {
		reaches[rt.pattern] = rt.reach
	}
	for _, p := range pageRoutes {
		reaches[p.pattern] = p.who
	}
	return reaches
}

// outOfTheLab is the pattern of each route the serial console's 410 serves.
func outOfTheLab(s *Server) map[string]bool {
	gone, no := map[string]bool{}, reflect.ValueOf(s.hNoConsole).Pointer()
	for _, rt := range s.apiRoutes() {
		if reflect.ValueOf(rt.h).Pointer() == no {
			gone[rt.pattern] = true
		}
	}
	return gone
}

// allPatterns is the pattern of every route labd serves.
func allPatterns(s *Server) []string {
	return slices.Sorted(maps.Keys(routeReaches(s)))
}

// noActOnAMac is every route that is not registered with an act (macActs),
// under why it asks may nothing. A new route is added here, or to macActs
// with the act its handler asks may about.
var noActOnAMac = map[string]string{
	"it only reads what Scope shows the caller: sees and seesJob say which Macs and jobs": `
		GET /api/devices, GET /api/devices/{name}, GET /api/devices/{name}/leases, GET /api/devices/{name}/oob,
		GET /api/devices/{name}/audit, GET /api/devices/{name}/execs, GET /api/devices/{name}/macos, GET /api/devices/{name}/macos-runs,
		GET /api/devices/{name}/sign-in/{id}, GET /api/jobs, GET /api/jobs/{id}, GET /api/jobs/{id}/wait, GET /api/jobs/{id}/log, GET /api/jobs/{id}/files/{name...},
		GET /api/recovery, GET /api/mesa, GET /api/retired, GET /api/gate/{kernel}, GET /api/installed, GET /api/installed/{release},
		GET /jobs, GET /compares, GET /compares/{id}, GET /api/compares, GET /api/compares/{id}, GET /api/me`,
	"it only reads: the Macs it lists, and what it offers of each, are asked of may Mac by Mac": `
		GET /api/macs, GET /api/fleet-own, GET /api/job-list, GET /api/my-macs`,
	"its reach is the whole decision: a Maintainer's to do on any Mac, with or without a Lease": `
		PATCH /api/devices/{name}, DELETE /api/devices/{name}, POST /api/devices/{name}/end-enrollment, POST /people/{id}/enrollments/{mac}/end,
		POST /api/devices/{name}/artifact-grants, POST /macs/{name}/handle, POST /api/macos/enroll-tokens,
		POST /api/jobs/{id}/exclude, DELETE /api/jobs/{id}/exclude,
		POST /api/compares/{id}/publish, POST /compares/{id}/publish, POST /api/people/{id}/enrollments/{mac}/end`,
	"the Mac's own agent, its macOS runner, the Builder or a Mac that is joining asks, by its own secret": `
		POST /api/agent/enroll, POST /api/agent/checkin, POST /api/agent/report, GET /api/agent/enrollment, POST /api/agent/left,
		GET /api/agent/artifacts/{sha}, POST /api/agent/leave, GET /api/agent/published, POST /api/agent/screen,
		GET /api/agent/lab-agent, GET /api/agent/lab-agent.sig, POST /api/agent/macos-started, POST /api/agent/performance/{run}/results,
		GET /api/join/lab-agent, GET /api/join/lab-agent.sig, GET /api/join/terms, POST /api/join/check,
		POST /api/lend/start, POST /api/lend/session/proof, GET /api/lend/session,
		POST /api/macos/runner/enroll, GET /api/macos/runner/poll, GET /api/macos/runner/artifacts/{sha}, POST /api/macos/runner/attendance,
		POST /api/macos/runner/performance/{run}/results,
		POST /api/builder/poll, POST /api/builder/builds/{id}/progress, POST /api/builder/builds/{id}/done, POST /api/builder/artifacts,
		POST /api/builder/artifacts/uploads, PUT /api/builder/artifacts/uploads/{sha}/parts/{n}, POST /api/builder/artifacts/uploads/{sha}/close,
		GET /api/builder/artifacts/{sha}, GET /api/builder/self`,
	"the serial console, out of the lab: 410 to everyone": `
		GET /api/devices/{name}/serial, GET /api/devices/{name}/console, POST /api/devices/{name}/console, POST /api/devices/{name}/console/arm`,
	"it asks nothing of a Mac of the lab": `
		GET /api/auth, GET /sign-in, GET /sign-in/mac/{id}, GET /api/sign-in/mac/{id}, POST /sign-out, GET /healthz, GET /install, GET /install/lab, GET /join,
		POST /api/volunteer, GET /api/volunteer/lab-agent, GET /api/maintainers, POST /api/maintainers, DELETE /api/maintainers/{name},
		POST /api/docs/hook, POST /api/docs/sync,
		POST /api/v1/reports, POST /api/v1/tester_bindings, POST /api/v1/tester_requests, GET /reports/{id}, GET /reports/{id}/deletion, POST /reports/{id}/deletion, POST /reports/{id},
		GET /api/v1/reports, GET /api/v1/reports.json, GET /api/v1/reports.csv, GET /api/v1/checks, GET /api/v1/checks.csv,
		GET /api/v1/matrix, GET /api/v1/matrix.json, GET /api/v1/benchmarks, GET /api/v1/benchmarks.json,
		GET /api/v1/aurora, GET /api/v1/aurora.json, GET /api/v1/performance.json,
		GET /api/controllers, POST /api/controllers, DELETE /api/controllers/{name}, POST /api/enroll-tokens, DELETE /api/enroll-tokens/{name},
		GET /api/builds, GET /api/builds/{id}, GET /api/builds/{id}/log, GET /api/builds/{id}/files/{name}, POST /api/builds/{id}/cancel,
		GET /api/builders, POST /api/builders, DELETE /api/builders/{name}, POST /api/sets, POST /api/sets/capture, GET /api/sets, GET /api/sets/{name},
		POST /api/installed/{release}/verdict, POST /releases/{release}/verdict,
		GET /{$}, GET /status, GET /terms, GET /data, GET /features, GET /features/{id}, GET /gaps, GET /aurora, GET /matrix,
		GET /models, GET /models/{board}, GET /performance, GET /performance/{board}/{cores}, GET /benchmarks, GET /candidates, GET /candidates/{set},
		GET /api/aurora, GET /api/results/reports, GET /api/results/reports/{id}, GET /api/home, GET /api/matrix, GET /api/gaps, GET /api/features, GET /api/features/{id}, GET /api/models, GET /api/models/{board},
		GET /api/candidates, GET /api/candidates/{set}, GET /api/performance, GET /api/performance/{board}/{cores}, GET /api/data,
		GET /reports, POST /reports/{id}/hide, POST /reports/{id}/show, POST /reports/{id}/delete,
		GET /builds, GET /builds/{id}, POST /builds/{id}/cancel, GET /builds/sets, GET /builds/sets/{name},
		GET /lend, POST /lend/request, POST /lend/request/withdraw, GET /lend/confirm, POST /lend/confirm, POST /lend/confirm/approve, POST /lend/confirm/cancel,
		POST /my-macs/accept-terms, GET /me, POST /me/tokens, POST /me/tokens/{token}/revoke, POST /me/tokens/{token}/renew,
		POST /me/sign-out-everywhere, POST /me/end-all-access, POST /me/forget, POST /me/macs/{signin}/sign-out,
		GET /people, POST /people/mark, POST /people/{id}/m-team, POST /people/{id}/m-team/remove, POST /people/{id}/maintainer, POST /people/{id}/maintainer/remove,
		POST /people/{id}/block, POST /people/{id}/unblock, POST /people/{id}/forget, POST /people/{id}/cap,
		POST /people/{id}/request/approve, POST /people/{id}/request/decline, POST /people/{id}/macs/{signin}/sign-out,
		POST /people/{account}/tokens/{token}/revoke, POST /people/{account}/end-all-access,
		GET /api/people, GET /api/people/{id}, POST /api/people/mark, POST /api/people/{id}/m-team, POST /api/people/{id}/m-team/remove,
		POST /api/people/{id}/maintainer, POST /api/people/{id}/maintainer/remove, POST /api/people/{id}/block, POST /api/people/{id}/unblock,
		POST /api/people/{id}/forget, POST /api/people/{id}/cap, POST /api/people/{id}/request/approve, POST /api/people/{id}/request/decline,
		POST /api/people/{id}/macs/{signin}/sign-out, POST /api/people/{account}/tokens/{token}/revoke, POST /api/people/{account}/end-all-access,
		GET /api/status, GET /api/reports, GET /api/reports/{id}, POST /api/reports/{id}/hide, POST /api/reports/{id}/show, POST /api/reports/{id}/delete,
		GET /api/me/account, POST /api/me/tokens, POST /api/me/tokens/{token}/renew, POST /api/me/tokens/{token}/revoke, POST /api/me/macs/{signin}/sign-out,
		POST /api/me/sign-out-everywhere, POST /api/me/end-all-access, POST /api/me/forget,
		GET /api/terms, GET /api/lend, POST /api/lend/request, POST /api/lend/request/withdraw, GET /api/lend/confirm, POST /api/lend/confirm,
		POST /api/lend/confirm/approve, POST /api/lend/confirm/cancel, POST /api/my-macs/accept-terms`,
	"the lab's web asks for itself, with its own pass, of no Mac": `
		POST /api/web/sign-in, POST /api/web/sessions/ended, GET /api/web/cuts, DELETE /api/web/cuts/{id}`,
}

// noActHolds is what a reason of noActOnAMac asks of each route listed
// under it, by the reason's first words: its method, who may reach it, or
// that the serial console's 410 is what serves it (gone). A route that names
// a Mac is excused as only reading, or as a Maintainer's on any Mac, only
// once it was looked at and found so (readsOfAMac, recordsOfAMac); a Mac's
// own secret asks only on its own paths (asksBySecret).
var noActHolds = map[string]func(pattern string, reach any, gone bool) bool{
	"it only reads": func(pattern string, _ any, _ bool) bool {
		return strings.HasPrefix(pattern, "GET ") && (!namesAMac(pattern) || readsOfAMac[pattern])
	},
	"its reach is the whole decision": func(pattern string, reach any, _ bool) bool {
		return (reach == maintainers || reach == roles.Maintainers) && (!namesAMac(pattern) || recordsOfAMac[pattern])
	},
	"the Mac's own agent": func(pattern string, reach any, _ bool) bool {
		for _, prefix := range asksBySecret[reach] {
			if strings.HasPrefix(pattern, prefix) {
				return true
			}
		}
		return false
	},
	"the serial console":   func(_ string, reach any, gone bool) bool { return gone && reach == team },
	"it asks nothing of a": func(pattern string, _ any, _ bool) bool { return !namesAMac(pattern) },
	"the lab's web asks":   func(pattern string, reach any, _ bool) bool { return reach == webItself && !namesAMac(pattern) },
}

// readsOfAMac are the routes that name a Mac and only read what Scope shows
// of it: none reaches the Mac itself, as its live views do.
var readsOfAMac = map[string]bool{
	"GET /api/devices/{name}": true, "GET /api/devices/{name}/leases": true, "GET /api/devices/{name}/oob": true,
	"GET /api/devices/{name}/audit": true, "GET /api/devices/{name}/execs": true, "GET /api/devices/{name}/macos": true,
	"GET /api/devices/{name}/macos-runs": true, "GET /api/devices/{name}/sign-in/{id}": true,
}

// recordsOfAMac are the routes of a Maintainer's that name a Mac or a job and
// change only the lab's record of it, never the Mac: its settings, its
// enrollment and handle, what its runs are compared with and published as.
var recordsOfAMac = map[string]bool{
	"PATCH /api/devices/{name}": true, "DELETE /api/devices/{name}": true, "POST /api/devices/{name}/end-enrollment": true,
	"POST /people/{id}/enrollments/{mac}/end": true, "POST /api/people/{id}/enrollments/{mac}/end": true, "POST /api/devices/{name}/artifact-grants": true, "POST /macs/{name}/handle": true,
	"POST /api/jobs/{id}/exclude": true, "DELETE /api/jobs/{id}/exclude": true,
	"POST /api/compares/{id}/done": true, "POST /api/compares/{id}/publish": true, "POST /compares/{id}/publish": true,
}

// asksBySecret is, for each reach that a secret of a Mac, the Builder, a
// macOS runner or a Mac joining passes, the paths that are theirs.
var asksBySecret = map[any][]string{
	ownMac:  {"POST /api/agent/", "GET /api/agent/"},
	builder: {"POST /api/builder/", "PUT /api/builder/", "GET /api/builder/"},
	invited: {"POST /api/join/", "GET /api/join/"},
	anyone:  {"POST /api/agent/enroll", "POST /api/lend/", "GET /api/lend/", "POST /api/macos/runner/", "GET /api/macos/runner/"},
}

// A reason excuses only the routes it is true of: a route that acts on a
// Mac, listed under one to skip may, is told.
func TestNoReasonExcusesARouteThatActsOnAMac(t *testing.T) {
	const wipe = "POST /api/devices/{name}/wipe"
	for _, c := range []struct {
		reason, pattern string
		reach           any
		gone            bool
	}{
		{"it only reads", wipe, team, false},
		{"it only reads", "GET /api/devices/{name}/logs", macNamed, false},
		{"its reach is the whole decision", wipe, team, false},
		{"its reach is the whole decision", "GET /api/devices/{name}/wipe", scoped, false},
		{"its reach is the whole decision", "POST /api/devices/{name}/recovery-mode", maintainers, false},
		{"the Mac's own agent", wipe, team, false},
		{"the Mac's own agent", "POST /api/agent/upload", anyone, false},
		{"the Mac's own agent", "POST /api/builder/poll", ownMac, false},
		// Another method on the console's path is not the console's 410, and
		// the 410 under another reach is not the route the lab closed.
		{"the serial console", "PUT /api/devices/{name}/console", team, false},
		{"the serial console", wipe, team, false},
		{"the serial console", "POST /api/devices/{name}/console", maintainers, true},
		{"it asks nothing of a", wipe, team, false},
		{"it asks nothing of a", "POST /macs/{name}/wipe", roles.MTeamUp, false},
		{"it asks nothing of a", "POST /api/jobs/{id}/restart", team, false},
		{"it asks nothing of a", "POST /compares/{id}/rerun", roles.MTeamUp, false},
	} {
		if noActHolds[c.reason](c.pattern, c.reach, c.gone) {
			t.Errorf("%s is excused as %q", c.pattern, c.reason)
		}
	}
}

// namesAMac is whether a route's pattern names a Mac of the lab: a route
// that changes something of a job, a Compare's too, names the job's Mac.
func namesAMac(pattern string) bool {
	for _, named := range []string{"/devices/{name}", "/macs/{name}", "{device}", "{mac}"} {
		if strings.Contains(pattern, named) {
			return true
		}
	}
	changes := !strings.HasPrefix(pattern, "GET ")
	return changes && (strings.Contains(pattern, "/jobs/{id}") || strings.Contains(pattern, "/compares/{id}"))
}

func TestEveryRouteSaysWhatItAsksOfAMac(t *testing.T) {
	s, err := newWith("ada", "lab_adm_secret", t.Context(), Config{DataDir: t.TempDir()}, log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { waitServer(t, s) })
	reaches, gone := routeReaches(s), outOfTheLab(s)
	why := map[string]string{}
	for reason, patterns := range noActOnAMac {
		var holds func(string, any, bool) bool
		for words, check := range noActHolds {
			if strings.HasPrefix(reason, words) {
				holds = check
			}
		}
		if holds == nil {
			t.Errorf("noActOnAMac has a reason nothing holds a route to: %q", reason)
			continue
		}
		for _, pattern := range strings.Split(patterns, ",") {
			pattern = strings.TrimSpace(pattern)
			if why[pattern] != "" {
				t.Errorf("%s is listed twice as no act on a Mac", pattern)
			}
			why[pattern] = reason
			if reach, served := reaches[pattern]; served && !holds(pattern, reach, gone[pattern]) {
				t.Errorf("%s is listed under %q, which is not so of it", pattern, reason)
			}
		}
	}
	served := map[string]bool{}
	for pattern := range reaches {
		served[pattern] = true
		_, acts := macActs[pattern]
		switch {
		case strings.Contains(pattern, " /test-only/"):
			// a page the tests add
		case acts && why[pattern] != "":
			t.Errorf("%s is registered with an act and listed as no act on a Mac", pattern)
		case !acts && why[pattern] == "":
			t.Errorf("%s says nothing of what it asks of a Mac: if its handler asks something of one, it asks may, and macActs names the act; if not, noActOnAMac says why", pattern)
		}
	}
	for pattern := range macActs {
		if !served[pattern] {
			t.Errorf("macActs names %s, which labd does not serve", pattern)
		}
	}
	for pattern := range why {
		if !served[pattern] {
			t.Errorf("noActOnAMac names %s, which labd does not serve", pattern)
		}
	}
}

// wmHeard hears what may is asked while people ask through labd's routes:
// for each route that served a request, the acts.
type wmHeard struct {
	mu       sync.Mutex
	patterns *http.ServeMux
	serving  string // the pattern of the request being served
	mac      *dev   // the Mac the requests ask about
	asked    map[string]map[actKind]bool
	// now is what the request being served has asked so far, and skipped
	// each request that was let through without asking about its act.
	now     map[actKind]bool
	skipped []string
	// started is that may was asked about a job as the Mac's loop came to
	// start it.
	started bool
	// labs is who asked about the Mac while the lab itself was asked, a
	// person aside: its own actors by name, "" for an asker with none.
	// asLabs is, of each act the lab itself was asked, whether its actor
	// asked may at all.
	labs   map[labActor]bool
	asLabs map[string]bool
}

// asLab is what the lab itself answers in ask, heard: whatever asks may
// about the Mac meanwhile is the lab's own actor of this name.
func (h *wmHeard) asLab(t *testing.T, act, name string, ask func() string) string {
	t.Helper()
	h.mu.Lock()
	h.labs = map[labActor]bool{}
	h.mu.Unlock()
	answer := ask()
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.labs) > 1 || len(h.labs) == 1 && !h.labs[labActor(name)] {
		t.Errorf("%s, by the lab itself: may was asked as %q, not as %q alone", act, slices.Sorted(maps.Keys(h.labs)), name)
	}
	if h.asLabs == nil {
		h.asLabs = map[string]bool{}
	}
	h.asLabs[act+", as "+name] = h.asLabs[act+", as "+name] || len(h.labs) == 1
	h.labs = nil
	return answer
}

// letThrough is whether labd did what a request asked: no refusal, and for
// a held answer none in its last line.
func letThrough(t testing.TB, w http.ResponseWriter) bool {
	rec, ok := w.(*httptest.ResponseRecorder)
	if !ok {
		return false
	}
	code := rec.Code
	if last, held := heldAnswer(t, rec); held && last.Error != "" {
		code = last.Status
	}
	return code < 400
}

// hear has l's handler say which route serves each request, and labd's may
// which acts it is asked about meanwhile.
func (h *wmHeard) hear(l *signInLab) {
	h.mu.Lock()
	if h.patterns == nil {
		h.patterns, h.asked = http.NewServeMux(), map[string]map[actKind]bool{}
		for _, pattern := range allPatterns(l.s) {
			h.patterns.HandleFunc(pattern, func(http.ResponseWriter, *http.Request) {})
		}
	}
	h.mu.Unlock()
	served := l.h
	l.h = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, pattern := h.patterns.Handler(r)
		h.mu.Lock()
		h.serving, h.now = pattern, map[actKind]bool{}
		if h.asked[pattern] == nil {
			h.asked[pattern] = map[actKind]bool{}
		}
		h.mu.Unlock()
		defer func() {
			h.mu.Lock()
			defer h.mu.Unlock()
			// A page, or its JSON, is drawn for whoever may open it; what
			// acts on a Mac, or shows it live, is let through only by may.
			page := r.Method == "GET" && (!strings.HasPrefix(r.URL.Path, "/api/") || slices.ContainsFunc(pagesAsJSON, func(p pageAsJSONRow) bool { return p.route == pattern }))
			if kind, acts := macActs[pattern]; acts && !page && !h.now[kind] && letThrough(l.t, w) {
				h.skipped = append(h.skipped, fmt.Sprintf("%s did what %s asked without asking may about %q", pattern, r.URL.Path, kind))
			}
			h.serving = ""
		}()
		served.ServeHTTP(w, r)
	})
	asked := func(who actor, v *dev, a act) {
		h.mu.Lock()
		defer h.mu.Unlock()
		if a.kind == jobAct && a.job != nil && v == h.mac {
			h.started = true
		}
		if h.labs != nil && v == h.mac && who.AccountID == 0 {
			h.labs[who.lab] = true
		}
		// What the lab's own actors ask, and what is asked of another Mac
		// on the way, is not the request's.
		if h.serving != "" && who.lab == "" && (v == nil || h.mac == nil || v == h.mac) {
			h.asked[h.serving][a.kind], h.now[a.kind] = true, true
		}
	}
	l.s.asked.Store(&asked)
}

// about says which Mac the requests that follow ask about.
func (h *wmHeard) about(v *dev) {
	h.mu.Lock()
	h.mac = v
	h.mu.Unlock()
}

// did is whether a request served by this route asked may about this act.
func (h *wmHeard) did(pattern string, kind actKind) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.asked[pattern][kind]
}

// askedElsewhere are the routes for a Mac that the table of who may act
// does not ask through, and the test that shows each asks may.
var askedElsewhere = map[string]string{
	"GET /api/stream":                    "TestTheStreamAsksMayBeforeItShowsAMacLive",
	"GET /auth/github/callback":          "TestTheEndOfALabSignInAsksMay",
	"POST /api/sign-in/mac/{id}/approve": "TestTheApprovalOfALabSignInAsksMay",
	"POST /api/agent/upload":             "TestAMacAddingFilesToItsJobAsksMay",
}

// askedTheirActs fails for a route registered with an act that the table
// never asked through, or that served the table's requests without asking
// may about that act; for a request that was let through without it; and
// when no job that came to its start asked may what the routes that take a
// job ask.
func (h *wmHeard) askedTheirActs(t *testing.T) {
	t.Helper()
	h.mu.Lock()
	defer h.mu.Unlock()
	slices.Sort(h.skipped)
	for _, skipped := range slices.Compact(h.skipped) {
		t.Error(skipped)
	}
	if !h.started {
		t.Errorf("no job asked may about %q as it started: the routes that take a job ask about it, and its start is the same question", jobAct)
	}
	for _, act := range slices.Sorted(maps.Keys(h.asLabs)) {
		if !h.asLabs[act] {
			t.Errorf("%s: the lab itself never asked may about the Mac", act)
		}
	}
	for pattern, kind := range macActs {
		asked, served := h.asked[pattern]
		switch {
		case askedElsewhere[pattern] != "":
			if served {
				t.Errorf("%s is asked through by the table: it needs no test of its own", pattern)
			}
		case !served:
			t.Errorf("%s is registered with %q, and the table of who may act asks nothing through it", pattern, kind)
		case !asked[kind]:
			var others []string
			for k := range asked {
				others = append(others, string(k))
			}
			slices.Sort(others)
			t.Errorf("%s is registered with %q and never asked may about it: it asked about %q", pattern, kind, others)
		}
	}
}

func TestTheStreamAsksMayBeforeItShowsAMacLive(t *testing.T) {
	l := leaseLab(t)
	v := l.lrMac("m1-pro", "j316s", nil)
	token := l.lrMember(lrGrace).makeToken("laptop", "90")
	heard := &wmHeard{}
	heard.hear(l)
	heard.about(v)

	ctx, cancel := context.WithCancel(onTunnel(context.Background()))
	r := httptest.NewRequest("GET", "http://"+labHost+"/api/stream?device=m1-pro", nil).WithContext(ctx)
	r.RemoteAddr = "@"
	r.Header.Set("X-Forwarded-Proto", "https")
	r.Header.Set("CF-Connecting-IP", "203.0.113.9")
	r.Header.Set("Authorization", "Bearer "+token)
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		l.h.ServeHTTP(httptest.NewRecorder(), r)
	}()
	defer func() {
		cancel()
		<-ended
	}()
	// A new screen of the Mac is one of its live views.
	for give := time.Now().Add(10 * time.Second); !heard.did("GET /api/stream", streamLiveAct); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(give) {
			t.Fatal("the stream sent an M team member a Mac's new screen, or held it back, without asking may")
		}
		l.s.hub.publish("screen", "m1-pro", map[string]any{"device": "m1-pro"})
	}
}

func TestTheEndOfALabSignInAsksMay(t *testing.T) {
	l := publishLab(t, nil)
	ravi := l.lrMaintainer()
	v := l.lrMac("m2-max", "j416c", nil)
	l.answersSignIn(v, "m2-max")
	heard := &wmHeard{}
	heard.hear(l)
	heard.about(v)

	ravi.mustLease("m2-max", "ravi@laptop", 0)
	ticket := ravi.mustStartSignIn("m2-max", false)
	l.browser().gitHubAt(ticket.URL, maintainerID)
	if !heard.did("GET /auth/github/callback", signInAct) {
		t.Error("a lab sign-in ended in the browser without asking may")
	}
}

func TestTheApprovalOfALabSignInAsksMay(t *testing.T) {
	l, key := webSignInLab(t)
	ravi := l.lrMaintainer()
	v := l.lrMac("m2-max", "j416c", nil)
	l.answersSignIn(v, "m2-max")
	heard := &wmHeard{}
	heard.hear(l)
	heard.about(v)

	ravi.mustLease("m2-max", "ravi@laptop", 0)
	ticket := ravi.mustStartSignIn("m2-max", false)
	if code, _, body := approveSignIn(l, key, maintainerID, ticket.ID); code != http.StatusOK {
		t.Fatalf("the approval: %d %s", code, body)
	}
	if !heard.did("POST /api/sign-in/mac/{id}/approve", signInAct) {
		t.Error("a lab sign-in was approved in the web without asking may")
	}
}

func TestAMacAddingFilesToItsJobAsksMay(t *testing.T) {
	l := leaseLab(t)
	v := l.lrMac("m1-pro", "j316s", nil)
	now := l.s.now()
	j := &api.Job{ID: "j1114-000001-0000", Spec: api.JobSpec{Device: "m1-pro"}, DeviceID: v.snapshot().ID, State: api.JobTesting, Created: now, Updated: now}
	jobMu.Lock()
	err := l.s.saveJobLocked(j)
	jobMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	heard := &wmHeard{}
	heard.hear(l)
	heard.about(v)

	w := l.asMac("POST", "/api/agent/upload?job="+j.ID+"&name=journal", "dev_m1-pro", "a line")
	if !heard.did("POST /api/agent/upload", agentUploadAct) {
		t.Errorf("a Mac added a file to a job without labd asking may: %d %s", w.Code, w.Body)
	}
}

// An Installed run asks may again as it runs whether its Mac takes one at
// all: a Mac that became a Volunteer's since labd took the job runs none.
func TestAnInstalledRunAsksMayAgainAsItRuns(t *testing.T) {
	l, manifest, _ := installedLab(t, nil)
	v := l.s.dev("sim-mac")
	asked := false
	heard := func(_ actor, on *dev, a act) { asked = asked || on == v && a.kind == installedHereAct }
	l.s.asked.Store(&heard)
	v.mu.Lock()
	lrVolunteers(api.AccessFull, time.Now().Add(time.Hour))(&v.d)
	v.mu.Unlock()
	run := &jobRun{s: l.s, v: v, j: &api.Job{Spec: api.JobSpec{Device: "sim-mac", InstalledManifest: manifest, Holder: "tester"}}}
	_, err := run.newInstalled()
	const want = "an Installed run is refused on sim-mac: it is a Volunteer's Mac, and until Rollback exists the lab runs no Installed run, freezes no installer entry and promotes nothing on a Volunteer's Mac"
	if err == nil || statusOf(err) != 403 || err.Error() != want {
		t.Errorf("an Installed run on a Mac that became a Volunteer's: %v", err)
	}
	if !asked {
		t.Errorf("the run was refused without asking may about %q", installedHereAct)
	}
}

// A job asks may again in the step that gives it the Mac, what it asked
// when labd took it: a Maintainer whose Lease ended once its wait was over
// has it not run.
func TestAJobAsksMayAgainInTheStepThatGivesItTheMac(t *testing.T) {
	l := newEndsLab(t)
	joshua := l.addMaintainer(harnessToken, "joshua")
	l.leaseAs(joshua, time.Hour)
	v := l.s.dev(l.name)
	var mu sync.Mutex
	waited, asked := false, false
	heard := func(who actor, on *dev, a act) {
		mu.Lock()
		defer mu.Unlock()
		if waited && on == v && a.kind == jobAct && a.job != nil {
			asked = true
		}
	}
	l.s.asked.Store(&heard)
	v.mu.Lock()
	v.beforeSend = func() {
		v.mu.Lock()
		v.beforeSend = nil
		v.mu.Unlock()
		if r, body := l.as(joshua.Token, "DELETE", "/api/devices/"+l.name+"/lease", nil); r.StatusCode != 200 {
			t.Errorf("joshua's release: %s %s", r.Status, body)
		}
		mu.Lock()
		waited = true
		mu.Unlock()
	}
	v.mu.Unlock()

	queued := l.mustSubmitAs(joshua, api.JobSpec{Kernel: l.artifact("krel=7.2-later behavior=ok")})
	l.wantCanceled(queued, "@joshua holds no Lease on sim-mac")
	if j, _ := l.jobNow(queued); j.Result.Booted {
		t.Fatalf("the job ran: %+v", j.Result)
	}
	mu.Lock()
	defer mu.Unlock()
	if !waited || !asked {
		t.Errorf("the step that gives a job the Mac: reached %v, asked may about %q with the job %v", waited, jobAct, asked)
	}
}

// Every act may is asked about has a rule there: one without is refused to
// everyone.
func TestEveryActHasARule(t *testing.T) {
	parsed, err := parser.ParseFile(token.NewFileSet(), "may.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	var acts []string
	ruled := map[string]bool{}
	for _, decl := range parsed.Decls {
		switch decl := decl.(type) {
		case *ast.GenDecl:
			for _, spec := range decl.Specs {
				names, ok := spec.(*ast.ValueSpec)
				if !ok {
					continue
				}
				if kind, ok := names.Type.(*ast.Ident); ok && kind.Name == "actKind" {
					for _, name := range names.Names {
						acts = append(acts, name.Name)
					}
				}
			}
		case *ast.FuncDecl:
			// The rules are the cases of the two switches on the act's kind.
			if decl.Name.Name != "may" && decl.Name.Name != "underLock" {
				continue
			}
			for _, stmt := range decl.Body.List {
				sw, ok := stmt.(*ast.SwitchStmt)
				if !ok {
					continue
				}
				tag, ok := sw.Tag.(*ast.SelectorExpr)
				if !ok || tag.Sel.Name != "kind" {
					continue
				}
				if of, ok := tag.X.(*ast.Ident); !ok || of.Name != "a" {
					continue
				}
				for _, c := range sw.Body.List {
					for _, e := range c.(*ast.CaseClause).List {
						if name, ok := e.(*ast.Ident); ok {
							ruled[name.Name] = true
						}
					}
				}
			}
		}
	}
	if len(acts) == 0 {
		t.Fatal("may.go names no act")
	}
	for _, act := range acts {
		if !ruled[act] {
			t.Errorf("%s has no rule in may", act)
		}
	}
}

// The rules of access to a Mac are applied by may and nowhere else: a
// handler, a page or the runner that calls one has decided for itself.
func TestOnlyMayAppliesTheRulesOfAccessToAMac(t *testing.T) {
	rules := map[string]bool{"fenceLocked": true, "mayDo": true, "mayDoLocked": true, "mayLease": true, "mayFreeze": true,
		"mayCancel": true, "mayPublish": true, "mayHands": true, "maySignIn": true, "mayAtMac": true, "leasesMac": true, "refuseBelowFull": true,
		"refusedOnVolunteers": true}
	// A rule that another applies; and the Access level a Mesa job needs,
	// which validateMesa asks of the job's Mac whoever submitted it, as the
	// job is taken and again as it starts.
	within := map[string][]string{"mayDoLocked": {"mayDo"}, "refuseBelowFull": {"mayDoLocked", "validateMesa"}, "refusedOnVolunteers": {"mayFreeze"}}
	files, err := filepath.Glob("*.go")
	if err != nil || len(files) == 0 {
		t.Fatalf("labd's own files: %v %v", files, err)
	}
	fset := token.NewFileSet()
	for _, file := range files {
		if file == "may.go" || strings.HasSuffix(file, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fset, file, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range parsed.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok {
					return true
				}
				name := ""
				switch f := call.Fun.(type) {
				case *ast.Ident:
					name = f.Name
				case *ast.SelectorExpr:
					name = f.Sel.Name
				}
				if rules[name] && !slices.Contains(within[name], fn.Name.Name) {
					t.Errorf("%s: %s calls %s: it asks may, which applies the rule", fset.Position(call.Pos()), fn.Name.Name, name)
				}
				return true
			})
		}
	}
}

// readsWhoAsks is every function outside may.go that reads who a person is
// (isMaintainer, OnMTeam, Role, a page's Allows, the Admin and M team marks,
// Scope's caller as a Maintainer or of the M team) or whether a Mac's Lease
// is theirs (holdsLease, leaseIsOf, leaseCovers), how many times, and
// why that decides nothing of who may act on a Mac. A function that comes
// to read one asks may instead, or is added here under its reason. roles.go
// and people.go say what the roles are.
var readsWhoAsks = map[string]string{
	"a rule may applies: only may calls it (TestOnlyMayAppliesTheRulesOfAccessToAMac)": `
		builders.go leasesMac 1, compare.go mayHands 1, installed.go mayFreeze 2, lab_signin.go maySignIn 1,
		lease.go mayCancel 2, lease.go mayLease 3, macos_side.go mayAtMac 2, omt.go mayPublish 2, scope.go mayDoLocked 2`,
	"the fact itself, which may and its rules read": `
		lease.go holdsLease 1, lease.go heldOfConfiguration 1, lease.go leaseCovers 1`,
	"what follows a yes of may: the Lease a Compare or a rerun takes for a person who holds none, a session and a job kept under the Lease, Leases ended and listed": `
		compare.go submitCompare 1, perf_run.go queuePerfRerun 1, lease.go underLease 1, runner.go runJobAsked 1, lease.go cutHolder 1,
		lease.go endLeasesOf 1, lease.go leasesOf 1, page_people.go pEndLease 1`,
	"how long a Lease lasts, by role": `
		lease.go takeLease 2`,
	"who the caller is to Scope, and what Scope shows them": `
		page_mac.go callerAs 2, exec_record.go execRecordOf 1, exec_record.go hExecRecord 2, server.go hAuth 5, labtokens.go labTokenByHash 1,
		scope.go callerOfCtx 1, scope.go jobInScope 1, scope.go reads 2, scope.go register 1, scope.go sees 2, scope.go seesJob 1, scope.go viewFor 2,
		access.go hAudit 2, live.go hStream 1, live.go streamsToViewer 1`,
	"who may open a page, by the route's reach, and who the page is drawn for": `
		pages.go pageHandler 2, pages.go viewerOf 1, form_json.go formAsJSON 1, pages.go render 2, page_reports.go issues 1, page_reports.go maintains 1,
		page_json.go pageAsJSON 2, page_compare.go pCompare 1`,
	"who the person is and which pages they may open, told to them: what they may do on a Mac is may's own answer (/api/me)": `
		me_json.go whoIsAsking 4`,
	"whose name goes with a command or a line of the log": `
		agent_software.go updateAgent 1, builders.go askedBy 4, device.go sendIf 2`,
	"a page's words, links and tabs for the role: what it offers of a Mac asks may": `
		page_boot.go renderBoot 2, page_jobs.go pJobs 1, page_jobs.go renderJob 3, page_mac.go renderMac 4, page_macs.go hMacs 2,
 fleet_web.go mayPublishCompare 1, fleet_web.go compareControls 1,
		page_macs.go renderMacsWith 2, page_macs.go macRow 1, page_my_macs.go myMacsPath 2, page_my_macs.go pMyMac 2, page_my_macs.go pMyMacs 2,
		page_my_macs.go renderMyMacsWith 2`,
	"a Release's verdict and a Verified run: of no Mac": `
		releases.go verdict 3, page_releases.go openRelease 1, mac_signin.go onMTeam 2`,
	"people, what they lend and the terms: of no Mac": `
		forgetting.go mayForget 2, lend.go lendsOf 1, lend.go mayEnroll 1, lend.go raiseCap 1, terms.go acceptsNoTerms 1,
		page_me.go me 1, page_me.go pEndAccess 2, page_people.go openPerson 3, page_people.go peopleOf 5, people_json.go hPerson 5, page_people.go kindID 1,
		labtokens.go tokenCut 2, signin.go sessionCut 2, webpass.go passCut 2,
		leaving.go lenderRole 1, lend.go askerOf 1`,
	"the docs pages, which only an Admin syncs by hand: of no Mac": `
		docs.go hDocsSync 1`,
}

// Who a person is, and whether a Mac's Lease is theirs, is read by may: a
// function that reads either for itself is known, with its reason.
func TestWhoAsksIsReadByMay(t *testing.T) {
	calls := map[string]bool{"isMaintainer": true, "OnMTeam": true, "Role": true, "Allows": true, "holdsLease": true, "leaseIsOf": true, "leaseCovers": true}
	marks := map[string]bool{"Admin": true, "MTeam": true, "team": true, "maintainer": true}
	files, err := filepath.Glob("*.go")
	if err != nil || len(files) == 0 {
		t.Fatalf("labd's own files: %v %v", files, err)
	}
	reads := map[string]int{}
	fset := token.NewFileSet()
	for _, file := range files {
		if file == "may.go" || file == "roles.go" || file == "people.go" || strings.HasSuffix(file, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fset, file, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range parsed.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				switch n := n.(type) {
				case *ast.CallExpr:
					switch f := n.Fun.(type) {
					case *ast.Ident:
						if calls[f.Name] {
							reads[file+" "+fn.Name.Name]++
						}
					case *ast.SelectorExpr:
						if calls[f.Sel.Name] {
							reads[file+" "+fn.Name.Name]++
						}
					}
				case *ast.SelectorExpr:
					if marks[n.Sel.Name] {
						reads[file+" "+fn.Name.Name]++
					}
				}
				return true
			})
		}
	}
	known := map[string]int{}
	for reason, list := range readsWhoAsks {
		for _, entry := range strings.Split(list, ",") {
			f := strings.Fields(entry)
			n, err := strconv.Atoi(f[len(f)-1])
			if len(f) != 3 || err != nil {
				t.Fatalf("readsWhoAsks, under %q: %q is no file, function and count", reason, entry)
			}
			known[f[0]+" "+f[1]] = n
		}
	}
	for fn, n := range reads {
		switch was, ok := known[fn]; {
		case !ok:
			t.Errorf("%s reads who asks, or whose Lease a Mac's is: if it decides who may act on a Mac it asks may; if not, readsWhoAsks says why", fn)
		case was != n:
			t.Errorf("%s reads who asks %d times, and readsWhoAsks knows of %d: what it reads now asks may, or is counted there", fn, n, was)
		}
	}
	for fn := range known {
		if reads[fn] == 0 {
			t.Errorf("readsWhoAsks names %s, which reads nothing of who asks", fn)
		}
	}
}
