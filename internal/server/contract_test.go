package server

import (
	"crypto/ed25519"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/contract"
	"github.com/omacom/omarchy-maclab/internal/reports"
	"github.com/omacom/omarchy-maclab/internal/roles"
	"github.com/omacom/omarchy-maclab/internal/webpass"
)

var update = flag.Bool("update", false, "write api/openapi.yaml and testdata/who-may-act.txt again from labd")

const (
	contractFile  = "../../api/openapi.yaml"
	writeItAgain  = "go test ./internal/server -run TestTheContract -update"
	refusalAnswer = "#/components/responses/Refusal"
	asJSON        = "application/json"
)

// labdSays is what labd says of itself, which the contract is written from.
type labdSays struct {
	routes []route     // its route table
	web    []webRoute  // the routes marked for the web
	pages  []pageRoute // its page table
	today  []pageToday // what takes each page route's place
	tokens []string    // the routes a Lab token reaches
	// answers are what labd answered in the contract's lab, by route: the
	// shape of a seen answer is told from them.
	answers map[string][]labdAnswer
}

// areas are the contract's groups, in its order, and what each holds.
var areas = []struct {
	name  area
	holds string
}{
	{inFleet, "The Macs: what the lab keeps of each, its Lease and what is done to it."},
	{inJobs, "Jobs, their files and their reports."},
	{inReports, "The public results: the Published reports, the compatibility matrix and Aurora."},
	{inPerformance, "Performance values and Compares."},
	{inPeople, "People and their roles."},
	{inAccount, "A person's own account."},
	{inLending, "Lending a Mac, and the terms."},
	{inReleases, "Builds, package sets, Releases and their Promotion."},
	{inStatus, "The lab's status."},
	{inLive, "What is read from a Mac as it happens: the stream, its screen and its logs."},
	{inWeb, "The web's own calls, for no person: a sign-in, a session ended, and the cuts of its sessions."},
}

// credential is what a caller shows labd to call a route.
type credential string

const (
	withNothing  credential = "none"
	withLabToken credential = "Lab token"
	withWebPass  credential = "Web pass"
	withEither   credential = "either"
	withWebOwn   credential = "the web's own pass"
)

// credentials are the contract's four words for a credential, and what
// each means.
var credentials = []struct {
	name  credential
	means string
}{
	{withNothing, "No credential: anyone may call."},
	{withLabToken, "A Lab token, and no Web pass."},
	{withWebPass, "A Web pass, which the lab's web makes for a signed-in person, and never a Lab token. What only a browser session reaches today is reached this way: making a Lab token, approving a request to lend, marking a person and the like. So is every route that joins this contract, but one that `lab` or MCP is to call too. It goes in the " + webpass.Header + " header, on the web's socket only. A pass labd does not take is answered with " + passRefusedHeader + ": `pass` (401: that pass was not taken, and a new one may be), `session` (401: the session has ended) or `blocked` (403: the person is Blocked). A pass refused as `pass` or `session` counts as a refused credential from the browser's address: past the limit, labd answers such a pass 429 with no " + passRefusedHeader + " until the limit lifts. A Blocked person's pass is answered 403 all the same."},
	{withEither, "A Lab token or a Web pass."},
	{withWebOwn, "The web's own pass, which names no person, for the web's own calls under /api/web/ alone: the Web pass's form with the type " + webpass.OwnType + ", sub `" + webpass.OwnSubject + "` and no sid or auth_time, in the same header, on the web's socket only. Its refusals are a Web pass's."},
}

// tokenRoutes are the routes of the contract that a Lab token reaches
// today. Any other that is not open to anyone is called with a Web pass and
// never a Lab token, and the contract's lab holds labd to refusing one
// there: what only a browser session reaches today stays out of a Lab
// token's reach. A later route joins this list only when `lab` or MCP is to
// call it too.
var tokenRoutes = []string{
	"GET /api/devices",
	"GET /api/devices/{name}",
	"PATCH /api/devices/{name}",
	"POST /api/devices/{name}/lease",
	"DELETE /api/devices/{name}/lease",
	"GET /api/devices/{name}/leases",
	"GET /api/devices/{name}/audit",
	"GET /api/devices/{name}/execs",
	"POST /api/devices/{name}/reset",
	"POST /api/devices/{name}/window",
	"POST /api/devices/{name}/counted",
	"POST /api/devices/{name}/end-enrollment",
	"GET /api/devices/{name}/macos",
	"GET /api/devices/{name}/macos-runs",
	"POST /api/devices/{name}/macos/at-mac",

	"POST /api/compares",
	"POST /api/perf/rerun",
	"POST /api/jobs",
	"GET /api/jobs",
	"GET /api/jobs/{id}",
	"GET /api/jobs/{id}/files/{name...}",
	"POST /api/jobs/{id}/cancel",
	"POST /api/jobs/{id}/retry",
	"POST /api/jobs/{id}/publish",

	"POST /api/compares/{id}/done",
	"POST /api/compares/{id}/publish",

	"GET /api/builds",
	"GET /api/builds/{id}",
	"GET /api/builds/{id}/log",
	"GET /api/builds/{id}/files/{name}",
	"POST /api/builds/{id}/cancel",
	"GET /api/sets",
	"GET /api/sets/{name}",
	"GET /api/installed",
	"POST /api/installed/{release}/verdict",
	"POST /api/installed/{release}/promote",

	"GET /api/stream",
	"POST /api/devices/{name}/screenshot",
	"GET /api/devices/{name}/screens",
	"GET /api/devices/{name}/screens/{file}",
	"GET /api/devices/{name}/logs",
}

// notPages are labd's routes outside /api/ that are no page: programs read
// them, and labd keeps them.
var notPages = []string{"GET /healthz", "GET /install", "GET /install/lab", "GET /join"}

type pageRoute struct {
	pattern string
	who     roles.Access
}

func saysOf(s *Server) labdSays {
	// The pre-switch inventory pins the rights of the replacement JSON routes.
	pages := []pageRoute{
		{"GET /lend/confirm", roles.SignedIn},
		{"POST /lend/confirm", roles.SignedIn},
		{"POST /lend/confirm/approve", roles.SignedIn},
		{"POST /lend/confirm/cancel", roles.SignedIn},
		{"POST /my-macs/{name}/pause", roles.SignedIn},
		{"POST /my-macs/{name}/resume", roles.SignedIn},
		{"POST /my-macs/{name}/limit", roles.SignedIn},
		{"POST /my-macs/{name}/remove-limit", roles.SignedIn},
		{"POST /my-macs/{name}/leave", roles.SignedIn},
		{"POST /my-macs/{name}/window", roles.SignedIn},
		{"POST /people/{id}/enrollments/{mac}/end", roles.Maintainers},
		{"POST /macs/{name}/handle", roles.Maintainers},
		{"POST /me/macs/{signin}/sign-out", roles.SignedIn},
		{"POST /people/{id}/macs/{signin}/sign-out", roles.Maintainers},
		{"POST /macs/{name}/macos/at-mac", roles.SignedIn},
		{"GET /boot", roles.MTeamUp},
		{"POST /boot", roles.MTeamUp},
		{"GET /builds", roles.Maintainers},
		{"GET /builds/{id}", roles.Maintainers},
		{"POST /builds/{id}/cancel", roles.Maintainers},
		{"GET /candidates", roles.Anyone},
		{"GET /candidates/{set}", roles.Anyone},
		{"GET /compares", roles.Maintainers},
		{"GET /compares/{id}", roles.Anyone},
		{"POST /compares/{id}/publish", roles.Maintainers},
		{"POST /compares/{id}/done", roles.SignedIn},
		{"GET /data", roles.Anyone},
		{"GET /features", roles.Anyone},
		{"GET /features/{id}", roles.Anyone},
		{"POST /me/forget", roles.SignedIn},
		{"POST /people/{id}/forget", roles.Maintainers},
		{"GET /gaps", roles.Anyone},
		{"GET /aurora", roles.Anyone},
		{"GET /{$}", roles.Anyone},
		{"GET /matrix", roles.Anyone},
		{"GET /jobs", roles.MTeamUp},
		{"GET /jobs/{id}", roles.SignedIn},
		{"POST /jobs/{id}/cancel", roles.MTeamUp},
		{"POST /jobs/{id}/retry", roles.MTeamUp},
		{"POST /jobs/{id}/publish", roles.MTeamUp},
		{"GET /lend", roles.Anyone},
		{"POST /lend/request", roles.SignedIn},
		{"POST /lend/request/withdraw", roles.SignedIn},
		{"POST /people/{id}/request/approve", roles.Maintainers},
		{"POST /people/{id}/request/decline", roles.Maintainers},
		{"POST /people/{id}/cap", roles.Maintainers},
		{"GET /macs/{name}", roles.SignedIn},
		{"POST /macs/{name}/hard-reset", roles.MTeamUp},
		{"POST /macs/{name}/window", roles.Admins},
		{"POST /my-macs/{name}/macos", roles.SignedIn},
		{"GET /macs", roles.MTeamUp},
		{"POST /macs/{name}/lease", roles.MTeamUp},
		{"POST /macs/{name}/renew", roles.MTeamUp},
		{"POST /macs/{name}/release", roles.MTeamUp},
		{"GET /me", roles.SignedIn},
		{"POST /me/tokens", roles.SignedIn},
		{"POST /me/tokens/{token}/revoke", roles.SignedIn},
		{"POST /me/tokens/{token}/renew", roles.SignedIn},
		{"POST /me/sign-out-everywhere", roles.SignedIn},
		{"POST /me/end-all-access", roles.SignedIn},
		{"POST /people/{account}/tokens/{token}/revoke", roles.Maintainers},
		{"POST /people/{account}/end-all-access", roles.Maintainers},
		{"GET /models", roles.Anyone},
		{"GET /models/{board}", roles.Anyone},
		{"GET /my-macs", roles.SignedIn},
		{"GET /my-macs/{name}", roles.SignedIn},
		{"POST /my-macs/{name}/reports/{id}/delete", roles.SignedIn},
		{"GET /people", roles.Maintainers},
		{"POST /people/mark", roles.Maintainers},
		{"POST /people/{id}/m-team", roles.Maintainers},
		{"POST /people/{id}/m-team/remove", roles.Maintainers},
		{"POST /people/{id}/maintainer", roles.Admins},
		{"POST /people/{id}/maintainer/remove", roles.Admins},
		{"POST /people/{id}/block", roles.Maintainers},
		{"POST /people/{id}/unblock", roles.Maintainers},
		{"POST /people/{id}/leases/{mac}/end", roles.Maintainers},
		{"GET /performance", roles.Anyone},
		{"GET /performance/{board}/{cores}", roles.Anyone},
		{"GET /benchmarks", roles.Anyone},
		{"GET /releases", roles.MTeamUp},
		{"POST /releases/{release}/verdict", roles.MTeamUp},
		{"POST /releases/{release}/macs/{mac}/promote", roles.Maintainers},
		{"GET /reports", roles.Anyone},
		{"POST /reports/{id}/hide", roles.Maintainers},
		{"POST /reports/{id}/show", roles.Maintainers},
		{"POST /reports/{id}/delete", roles.Maintainers},
		{"GET /builds/sets", roles.Maintainers},
		{"GET /builds/sets/{name}", roles.Maintainers},
		{"GET /status", roles.Anyone},
		{"POST /my-macs/accept-terms", roles.SignedIn},
		{"GET /terms", roles.Anyone},
		{"POST /macs/{name}/counted", roles.Maintainers},
		{"GET /reports/{id}", roles.Anyone},
		{"GET /sign-in", roles.Anyone},
		{"GET /auth/github/callback", roles.Anyone},
		{"GET /sign-in/mac/{id}", roles.Anyone},
		{"POST /sign-out", roles.Anyone},
	}
	return labdSays{routes: s.apiRoutes(), web: slices.Clone(webRoutes), pages: pages, today: slices.Clone(pagesToday), tokens: slices.Clone(tokenRoutes)}
}

func whatLabdSays(t *testing.T) labdSays {
	t.Helper()
	s, err := newWith("ada", "lab_adm_secret", t.Context(), Config{DataDir: t.TempDir()}, log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { waitServer(t, s) })
	l := saysOf(s)
	l.answers = theContractsLab(t, l.web)
	return l
}

// kindsFrom are the kinds of viewer from one on, in the order of their rank.
func kindsFrom(from roles.Kind) []string {
	var kinds []string
	for _, k := range roles.Kinds[from:] {
		kinds = append(kinds, k.String())
	}
	return kinds
}

// webViewer is who calls the web's own routes: the web, for no person.
const webViewer = "the lab's web"

// viewersOf are the kinds of viewer a reach lets in, nil for a reach that
// is no person's.
func viewersOf(r reach) []string {
	switch r {
	case anyone:
		return kindsFrom(roles.SignedOut)
	case personal:
		return kindsFrom(roles.NoRole)
	case scoped, macNamed, jobNamed:
		return kindsFrom(roles.External)
	case team, teamBuilds:
		return kindsFrom(roles.MTeam)
	case maintainers:
		return kindsFrom(roles.Maintainer)
	}
	return nil
}

// accessWords are the page table's words for who may open a page, by which
// of the six kinds each lets in.
var accessWords = map[string]string{
	"111111": "Anyone", "011111": "SignedIn", "010000": "NoRoleOnly", "001000": "Volunteers",
	"000111": "MTeamUp", "000011": "Maintainers", "000001": "Admins",
}

func accessWord(who roles.Access) string {
	var in strings.Builder
	for _, k := range roles.Kinds {
		in.WriteString(map[bool]string{true: "1", false: "0"}[who.Allows(k)])
	}
	return accessWords[in.String()]
}

// inFile is a route as the contract's file has it: a path of OpenAPI has no
// "..." for the rest of a path.
func inFile(pattern string) string { return strings.ReplaceAll(pattern, "...}", "}") }

var pathValue = regexp.MustCompile(`\{([a-z]+)(\.\.\.)?\}`)

// written is the contract as labd gives it.
type written struct {
	doc   *contract.Node
	named *contract.Node
	// By route: the shape of its JSON answer, the kind of its answer and
	// the credential it is called with.
	answers map[string]*contract.Node
	media   map[string]string
	with    map[string]credential
}

func (l labdSays) write() (*written, error) {
	reaches := map[string]reach{}
	for _, rt := range l.routes {
		reaches[rt.pattern] = rt.reach
	}
	var shapes contract.Shapes
	w := &written{answers: map[string]*contract.Node{}, media: map[string]string{}, with: map[string]credential{}}
	paths, areaOf := contract.Map(), map[string]area{}
	tags := contract.List()
	for _, a := range areas {
		tags.Add(contract.Map("name", string(a.name), "description", a.holds))
		first := true
		for _, m := range l.web {
			if m.area != a.name {
				continue
			}
			r, served := reaches[m.route]
			if !served {
				return nil, fmt.Errorf("%s is marked for the web, and labd does not serve it", m.route)
			}
			if _, twice := w.with[m.route]; twice {
				return nil, fmt.Errorf("%s is marked for the web twice", m.route)
			}
			op, err := l.operation(m, r, &shapes, w)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", m.route, err)
			}
			method, path, _ := strings.Cut(inFile(m.route), " ")
			if of, ok := areaOf[path]; ok && of != a.name {
				return nil, fmt.Errorf("%s is in %s and in %s: one path is in one area", path, of, a.name)
			}
			if paths.Get(path) == nil {
				paths.Set(path, contract.Map())
				if first {
					paths.Above(path, string(a.name))
					first = false
				}
			}
			areaOf[path] = a.name
			paths.Get(path).Set(strings.ToLower(method), op)
		}
	}
	for _, m := range l.web {
		if _, ok := w.with[m.route]; !ok {
			return nil, fmt.Errorf("%s is in %q, which is no area of the contract", m.route, m.area)
		}
	}
	for _, route := range l.tokens {
		if _, ok := w.with[route]; !ok {
			return nil, fmt.Errorf("a Lab token is to reach %s (tokenRoutes), which is not marked for the web", route)
		}
	}
	pages, err := l.pagesList(reaches, w.with)
	if err != nil {
		return nil, err
	}
	means := contract.Map()
	for _, c := range credentials {
		means.Set(string(c.name), c.means)
	}
	w.named = shapes.Named()
	w.doc = contract.Map(
		"openapi", "3.1.0",
		"info", contract.Map(
			"title", "labd, as the lab's web calls it",
			"version", "1",
			"description", "Every route of labd that the lab's web calls, with what it takes and what it answers. It is written from labd and held to it by a test: change labd, then write this file again with `"+writeItAgain+"`. Each route says which kinds of viewer may call it (x-lab-viewers), with which credential (x-lab-credential), and whether the web's read relay passes it on for a browser (x-lab-relay). The shapes are those of labd's Go types. Where labd writes JSON from no Go type, as it does the exports of the public results, the shape is the one its answers have in that test, which asks for each in every form it takes: a member every answer had is required, and the shape stays open to more. A body's shape is what labd reads: a required member is one that `lab` always sends, labd reads a missing one as empty, and it may still refuse a value the shape allows, saying why. x-lab-pages is every page route labd serves today, each with who may reach it (access), the routes of this contract that take its place (json), the tickets that bring what those do not give yet (tickets) and the web page or control that replaces it, or what labd keeps (page). What only a browser session reaches today says so (credential): what takes its place is called with a Web pass and never a Lab token, but for the routes it names under either.",
		),
		"x-lab-viewers", contract.Flow(kindsFrom(roles.SignedOut)...),
		"x-lab-credentials", means,
		"tags", tags,
		"paths", paths,
		"components", contract.Map(
			"responses", contract.Map("Refusal", contract.Map(
				"description", "A refusal: one sentence that says why, as text.",
				"content", contract.Map("text/plain", contract.Map("schema", contract.Map("type", "string"))),
			)),
			"schemas", w.named,
		),
		"x-lab-pages", pages,
	)
	return w, nil
}

// operation is what the contract says of one marked route.
func (l labdSays) operation(m webRoute, r reach, shapes *contract.Shapes, w *written) (*contract.Node, error) {
	method, _, _ := strings.Cut(m.route, " ")
	viewers := viewersOf(r)
	if r == webItself {
		viewers = []string{webViewer}
	}
	if viewers == nil {
		return nil, fmt.Errorf("its reach is for no viewer of the web")
	}
	if m.refuses != "" {
		at := slices.Index(viewers, m.refuses)
		if at < 0 {
			return nil, fmt.Errorf("it refuses %q, which its reach does not let in", m.refuses)
		}
		viewers = slices.Delete(slices.Clone(viewers), at, at+1)
	}
	with := withWebPass
	switch token := slices.Contains(l.tokens, m.route); {
	case r == webItself && token:
		return nil, fmt.Errorf("only the web calls it, so it is no route for a Lab token to reach (tokenRoutes)")
	case r == webItself:
		with = withWebOwn
	case r == anyone && token:
		return nil, fmt.Errorf("anyone may call it, so it is no route for a Lab token to reach (tokenRoutes)")
	case r == anyone:
		with = withNothing
	case token:
		with = withEither
	}
	w.with[m.route] = with
	op := contract.Map("tags", contract.Flow(string(m.area)), "summary", m.says,
		"x-lab-viewers", contract.Flow(viewers...), "x-lab-credential", string(with))
	if m.relay {
		if method != "GET" {
			return nil, fmt.Errorf("the web's read relay passes on a GET only")
		}
		op.Set("x-lab-relay", true)
	}
	parameters := contract.List()
	for _, v := range pathValue.FindAllStringSubmatch(m.route, -1) {
		p := contract.Map("name", v[1], "in", "path", "required", true, "schema", contract.Map("type", "string"))
		if v[2] != "" {
			p.Set("description", "The rest of the path, its slashes with it.")
		}
		parameters.Add(p)
	}
	for _, q := range m.query {
		parameters.Add(contract.Map("name", q, "in", "query", "schema", contract.Map("type", "string")))
	}
	if len(parameters.Items()) > 0 {
		op.Set("parameters", parameters)
	}
	if m.takes != nil {
		shape, err := shapes.Of(m.takes)
		if err != nil {
			return nil, err
		}
		op.Set("requestBody", contract.Map("required", !m.mayOmit, "content", contract.Map("application/json", contract.Map("schema", shape))))
	}
	answer := contract.Map("description", "The answer.")
	var shape *contract.Node
	switch gives := m.gives.(type) {
	case nil:
		return nil, fmt.Errorf("it says nothing of its answer")
	case media:
		w.media[m.route] = string(gives)
		if strings.HasPrefix(string(gives), "text/") {
			shape = contract.Map("type", "string")
		}
	case seen:
		var answers []any
		for _, a := range l.answers[m.route] {
			if a.status != http.StatusOK {
				continue
			}
			var v any
			if err := json.Unmarshal(a.body, &v); err != nil {
				return nil, fmt.Errorf("it answers %s: %w", startOf(a.body), err)
			}
			answers = append(answers, v)
		}
		told, err := contract.Seen(answers, gives.byName, gives.asCame)
		if err != nil {
			return nil, fmt.Errorf("its answers in the contract's lab (theContractsLab): %w", err)
		}
		if shape, err = shapes.Tell(gives.name, told); err != nil {
			return nil, err
		}
		answer.Set("description", "The answer. labd writes it from no Go type: its shape is the one its answers have in the contract's test, and it may hold more.")
		w.answers[m.route] = shape
	case oneOf:
		shape = contract.Map("anyOf", contract.List())
		for _, one := range gives {
			of, err := shapes.Of(one)
			if err != nil {
				return nil, err
			}
			shape.Get("anyOf").Add(of)
		}
		w.answers[m.route] = shape
	default:
		var err error
		if shape, err = shapes.Of(gives); err != nil {
			return nil, err
		}
		w.answers[m.route] = shape
	}
	if len(m.tells) > 0 {
		headers := contract.Map()
		for _, h := range m.tells {
			headers.Set(h, contract.Map("schema", contract.Map("type", "string")))
		}
		answer.Set("headers", headers)
	}
	if w.media[m.route] == "" {
		w.media[m.route] = asJSON
	}
	content := contract.Map()
	if shape != nil {
		content.Set("schema", shape)
	}
	answer.Set("content", contract.Map(w.media[m.route], content))
	op.Set("responses", contract.Map("200", answer, "default", contract.Map("$ref", refusalAnswer)))
	return op, nil
}

// pagesList is the contract's list of today's page routes: every page
// route of labd, with who may reach it today and what takes its place.
func (l labdSays) pagesList(reaches map[string]reach, withOf map[string]credential) (*contract.Node, error) {
	access := map[string]string{}
	for _, p := range l.pages {
		access[p.pattern] = accessWord(p.who)
		if access[p.pattern] == "" {
			return nil, fmt.Errorf("the page route %s is for a set of viewers the page table has no word for", p.pattern)
		}
	}
	listed := map[string]bool{}
	list := contract.List()
	for _, p := range l.today {
		who, served := access[p.route]
		if r, ok := reaches[p.route]; !served && ok && r == anyone {
			who, served = "Anyone", true
		}
		switch {
		case !served:
			return nil, fmt.Errorf("the list of today's page routes has %s, which labd does not serve as a page", p.route)
		case listed[p.route]:
			return nil, fmt.Errorf("the list of today's page routes has %s twice", p.route)
		case len(p.calls) == 0 && len(p.tickets) == 0 && p.note == "":
			return nil, fmt.Errorf("the list of today's page routes says nothing of what takes the place of %s", p.route)
		case len(p.either) > 0 && !p.browserOnly:
			return nil, fmt.Errorf("the list of today's page routes names what a Lab token reaches too of %s, which is not browser-only", p.route)
		}
		listed[p.route] = true
		row := contract.Map("route", p.route, "access", who)
		for _, call := range p.calls {
			with, marked := withOf[call]
			switch {
			case !marked:
				return nil, fmt.Errorf("%s is to take the place of %s, and is not marked for the web", call, p.route)
			case p.browserOnly && with != withWebPass && !slices.Contains(p.either, call):
				return nil, fmt.Errorf("only a browser session reaches %s today, so what takes its place is called with a Web pass and never a Lab token: %s is called with %q", p.route, call, with)
			}
		}
		if len(p.calls) > 0 {
			row.Set("json", p.calls)
		}
		if len(p.tickets) > 0 {
			row.Set("tickets", contract.Flow(p.tickets...))
		}
		if p.browserOnly {
			row.Set("credential", string(withWebPass))
		}
		if len(p.either) > 0 {
			row.Set("either", contract.Flow(p.either...))
		}
		if p.note != "" {
			row.Set("note", p.note)
		}
		if strings.TrimSpace(p.page) == "" {
			return nil, fmt.Errorf("%s has no web page, control or note that labd keeps it", p.route)
		}
		list.Add(row.Set("page", p.page))
	}
	for _, p := range l.pages {
		if !listed[p.pattern] {
			return nil, fmt.Errorf("labd serves the page route %s, and the list of today's page routes (pagesToday) does not have it", p.pattern)
		}
	}
	for _, rt := range l.routes {
		_, path, _ := strings.Cut(rt.pattern, " ")
		if !strings.HasPrefix(path, "/api/") && !listed[rt.pattern] && !slices.Contains(notPages, rt.pattern) {
			return nil, fmt.Errorf("labd serves %s outside /api/, and the list of today's page routes (pagesToday) does not have it", rt.pattern)
		}
	}
	return list, nil
}

// parts are what the contract's file is read back for: its routes, the
// shapes it tells by name and the page routes it lists. The file is kept
// to the one way contract.Node writes it, so it is read line by line.
type parts struct {
	routes []string
	shapes map[string]string
	pages  []string
}

func partsOf(text string) parts {
	p := parts{shapes: map[string]string{}}
	var section, under, path, shape string
	for _, line := range strings.SplitAfter(text, "\n") {
		said := strings.TrimSpace(line)
		indent := len(line) - len(strings.TrimLeft(line, " "))
		key := strings.TrimSuffix(said, ":")
		switch {
		case said == "" || strings.HasPrefix(said, "#"):
		case indent == 0:
			section, _, _ = strings.Cut(said, ":")
			under, shape = "", ""
		case section == "paths" && indent == 2:
			path = key
		case section == "paths" && indent == 4:
			p.routes = append(p.routes, strings.ToUpper(key)+" "+path)
		case section == "components" && indent == 2:
			under = key
		case section == "components" && under == "schemas" && indent == 4:
			shape = key
		case section == "components" && under == "schemas":
			p.shapes[shape] += line
		case section == "x-lab-pages" && strings.HasPrefix(line, "  - route: "):
			if route, err := strconv.Unquote(strings.TrimPrefix(said, "- route: ")); err == nil {
				p.pages = append(p.pages, route)
			}
		}
	}
	return p
}

// disagreements are the ways the contract's file and labd differ, none
// when the file is what labd gives.
func disagreements(file string, l labdSays) []string {
	var out []string
	has := partsOf(file)
	served := map[string]bool{}
	for _, rt := range l.routes {
		served[inFile(rt.pattern)] = true
	}
	for _, r := range has.routes {
		if !served[r] {
			out = append(out, fmt.Sprintf("api/openapi.yaml has %s, which labd does not serve", r))
		}
	}
	for _, p := range l.pages {
		served[p.pattern] = true
	}
	for _, p := range has.pages {
		if !served[p] {
			out = append(out, fmt.Sprintf("api/openapi.yaml lists the page route %s, which labd does not serve", p))
		}
	}
	w, err := l.write()
	if err != nil {
		return append(out, err.Error())
	}
	text := w.doc.YAML()
	gives := partsOf(text)
	for _, r := range gives.routes {
		if !slices.Contains(has.routes, r) {
			out = append(out, fmt.Sprintf("labd marks %s for the web, and api/openapi.yaml does not have it", r))
		}
	}
	names := make([]string, 0, len(gives.shapes))
	for name := range gives.shapes {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if in, ok := has.shapes[name]; ok && in != gives.shapes[name] {
			out = append(out, fmt.Sprintf("api/openapi.yaml tells %s in another shape than labd gives it", name))
		}
	}
	for _, p := range gives.pages {
		if !slices.Contains(has.pages, p) {
			out = append(out, fmt.Sprintf("labd serves the page route %s, and api/openapi.yaml's list of today's page routes does not have it", p))
		}
	}
	if len(out) == 0 && file != text {
		in, from := strings.Split(file, "\n"), strings.Split(text, "\n")
		at := 0
		for at < len(in) && at < len(from) && in[at] == from[at] {
			at++
		}
		line := func(lines []string) string {
			if at < len(lines) {
				return strconv.Quote(lines[at])
			}
			return "the end"
		}
		out = append(out, fmt.Sprintf("api/openapi.yaml is not what labd gives: line %d is %s, and labd gives %s", at+1, line(in), line(from)))
	}
	return out
}

// The contract is one file, written from labd: the routes marked for the
// web, the shapes of labd's Go types, the shapes its answers have where no
// Go type tells one, and the page routes of today. It fails when the file
// and labd say different things, and -update writes the file again.
func TestTheContractIsWhatLabdGives(t *testing.T) {
	l := whatLabdSays(t)
	if *update {
		w, err := l.write()
		if err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(filepath.Dir(contractFile), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(contractFile, []byte(w.doc.YAML()), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	file, err := os.ReadFile(contractFile)
	if err != nil {
		t.Fatalf("%v: write it with %s", err, writeItAgain)
	}
	for _, d := range disagreements(string(file), l) {
		t.Error(d)
	}
	if t.Failed() {
		t.Logf("when labd is right, write the file again: %s", writeItAgain)
	}
}

// Each way labd and the contract's file may part is told: a route of the
// file that labd lost, a shape that changed, of a Go type or of an export's
// answers, a route marked for the web or a page route that the file does
// not have.
func TestTheContractTellsEachWayItPartsFromLabd(t *testing.T) {
	file, err := os.ReadFile(contractFile)
	if err != nil {
		t.Fatal(err)
	}
	l := whatLabdSays(t)
	if d := disagreements(string(file), l); len(d) > 0 {
		t.Fatalf("the file and labd already differ: %s", d)
	}
	type screenFile struct {
		Name   string `json:"name"`
		Pixels int    `json:"pixels"`
	}
	row := func(l *labdSays, route string) *pageToday {
		return &l.today[slices.IndexFunc(l.today, func(p pageToday) bool { return p.route == route })]
	}
	const inTheLab = ": its answers in the contract's lab (theContractsLab): "
	for _, c := range []struct {
		when   string
		change func(l *labdSays, file *string)
		told   string
	}{
		{"labd no longer serves a route of the contract", func(l *labdSays, _ *string) {
			l.routes = slices.DeleteFunc(l.routes, func(rt route) bool { return rt.pattern == "GET /api/jobs/{id}/files/{name...}" })
		}, "api/openapi.yaml has GET /api/jobs/{id}/files/{name}, which labd does not serve"},
		{"an answer's Go type changes", func(l *labdSays, _ *string) {
			at := slices.IndexFunc(l.web, func(m webRoute) bool { return m.route == "GET /api/devices/{name}/screens" })
			l.web[at].gives = []screenFile{}
		}, "api/openapi.yaml tells ScreenFile in another shape than labd gives it"},
		{"an export answers with a member it had not", func(l *labdSays, _ *string) {
			l.answers["GET /api/v1/matrix.json"] = answering(t, l.answers["GET /api/v1/matrix.json"], func(v map[string]any) any {
				for _, row := range v["rows"].([]any) {
					row.(map[string]any)["tier"] = "extended"
				}
				return v
			})
		}, "api/openapi.yaml tells MatrixExport in another shape than labd gives it"},
		{"an export answers null where it never did", func(l *labdSays, _ *string) {
			l.answers["GET /api/v1/aurora.json"] = answering(t, l.answers["GET /api/v1/aurora.json"][:1], func(v map[string]any) any {
				v["method"] = nil
				return v
			}, l.answers["GET /api/v1/aurora.json"]...)
		}, "api/openapi.yaml tells AuroraExport in another shape than labd gives it"},
		{"an export answers without a member every answer had", func(l *labdSays, _ *string) {
			l.answers["GET /api/v1/reports.json"] = answering(t, l.answers["GET /api/v1/reports.json"][:1], func(v map[string]any) any {
				delete(v, "catalogue_version")
				return v
			}, l.answers["GET /api/v1/reports.json"]...)
		}, "api/openapi.yaml tells ReportsExport in another shape than labd gives it"},
		{"the lab never asks for an export", func(l *labdSays, _ *string) {
			delete(l.answers, "GET /api/v1/aurora.json")
		}, "GET /api/v1/aurora.json" + inTheLab + "there is no answer to tell a shape from"},
		{"the lab has no report of a Mac with a handle", func(l *labdSays, _ *string) {
			l.answers["GET /api/v1/reports.json"] = answering(t, l.answers["GET /api/v1/reports.json"], func(v map[string]any) any {
				for _, report := range v["reports"].([]any) {
					report.(map[string]any)["mac_handle"] = nil
				}
				return v
			})
		}, "GET /api/v1/reports.json" + inTheLab + "reports.mac_handle is null in every answer"},
		{"the mark of an export names a member no answer has", func(l *labdSays, _ *string) {
			at := slices.IndexFunc(l.web, func(m webRoute) bool { return m.route == "GET /api/v1/aurora.json" })
			l.web[at].gives = seen{name: "AuroraExport", byName: []string{"chips.cells", "chips.rows"}}
		}, "GET /api/v1/aurora.json" + inTheLab + "no answer has members at chips.rows"},
		{"an export takes the name of a Go type", func(l *labdSays, _ *string) {
			at := slices.IndexFunc(l.web, func(m webRoute) bool { return m.route == "GET /api/v1/aurora.json" })
			l.web[at].gives = seen{name: "Job", byName: []string{"chips.cells", "chips.cells.tester_machines"}}
		}, "GET /api/v1/aurora.json: two shapes would both be Job in the contract"},
		{"a route is marked for the web", func(l *labdSays, _ *string) {
			l.web = append(l.web, webRoute{route: "GET /api/retired", area: inFleet, says: "The Retired Macs.", gives: plainText})
		}, "labd marks GET /api/retired for the web, and api/openapi.yaml does not have it"},
		{"a mark names a route labd does not serve", func(l *labdSays, _ *string) {
			l.web = append(l.web, webRoute{route: "GET /api/nothing", area: inFleet, says: "Nothing.", gives: plainText})
		}, "GET /api/nothing is marked for the web, and labd does not serve it"},
		{"labd serves a new page route", func(l *labdSays, _ *string) {
			l.pages = append(l.pages, pageRoute{pattern: "GET /new-page", who: l.pages[0].who})
		}, "labd serves the page route GET /new-page, and the list of today's page routes (pagesToday) does not have it"},
		{"labd serves a new page outside its page table", func(l *labdSays, _ *string) {
			l.routes = append(l.routes, route{pattern: "GET /new-page", reach: anyone})
		}, "labd serves GET /new-page outside /api/, and the list of today's page routes (pagesToday) does not have it"},
		{"the file loses a page route", func(_ *labdSays, file *string) {
			*file = strings.Replace(*file, "  - route: \"GET /macs\"\n", "  - route: \"GET /gone\"\n", 1)
		}, "labd serves the page route GET /macs, and api/openapi.yaml's list of today's page routes does not have it"},
		{"the list keeps a page route labd no longer serves", func(l *labdSays, _ *string) {
			l.pages = slices.DeleteFunc(l.pages, func(p pageRoute) bool { return p.pattern == "GET /macs" })
		}, "api/openapi.yaml lists the page route GET /macs, which labd does not serve"},
		{"what takes a browser-only page's place takes a Lab token", func(l *labdSays, _ *string) {
			*row(l, "POST /me/tokens") = browserOnly("POST /me/tokens", 137, "POST /api/jobs")
		}, `only a browser session reaches POST /me/tokens today, so what takes its place is called with a Web pass and never a Lab token: POST /api/jobs is called with "either"`},
		{"what takes the lab sign-in approval's place takes a Lab token", func(l *labdSays, _ *string) {
			row(l, "GET /sign-in/mac/{id}").calls = []string{"GET /api/devices/{name}"}
		}, `only a browser session reaches GET /sign-in/mac/{id} today, so what takes its place is called with a Web pass and never a Lab token: GET /api/devices/{name} is called with "either"`},
		{"what takes the account page's place takes a Lab token, and is not the route that may", func(l *labdSays, _ *string) {
			me := row(l, "GET /me")
			me.either, me.calls = []string{"GET /api/devices"}, []string{"GET /api/devices", "GET /api/jobs"}
		}, `only a browser session reaches GET /me today, so what takes its place is called with a Web pass and never a Lab token: GET /api/jobs is called with "either"`},
		{"a page that is not browser-only names what a Lab token reaches too", func(l *labdSays, _ *string) {
			row(l, "GET /jobs").either = []string{"GET /api/jobs"}
		}, "the list of today's page routes names what a Lab token reaches too of GET /jobs, which is not browser-only"},
		{"a Lab token is to reach a route that is not marked for the web", func(l *labdSays, _ *string) {
			l.tokens = append(l.tokens, "GET /api/jobs/{id}/wait")
		}, "a Lab token is to reach GET /api/jobs/{id}/wait (tokenRoutes), which is not marked for the web"},
		{"a Lab token is to reach a route anyone may call", func(l *labdSays, _ *string) {
			l.tokens = append(l.tokens, "GET /api/v1/matrix.json")
		}, "GET /api/v1/matrix.json: anyone may call it, so it is no route for a Lab token to reach (tokenRoutes)"},
		{"a route refuses a kind of viewer its reach does not let in", func(l *labdSays, _ *string) {
			at := slices.IndexFunc(l.web, func(m webRoute) bool { return m.route == "GET /api/builds" })
			l.web[at].refuses = "M team member"
		}, `GET /api/builds: it refuses "M team member", which its reach does not let in`},
		{"a relayed route is no GET", func(l *labdSays, _ *string) {
			at := slices.IndexFunc(l.web, func(m webRoute) bool { return m.route == "POST /api/jobs" })
			l.web[at].relay = true
		}, "POST /api/jobs: the web's read relay passes on a GET only"},
		{"anything else of the file changes", func(_ *labdSays, file *string) {
			*file = strings.Replace(*file, "x-lab-relay: true", "x-lab-relay: false", 1)
		}, "api/openapi.yaml is not what labd gives: line "},
	} {
		changed, text := saysOfCopy(l), string(file)
		c.change(&changed, &text)
		if d := disagreements(text, changed); !slices.ContainsFunc(d, func(s string) bool { return strings.Contains(s, c.told) }) {
			t.Errorf("when %s, the test says %q, not %q", c.when, d, c.told)
		}
	}
}

// answering are labd's answers as change leaves each of them, with more
// after them.
func answering(t *testing.T, answers []labdAnswer, change func(map[string]any) any, more ...labdAnswer) []labdAnswer {
	t.Helper()
	var out []labdAnswer
	for _, a := range answers {
		var v map[string]any
		if err := json.Unmarshal(a.body, &v); err != nil {
			t.Fatal(err)
		}
		body, err := json.Marshal(change(v))
		if err != nil {
			t.Fatal(err)
		}
		a.body = body
		out = append(out, a)
	}
	return append(out, more...)
}

func saysOfCopy(l labdSays) labdSays {
	return labdSays{slices.Clone(l.routes), slices.Clone(l.web), slices.Clone(l.pages), slices.Clone(l.today), slices.Clone(l.tokens), maps.Clone(l.answers)}
}

// labdAnswer is one answer of labd to a call of a route of the contract,
// with the kind of viewer labd says its caller is, "" when it says none.
type labdAnswer struct {
	status int
	header http.Header
	body   []byte
	viewer string
	// pass is whether the call came with a Web pass, on the web's socket.
	pass bool
}

// labdAnswers keeps labd's answers to the calls of the contract's routes
// that pass through it, by route.
type labdAnswers struct {
	routes *http.ServeMux
	mu     sync.Mutex
	got    map[string][]labdAnswer
	// passKey signs the Web passes of the contract's lab.
	passKey ed25519.PrivateKey
}

const streamRoute = "GET /api/stream"

func answersTo(marks []webRoute) *labdAnswers {
	a := &labdAnswers{routes: http.NewServeMux(), got: map[string][]labdAnswer{}}
	for _, m := range marks {
		// The stream ends with its request: its caller keeps what it read.
		if m.route != streamRoute {
			a.routes.Handle(m.route, http.NotFoundHandler())
		}
	}
	return a
}

func (a *labdAnswers) keep(route string, said labdAnswer) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.got[route] = append(a.got[route], said)
}

// of is labd's handler with its answers kept, each with who asked.
func (a *labdAnswers) of(labd http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, route := a.routes.Handler(r)
		if route == "" {
			labd.ServeHTTP(w, r)
			return
		}
		said := httptest.NewRecorder()
		labd.ServeHTTP(said, r)
		header, body := said.Header().Clone(), said.Body.Bytes()
		for name, values := range header {
			w.Header()[name] = values
		}
		if header.Get("Content-Type") == "" && len(body) > 0 {
			// net/http names the kind of an answer that names none.
			header.Set("Content-Type", http.DetectContentType(body))
		}
		a.keep(route, labdAnswer{said.Code, header, slices.Clone(body), viewerOf(labd, r, a.passKey), r.Header.Get(webpass.Header) != ""})
		w.WriteHeader(said.Code)
		w.Write(body)
	})
}

// viewerOf is the kind of viewer the caller of r is. labd says it: it is
// asked who they are, with what they showed it. A Web pass is good for one
// request, so the person it names is asked with a pass of their own,
// signed with key.
func viewerOf(labd http.Handler, r *http.Request, key ed25519.PrivateKey) string {
	pass := r.Header.Get(webpass.Header)
	if r.Header.Get("Authorization") == "" && r.Header.Get("Cookie") == "" && pass == "" {
		return roles.SignedOut.String()
	}
	who := httptest.NewRequest("GET", "/api/auth", nil).WithContext(r.Context())
	who.Host = r.Host
	who.RemoteAddr, who.Header = r.RemoteAddr, r.Header.Clone()
	who.Header.Del("Content-Length")
	if pass != "" {
		p, err := webpass.Parse(pass, []ed25519.PublicKey{key.Public().(ed25519.PublicKey)})
		if err != nil {
			return ""
		}
		if p.Own {
			return webViewer
		}
		who.Header.Set(webpass.Header, testPass(key, p.Account, "GET", "/api/auth"))
	}
	said := httptest.NewRecorder()
	labd.ServeHTTP(said, who)
	var caller struct {
		Kind string `json:"kind"`
	}
	json.Unmarshal(said.Body.Bytes(), &caller)
	return caller.Kind
}

// startOf is an answer as a line of the test shows it: all of a short one.
func startOf(body []byte) string {
	const most = 300
	if len(body) <= most {
		return string(body)
	}
	return strings.ToValidUTF8(string(body[:most]), "") + "…"
}

// unlike are the ways labd's answers part from what the contract tells of
// them, none when they keep to it. got are its answers to calls made with a
// Lab token, with a Web pass, or with nothing where anyone may call: every
// route of the contract has to have answered one. A route called with a
// Web pass only has to have answered a Web pass, and refused a Lab token.
func (w *written) unlike(marks []webRoute, got map[string][]labdAnswer) []string {
	var out []string
	for _, m := range marks {
		good := slices.DeleteFunc(slices.Clone(got[m.route]), func(a labdAnswer) bool { return a.status != http.StatusOK })
		if w.with[m.route] == withWebPass || w.with[m.route] == withWebOwn {
			tokens := slices.DeleteFunc(slices.Clone(got[m.route]), func(a labdAnswer) bool { return a.pass })
			if len(tokens) == 0 {
				out = append(out, fmt.Sprintf("%s is called with a Web pass only, and the contract's lab never called it with a Lab token to see it refused (theContractsLab)", m.route))
			}
			for _, a := range tokens {
				if a.status != http.StatusUnauthorized && a.status != http.StatusForbidden {
					out = append(out, fmt.Sprintf("%s is called with a Web pass only, and labd answered a Lab token with %d", m.route, a.status))
					break
				}
			}
			good = slices.DeleteFunc(good, func(a labdAnswer) bool { return !a.pass })
			if len(good) == 0 {
				out = append(out, fmt.Sprintf("%s is called with a Web pass only, and the contract's lab never had it answer one (theContractsLab)", m.route))
				continue
			}
		}
		if len(good) == 0 {
			out = append(out, fmt.Sprintf("%s gave the contract's lab no answer, so what it answers went unchecked: have the lab call it (theContractsLab)", m.route))
			continue
		}
		tells, shape := w.media[m.route], w.answers[m.route]
		for _, a := range good {
			kind, _, _ := strings.Cut(a.header.Get("Content-Type"), ";")
			if tells != "*/*" && kind != tells {
				out = append(out, fmt.Sprintf("%s answers as %q, and the contract tells %s", m.route, kind, tells))
				break
			}
			if tells != asJSON {
				continue
			}
			var v any
			if err := json.Unmarshal(a.body, &v); err != nil {
				out = append(out, fmt.Sprintf("%s answers %s: %v", m.route, startOf(a.body), err))
				break
			}
			if shape == nil {
				continue
			}
			if err := contract.Conforms(shape, w.named, v); err != nil {
				out = append(out, fmt.Sprintf("%s answers %s, which is not the shape the contract tells: %v", m.route, startOf(a.body), err))
				break
			}
		}
		for _, h := range m.tells {
			if !slices.ContainsFunc(good, func(a labdAnswer) bool { return a.header.Get(h) != "" }) {
				out = append(out, fmt.Sprintf("%s answered without %s, which the contract tells", m.route, h))
			}
		}
		if m.refuses != "" && !slices.ContainsFunc(got[m.route], func(a labdAnswer) bool { return a.status == http.StatusForbidden && a.viewer == m.refuses }) {
			out = append(out, fmt.Sprintf("%s is to refuse a kind of viewer its reach lets in (%s), and the contract's lab never saw it refuse one: have one of that kind call it (theContractsLab)", m.route, m.refuses))
		}
	}
	return out
}

// theContractsLab is labd answering every route of the contract, each call
// made with a Lab token: a lab whose own Mac runs what it is asked, from a
// Lease to the Promotion of a Release, and a lab whose record holds what
// that Mac does not give. A third holds the public results, which anyone
// reads: the shape of each export is told from what it answers there.
func theContractsLab(t *testing.T, marks []webRoute) map[string][]labdAnswer {
	t.Helper()
	kept := answersTo(marks)

	l, manifest, _ := installedLabWith(t, labConfig{oob: true, wrap: kept.of}, nil)
	mac := "/api/devices/" + l.name
	ask := func(method, target string, body any) string {
		t.Helper()
		r, said := l.as(harnessToken, method, target, body)
		if r.StatusCode != http.StatusOK {
			t.Errorf("%s %s: %s %s", method, target, r.Status, said)
		}
		return said
	}
	stream, _ := http.NewRequestWithContext(t.Context(), "GET", l.url+"/api/stream?device="+l.name, nil)
	stream.Header.Set("Authorization", "Bearer "+harnessToken)
	if r, err := http.DefaultClient.Do(stream); err != nil {
		t.Error(err)
	} else {
		kept.keep(streamRoute, labdAnswer{status: r.StatusCode, header: r.Header})
		r.Body.Close()
	}
	ask("PATCH", mac, map[string]string{"label": "on the bench"})
	l.freeLease()
	l.leaseAs(harnessAda, 10*time.Minute)
	ran := l.jobAPI(l.mustSubmitAs(harnessAda, api.JobSpec{InstalledManifest: manifest}), 2*time.Minute)
	l.expect(ran, api.OutcomePass)
	ask("GET", "/api/jobs?device="+l.name, nil)
	if len(ran.Result.Logs) == 0 {
		t.Fatalf("job %s kept no file", ran.ID)
	}
	ask("GET", "/api/jobs/"+ran.ID+"/files/"+ran.Result.Logs[0], nil)
	promotion := map[string]any{"device": l.name, "job": ran.ID}
	ask("POST", "/api/installed/9.9/promote", promotion)
	ask("POST", "/api/installed/9.9/verdict", api.VerdictRequest{State: api.ReleaseQualified, Note: "it holds"})
	ask("POST", "/api/installed/9.9/verdict", api.VerdictRequest{State: api.ReleaseQualified, Note: "it holds", Confirm: true})
	promotion["confirm"] = true
	ask("POST", "/api/installed/9.9/promote", promotion)
	ask("GET", "/api/installed", nil)
	ask("POST", mac+"/screenshot", nil)
	ask("GET", mac+"/screens", nil)
	ask("GET", mac+"/screens/latest", nil)
	ask("GET", mac+"/logs?source=kernel&lines=10", nil)
	if r, said := l.execAs(harnessAda, "uname -a"); r.StatusCode != http.StatusOK {
		t.Errorf("an exec on %s: %s %s", l.name, r.Status, said)
	}
	ask("GET", mac+"/execs", nil)
	if r, said := l.as(l.member("grace").Token, "GET", mac+"/audit", nil); r.StatusCode != http.StatusForbidden {
		t.Errorf("the Audit log of %s, asked by an M team member: %s %s", l.name, r.Status, said)
	}
	ask("GET", mac+"/leases", nil)
	ask("GET", mac, nil)
	ask("GET", "/api/devices", nil)
	ask("GET", "/api/me", nil)
	// A page that only a person reaches is no Lab token's.
	for _, page := range []string{"/api/macs/" + l.name, "/api/boot", "/api/compares", "/api/releases"} {
		if r, said := l.as(harnessToken, "GET", page, nil); r.StatusCode != http.StatusForbidden {
			t.Errorf("GET %s with a Lab token: %s %s", page, r.Status, said)
		}
	}
	// A Hard reset restarts the Mac: the lab asks more of it once it is back.
	booted := l.s.dev(l.name).snapshot().BootID
	ask("POST", mac+"/reset", nil)
	l.waitDevice(func(d api.Device) bool { return d.State == api.StateReady && d.BootID != booted })
	var again api.Job
	json.Unmarshal([]byte(ask("POST", "/api/jobs/"+ran.ID+"/retry", nil)), &again)
	ask("POST", "/api/jobs/"+again.ID+"/cancel", nil)
	ask("DELETE", mac+"/lease", nil)
	// What only the web calls for a person refuses a Lab token.
	for _, call := range [][2]string{{"GET", "/api/sign-in/mac/0123"}, {"POST", "/api/sign-in/mac/0123/approve"}} {
		if r, said := l.as(harnessToken, call[0], call[1], nil); r.StatusCode != http.StatusForbidden {
			t.Errorf("%s %s with a Lab token: %s %s", call[0], call[1], r.Status, said)
		}
	}

	// The second lab is called as the lab's web calls it: on the web's
	// socket, with a Web pass for a signed-in person.
	kept.passKey = newKey(t)
	keyFile := filepath.Join(t.TempDir(), "web-pass.pub")
	writeKeys(t, keyFile, kept.passKey)
	agentBinary := filepath.Join(t.TempDir(), "lab-agent")
	if err := os.WriteFile(agentBinary, fakeArm64AgentELF(true), 0o755); err != nil {
		t.Fatal(err)
	}
	p := macLab(t, func(c *Config) {
		c.OMT, c.OMTPublish = true, true
		c.WebPassKeys = keyFile
		c.AgentBinary = agentBinary // what `lab lend` hands a Mac
	})
	p.h = kept.of(p.h)
	p.signedIn(maintainerID)
	p.signedIn(ownerID)
	const ravi, owner = int64(maintainerID), int64(ownerID)
	asked := func(account int64, method, target, body string) {
		t.Helper()
		if w := p.withPass(kept.passKey, account, method, target, body); w.Code != http.StatusOK {
			t.Errorf("%s %s: %d %s", method, target, w.Code, w.Body)
		}
	}
	keep := func(path string, text []byte) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, text, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	now := p.s.now()
	p.lrMac("m1-pro", "j316s", nil)
	p.pubMac("vera-macbook", true, true)
	asked(owner, "POST", "/api/devices/vera-macbook/window", `{"replace":true,"rules":["mon-fri 19:00-07:00"]}`)
	asked(owner, "POST", "/api/macs/vera-macbook/window", `{"device_id":"`+p.s.dev("vera-macbook").snapshot().ID+`","mode":"custom","day":["sat"],"from":"10:00","to":"12:00"}`)
	asked(ravi, "POST", "/api/devices/vera-macbook/counted", `{"counted":true}`)
	// labd's copy of the Mac's Audit log.
	entry, _ := json.Marshal(api.AuditEntry{Time: now, Maintainer: "ravi", AccountID: maintainerID, Action: "exec: uname -a", End: 120})
	keep(p.s.auditPath("vera-macbook"), append(entry, '\n'))
	asked(ravi, "GET", "/api/devices/vera-macbook/audit", "")
	asked(ravi, "GET", "/api/devices/m1-pro/macos", "")
	if _, err := p.s.macOS().queueRun(p.s.dev("m1-pro").snapshot().ID, &api.MacOSRun{ID: "run-1", Mac: "m1-pro", Tier: api.TierExtended, Set: testSet, PerfRun: 7, Attended: true, State: api.MacOSQueued, Queued: now}, now); err != nil {
		t.Fatal(err)
	}
	asked(ravi, "GET", "/api/devices/m1-pro/macos-runs", "")
	asked(ravi, "POST", "/api/devices/m1-pro/macos/at-mac", "")
	asked(ravi, "GET", "/api/me", "")
	asked(owner, "GET", "/api/me", "")
	asked(ravi, "GET", "/api/macs/m1-pro", "")
	asked(ravi, "GET", "/api/macs/m1-pro?tab=records", "")
	asked(owner, "GET", "/api/macs/vera-macbook", "")
	asked(ravi, "GET", "/api/boot?mac=m1-pro", "")
	relFreeze(t, p.s, "9.8", now.Add(-time.Hour), Person{AccountID: ownerID, Handle: "owner"}, kernelPackage("9.8-1"),
		api.ReleaseMac{Mac: "m1-pro", DeviceID: p.s.dev("m1-pro").snapshot().ID, Board: "apple,j316s", Configuration: "j316s, 10 CPU and 16 GPU cores"})
	asked(ravi, "GET", "/api/releases", "")
	asked(ravi, "GET", "/api/releases?open=9.8", "")

	p.ran("j-ran", "m1-pro", maintainerID, nil, nil)
	asked(ravi, "POST", "/api/jobs/j-ran/publish", "")
	asked(ravi, "GET", "/api/jobs/j-ran", "")
	asked(ravi, "GET", "/api/jobs/j-ran/view", "")
	asked(ravi, "GET", "/api/job-list", "")
	asked(ravi, "GET", "/api/jobs/j-ran/log", "")
	asked(owner, "POST", "/api/macs/m1-pro/hard-reset", "{}")
	asked(ravi, "GET", "/api/fleet-own", "")
	_, after := p.pcSets()
	p.pcCompare("c-done", now.Add(-3*time.Hour), api.CompareSpec{Before: "7.2", After: after.Name, Tier: api.TierExtended}, nil)
	asked(ravi, "GET", "/api/compares", "")
	asked(ravi, "POST", "/api/compares/c-done/publish", "")
	asked(ravi, "GET", "/api/compares/c-done", "")
	// A Compare takes "done" only while it waits for hands.
	hands := p.s.hands()
	hands.mu.Lock()
	hands.m["c-done"] = make(chan string, 1)
	hands.mu.Unlock()
	asked(ravi, "POST", "/api/compares/c-done/done", "")

	asked(ravi, "GET", "/api/sets", "")
	asked(ravi, "GET", "/api/sets/"+after.Name, "")
	kernel, err := putArtifactForTest(p.s, "a kernel")
	if err != nil {
		t.Fatal(err)
	}
	built := &api.Build{ID: "b0001-000001-abcd", State: api.BuildDone, Created: now, Files: []api.BuildFile{{Name: "kernel.tar.zst", SHA256: kernel}}}
	p.s.saveBuild(built)
	keep(filepath.Join(p.s.buildDir(built.ID), "build.log"), []byte("CC a.o\n"))
	p.s.saveBuild(&api.Build{ID: "b0002-000002-abcd", State: api.BuildQueued, Created: now})
	asked(ravi, "GET", "/api/builds", "")
	asked(ravi, "GET", "/api/builds/"+built.ID, "")
	asked(ravi, "GET", "/api/builds/"+built.ID+"/log?offset=0", "")
	asked(ravi, "GET", "/api/builds/"+built.ID+"/log?tail=1", "")
	asked(ravi, "GET", "/api/builds/"+built.ID+"/files/kernel.tar.zst", "")
	asked(ravi, "POST", "/api/builds/b0002-000002-abcd/cancel", "")
	asked(ravi, "POST", "/api/builds/b0002-000002-abcd/cancel", `{"confirm":true}`)

	a, release := strings.Repeat("a", 32), strings.Repeat("1", 32)
	ninety, hundred := 90.0, 100.0
	measured := reports.Performance{
		Macs:     []reports.PerfMac{{Key: a, Kind: reports.PerfLabOwned, Board: "j314s", CPU: 10, GPU: 16}},
		Releases: []reports.PerfRelease{{Key: release, Kernel: "6.18.1-1", Verdict: reports.PerfQualified, Position: 1}},
		Values: []reports.PerfValue{
			{Mac: a, Set: testSet, Side: "macos", MacOSVersion: "27.2.1", MacOSBuild: "27C101", Metric: "coremark-single", Value: &hundred, Unit: "iterations/s", Measured: now},
			{Mac: a, Set: testSet, Side: "omarchy", Release: release, Metric: "coremark-single", Value: &ninety, Unit: "iterations/s", Measured: now},
		},
	}
	if _, err := p.s.reports.PublishPerformance(measured, now); err != nil {
		t.Fatal(err)
	}
	for _, export := range []string{"performance", "matrix", "aurora", "reports"} {
		asked(ravi, "GET", "/api/v1/"+export+".json", "")
	}
	asked(ravi, "GET", "/api/performance", "")
	asked(ravi, "GET", "/api/perf/macs", "")
	bench, _ := perfLab(t, labConfig{wrap: kept.of}, nil)
	bench.perfRelease("7.3", bench.s.now(), []string{bench.name})
	bench.expect(bench.nthPerfJob(1), api.OutcomePass)
	bench.as(harnessToken, "POST", "/api/perf/rerun", api.PerfRerunRequest{Mac: bench.name, Release: "7.3"})
	bench.expect(bench.nthPerfJob(2), api.OutcomePass)
	asked(ravi, "GET", "/api/performance/j314s/10c-16g", "")
	asked(ravi, "POST", "/api/devices/vera-macbook/end-enrollment", "")
	// A lab sign-in, read and approved in the web by the person who ran it.
	signIn := p.lrMac("m2-max", "j416c", nil)
	p.answersSignIn(signIn, "m2-max")
	runner := p.signedIn(maintainerID)
	runner.mustLease("m2-max", "ravi@desk", 0)
	ticket := runner.mustStartSignIn("m2-max", true)
	asked(ravi, "GET", "/api/sign-in/mac/"+ticket.ID, "")
	asked(ravi, "POST", "/api/sign-in/mac/"+ticket.ID+"/approve", "")

	// The web's own calls, with its own pass; a Lab token is refused there.
	own := func(method, target, body string) {
		t.Helper()
		for _, token := range []bool{false, true} {
			r := httptest.NewRequest(method, target, strings.NewReader(body))
			r = r.WithContext(onListener(r.Context(), webSocket))
			r.RemoteAddr = "@"
			r.Header.Set(webAddrHeader, "203.0.113.9")
			r.Header.Set("User-Agent", "lab-web/0 (test)")
			r.Header.Set("Content-Type", "application/json")
			if token {
				r.Header.Set("Authorization", "Bearer "+harnessToken)
			} else {
				now := time.Now()
				r.Header.Set(webpass.Header, webpass.Mint(kept.passKey, webpass.Pass{Own: true, ID: nextPassID(), Method: method, Path: target, Made: now, Expires: now.Add(30 * time.Second)}))
			}
			w := httptest.NewRecorder()
			p.h.ServeHTTP(w, r)
			if !token && w.Code != http.StatusOK {
				t.Errorf("%s %s with the web's own pass: %d %s", method, target, w.Code, w.Body)
			}
		}
	}
	p.gh.AddUser(petraID, petraHandle)
	own("POST", "/api/web/sign-in", `{"account":7700501,"handle":"petra"}`)
	p.signedIn(maintainerID).did(personPath(petraID, "end-all-access"), "sure", "yes")
	own("POST", "/api/web/sign-in", `{"account":7700501,"handle":"petra"}`)
	own("GET", "/api/web/cuts", "")
	own("POST", "/api/web/sessions/ended", `{"session":"web-session-1"}`)
	var cut int64
	p.s.store.db.QueryRow(`SELECT id FROM web_cuts`).Scan(&cut)
	own("DELETE", "/api/web/cuts/"+strconv.FormatInt(cut, 10), "")

	// What only a page gave before, as the lab's web asks it: People, a
	// Volunteer's own Macs, the Maintainers' actions on reports, Macs by
	// Chip and Status.
	const grace, edith, linus = int64(graceID), int64(edithID), int64(linusID)
	twice := func(account int64, target, body string) {
		t.Helper()
		asked(account, "POST", target, body)
		asked(account, "POST", target, strings.Replace(strings.Replace(body, "{}", `{"confirm":true}`, 1), "{\"", `{"confirm":true,"`, 1))
	}
	refused := func(account int64, method, target, body string) {
		t.Helper()
		if w := p.withPass(kept.passKey, account, method, target, body); w.Code != http.StatusForbidden {
			t.Errorf("%s %s: %d %s, want it refused", method, target, w.Code, w.Body)
		}
	}
	p.signedIn(graceID).makeToken("laptop", "90")
	p.signedIn(linusID)
	edithB := p.signedIn(edithID)
	edithB.did("/lend/request", "model", lendModelID, "note", "a Mac on the desk")
	asked(ravi, "GET", "/api/people", "")
	asked(ravi, "POST", "/api/people/mark", `{"handle":"grace","as":"m-team"}`)
	asked(ravi, "POST", "/api/people/mark", `{"handle":"linus","as":"invite"}`)
	asked(ravi, "GET", fmt.Sprintf("/api/people/%d", grace), "")
	asked(owner, "GET", fmt.Sprintf("/api/people/%d", grace), "")
	asked(ravi, "POST", fmt.Sprintf("/api/people/%d/request/decline", edith), `{"reason":"not this model"}`)
	edithB.did("/lend/request", "model", lendModelID, "note", "a Mac on the desk")
	asked(ravi, "POST", fmt.Sprintf("/api/people/%d/request/approve", edith), "")
	asked(ravi, "POST", fmt.Sprintf("/api/people/%d/cap", edith), `{"macs":6}`)
	refused(ravi, "POST", fmt.Sprintf("/api/people/%d/maintainer", grace), "")
	asked(owner, "POST", fmt.Sprintf("/api/people/%d/maintainer", grace), "")
	refused(ravi, "POST", fmt.Sprintf("/api/people/%d/maintainer/remove", grace), "")
	twice(owner, fmt.Sprintf("/api/people/%d/maintainer/remove", grace), "{}")
	asked(ravi, "POST", fmt.Sprintf("/api/people/%d/m-team", edith), "")
	twice(ravi, fmt.Sprintf("/api/people/%d/m-team/remove", edith), "{}")
	twice(ravi, fmt.Sprintf("/api/people/%d/tokens/%d/revoke", grace, p.tokenID(graceID, "laptop")), "{}")
	twice(ravi, fmt.Sprintf("/api/people/%d/end-all-access", grace), "{}")
	p.mustMacSignIn("graces-mac", graceID)
	twice(ravi, fmt.Sprintf("/api/people/%d/macs/%d/sign-out", grace, p.macSignIns(graceID)[0].ID), "{}")
	p.lrMac("lab-air", "j314s", nil)
	if w := p.signedIn(graceID).write("POST", "/api/devices/lab-air/lease", `{"holder":"grace","ttl_sec":3600}`); w.Code != 200 {
		t.Fatal(w.Body)
	}
	twice(ravi, fmt.Sprintf("/api/people/%d/leases/lab-air/end", grace), `{"why":"the Mac is needed"}`)

	p.lrMac("linus-mac", "j314s", func(d *api.Device) {
		lrVolunteers(api.AccessFull, now.Add(24*time.Hour))(d)
		d.VolunteerID, d.Publish = linusID, true
	})
	p.lrMac("linus-air", "j314s", func(d *api.Device) {
		lrVolunteers(api.AccessFull, now.Add(24*time.Hour))(d)
		d.VolunteerID = linusID
	})
	p.ran("j-linus", "linus-mac", maintainerID, nil, nil)
	var published publishedReport
	if w := p.withPass(kept.passKey, ravi, "POST", "/api/jobs/j-linus/publish", ""); w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &published) != nil {
		t.Fatalf("the report of j-linus, published: %d %s", w.Code, w.Body)
	}
	report := published.ReportURL[strings.LastIndex(published.ReportURL, "/")+1:]
	asked(linus, "GET", "/api/my-macs", "")
	twice(linus, "/api/my-macs/linus-mac/pause", `{"until":"2030-01-01T07:00"}`)
	asked(linus, "POST", "/api/my-macs/linus-mac/resume", "")
	twice(linus, "/api/my-macs/linus-mac/limit", "{}")
	asked(linus, "POST", "/api/my-macs/linus-mac/remove-limit", "")
	asked(linus, "POST", "/api/my-macs/linus-mac/window", `{"mode":"custom","day":["mon","tue"],"from":"19:00","to":"07:00"}`)
	asked(linus, "POST", "/api/my-macs/linus-mac/macos", "")
	asked(ravi, "GET", "/api/macs", "")
	asked(ravi, "GET", "/api/results/reports", "")
	asked(ravi, "GET", "/api/reports", "")
	asked(ravi, "POST", "/api/reports/"+report+"/hide", "")
	asked(ravi, "GET", "/api/reports/"+report, "")
	asked(ravi, "POST", "/api/reports/"+report+"/show", "")
	asked(ravi, "GET", "/api/status", "")
	twice(linus, "/api/my-macs/linus-mac/reports/"+report+"/delete", "{}")
	p.ran("j-linus-2", "linus-mac", maintainerID, nil, nil)
	if w := p.withPass(kept.passKey, ravi, "POST", "/api/jobs/j-linus-2/publish", ""); w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &published) != nil {
		t.Fatalf("the report of j-linus-2, published: %d %s", w.Code, w.Body)
	}
	twice(ravi, "/api/reports/"+published.ReportURL[strings.LastIndex(published.ReportURL, "/")+1:]+"/delete", "{}")
	twice(linus, "/api/my-macs/linus-mac/leave", `{"device_id":"`+p.s.dev("linus-mac").snapshot().ID+`"}`)
	twice(ravi, fmt.Sprintf("/api/people/%d/enrollments/linus-air/end", linus), `{"device_id":"`+p.s.dev("linus-air").snapshot().ID+`"}`)
	twice(ravi, fmt.Sprintf("/api/people/%d/block", edith), `{"reason":"spam"}`)
	asked(ravi, "POST", fmt.Sprintf("/api/people/%d/unblock", edith), "")
	twice(ravi, fmt.Sprintf("/api/people/%d/forget", edith), "{}")
	// A person's own account, as the lab's web asks it.
	asked(grace, "GET", "/api/me/account", "")
	asked(grace, "POST", "/api/me/tokens", `{"name":"contract laptop","period":"30"}`)
	graceToken := p.tokenID(graceID, "contract laptop")
	asked(grace, "POST", fmt.Sprintf("/api/me/tokens/%d/renew", graceToken), "")
	twice(grace, fmt.Sprintf("/api/me/tokens/%d/revoke", graceToken), "{}")
	p.mustMacSignIn("graces-desk", graceID)
	twice(grace, fmt.Sprintf("/api/me/macs/%d/sign-out", p.macSignIns(graceID)[0].ID), "{}")
	twice(grace, "/api/me/forget", "{}")
	twice(grace, "/api/me/sign-out-everywhere", "{}")
	twice(linus, "/api/me/end-all-access", "{}")

	// Lending a Mac, and the terms: a Request to lend, a code without leave
	// and with it, its approval and its cancelling, and changed terms.
	const petra = int64(petraID)
	asked(petra, "GET", "/api/terms", "")
	asked(petra, "GET", "/api/lend", "")
	asked(petra, "POST", "/api/lend/request", `{"model":"`+lendModelID+`","note":"a Mac on the desk"}`)
	twice(petra, "/api/lend/request/withdraw", "{}")
	asked(petra, "POST", "/api/lend/request", `{"model":"`+lendModelID+`"}`)
	asked(petra, "GET", "/api/lend", "")
	asked(petra, "GET", "/api/lend/confirm", "")
	lending, _ := p.startLend([]string{"apple," + lendModelID}, true)
	asked(petra, "POST", "/api/lend/confirm", `{"code":"`+lending.Code+`"}`)
	asked(ravi, "POST", fmt.Sprintf("/api/people/%d/request/approve", petra), "")
	lending, _ = p.startLend([]string{"apple," + lendModelID}, true)
	asked(petra, "POST", "/api/lend/confirm", `{"code":"`+lending.Code+`"}`)
	asked(petra, "POST", "/api/lend/confirm/approve", `{"code":"`+lending.Code+`","name":"petra-air","accept_terms":"`+termsSum()+`"}`)
	lending, _ = p.startLend([]string{"apple," + lendModelID}, true)
	asked(petra, "POST", "/api/lend/confirm/cancel", `{"code":"`+lending.Code+`"}`)
	p.lrMac("petra-mini", "j314s", func(d *api.Device) {
		lrVolunteers(api.AccessFull, now.Add(24*time.Hour))(d)
		d.VolunteerID, d.TermsSHA256 = petraID, strings.Repeat("0", 64)
	})
	asked(petra, "POST", "/api/my-macs/accept-terms", `{"accept_terms":"`+termsSum()+`"}`)

	// A Lab token reaches none of what only a browser session reached.
	token := p.signedIn(maintainerID).makeToken("contract", "90")
	for _, m := range marks {
		if slices.Contains(tokenRoutes, m.route) || strings.HasPrefix(m.route, "GET /api/v1/") || m.route == "GET /api/status" || m.route == "GET /api/reports/{id}" {
			continue
		}
		method, path, _ := strings.Cut(m.route, " ")
		p.asToken(token, method, pathValue.ReplaceAllString(path, "x"), "203.0.113.9")
	}

	// The public results in every form an export gives them: the old site's
	// production reports and the repository's golden ones, Verified runs
	// among them, a report that says little of its build and one of no
	// build at all.
	results := newPublicLab(t, nil)
	results.h = kept.of(results.h)
	results.production()
	ids := []string{
		results.add(goldenDoc(t, "m2-max-image2"), "verified:a"),
		results.add(goldenDoc(t, "m2-max-converged"), "verified:b"),
		results.add(goldenDoc(t, "m1-pro-converged"), "c"),
	}
	bare := goldenDoc(t, "m1-pro-mx-mac")
	bare["system"].(doc)["packages"] = []any{doc{"name": "omarchy", "version": "4.0.0-1"}}
	ids = append(ids, results.add(bare, "d"))
	reference := goldenDoc(t, "m1-pro-mx-mac")
	reference["system"].(doc)["stack"] = "reference"
	ids = append(ids, results.add(reference, "e"))
	for _, id := range ids {
		results.export("/api/reports/" + id)
		results.export("/api/results/reports/" + id)
	}
	for _, export := range []string{
		"reports.json", "reports.json?gen=m2&tool=0.2.0",
		"matrix.json", "matrix.json?gen=m2&layer=asahi", "matrix.json?group=release", "matrix.json?group=model", "matrix.json?confirmed=1",
		"aurora.json",
	} {
		results.export("/api/v1/" + export)
	}
	// Aurora's table passes on what the catalogue expects of a chip
	// generation as the catalogue has it: it is asked again once a Verified
	// run on Aurora stands for each of them.
	cat, err := loadCatalogue()
	if err != nil {
		t.Fatal(err)
	}
	for i, chip := range cat.Chips().Keys() {
		about, _ := cat.Chips().Get(chip)
		socs, _ := about.(*reports.Object).Get("socs")
		onChip := goldenDoc(t, "m2-max-converged")
		onChip["machine"].(doc)["soc"] = socs.([]any)[0]
		results.add(onChip, fmt.Sprintf("verified:%c", 'f'+i))
	}
	results.export("/api/v1/aurora.json")

	// The pages of the public results, as their pages show a visitor, and
	// who a visitor is to the lab.
	for _, page := range []string{"/api/aurora", "/api/results/reports", "/api/home", "/api/matrix", "/api/matrix?group=build", "/api/gaps", "/api/data", "/api/me"} {
		results.export(page)
	}
	var features featuresPage
	var models modelsPage
	for page, into := range map[string]any{"/api/features": &features, "/api/models": &models} {
		if err := json.Unmarshal([]byte(results.export(page)), into); err != nil {
			t.Fatalf("GET %s: %v", page, err)
		}
	}
	if len(features.Layers) == 0 || len(features.Layers[0].Features) == 0 || len(models.Models) == 0 {
		t.Fatalf("the public results have no feature or model to open: %d layers, %d models", len(features.Layers), len(models.Models))
	}
	results.export("/api/features/" + features.Layers[0].Features[0].ID)
	results.export("/api/models/" + models.Models[0].Board)
	cmpLab, _ := compareLab(t, func(c *labConfig) { c.wrap = kept.of })
	cmpLab.compare(harnessToken, api.CompareRequest{After: "7.3"})
	perf, _ := perfLab(t, labConfig{wrap: kept.of}, nil)
	perf.perfRelease("7.3", perf.s.now(), []string{perf.name})
	perf.expect(perf.nthPerfJob(1), api.OutcomePass)
	perf.as(harnessToken, "POST", "/api/perf/rerun", api.PerfRerunRequest{Mac: perf.name, Release: "7.3"})
	// A candidate set, in results of its own: the exports above keep theirs.
	sets := newPublicLab(t, nil)
	sets.h = kept.of(sets.h)
	sets.add(onSet(goldenDoc(t, "m2-max-image2"), "edge-1"), "verified:a")
	sets.export("/api/candidates")
	sets.export("/api/candidates/edge-1")

	kept.mu.Lock()
	defer kept.mu.Unlock()
	return kept.got
}

// What labd answers is what the contract tells: the mark of a route names
// the type its handler writes and says truly whether the answer may be
// null, what the contract says is called with a Web pass only, labd refuses
// to a Lab token, and the kind of viewer a mark says a route refuses is the
// kind labd refuses. The answers are those of a labd that serves: the same
// ones part from a contract that says otherwise of them.
func TestTheContractsRoutesAnswerAsItTells(t *testing.T) {
	l := whatLabdSays(t)
	w, err := l.write()
	if err != nil {
		t.Fatal(err)
	}
	got := l.answers
	for _, d := range w.unlike(l.web, got) {
		t.Error(d)
	}
	if t.Failed() {
		return
	}

	mark := func(l *labdSays, route string) *webRoute {
		return &l.web[slices.IndexFunc(l.web, func(m webRoute) bool { return m.route == route })]
	}
	wait := webRoute{route: "GET /api/jobs/{id}/wait", area: inJobs, says: "One job, once it changes.", gives: &api.Job{}}
	const notTheShape = ", which is not the shape the contract tells: "
	for _, c := range []struct {
		when   string
		change func(l *labdSays)
		told   string
		why    string
	}{
		{"a handler writes another type than its mark names", func(l *labdSays) {
			mark(l, "POST /api/jobs/{id}/publish").gives = compareHandsDone{}
		}, `POST /api/jobs/{id}/publish answers {"report_url":`, notTheShape + "CompareHandsDone: member hands is missing"},
		{"an answer has a member its type lost", func(l *labdSays) {
			mark(l, "GET /api/devices/{name}/screens").gives = []struct {
				Name string `json:"name"`
			}{}
		}, "GET /api/devices/{name}/screens answers [{", " is not in the shape"},
		{"an answer is null where its mark says it never is", func(l *labdSays) {
			mark(l, "POST /api/installed/{release}/promote").gives = oneOf{promotionAsked{}, struct {
				Job       string   `json:"job"`
				KnownGood string   `json:"known_good"`
				Log       string   `json:"log"`
				Promoted  string   `json:"promoted"`
				Warnings  []string `json:"warnings,omitempty"`
			}{}}
		}, `POST /api/installed/{release}/promote answers {"job":`, notTheShape + "member warnings: <nil> is not array"},
		{"the lab never calls a route of the contract", func(l *labdSays) {
			l.web, l.tokens = append(l.web, wait), append(l.tokens, wait.route)
		}, "GET /api/jobs/{id}/wait gave the contract's lab no answer", ""},
		{"a Lab token reaches what is called with a Web pass only", func(l *labdSays) {
			l.tokens = slices.DeleteFunc(l.tokens, func(route string) bool { return route == "GET /api/devices" })
		}, "GET /api/devices is called with a Web pass only, and labd answered a Lab token with 200", ""},
		{"the lab never tries a Lab token on what is called with a Web pass only", func(l *labdSays) {
			l.web = append(l.web, wait)
		}, "GET /api/jobs/{id}/wait is called with a Web pass only, and the contract's lab never called it with a Lab token", ""},
		{"the lab never has a Web pass answered on what is called with one only", func(l *labdSays) {
			l.tokens = slices.DeleteFunc(l.tokens, func(route string) bool { return route == "GET /api/devices/{name}/leases" })
		}, "GET /api/devices/{name}/leases is called with a Web pass only, and the contract's lab never had it answer one", ""},
		{"an answer lacks a header the contract tells", func(l *labdSays) {
			mark(l, "GET /api/devices/{name}/screens").tells = []string{"X-Screen-Name"}
		}, "GET /api/devices/{name}/screens answered without X-Screen-Name, which the contract tells", ""},
		{"an answer is of another kind than the contract tells", func(l *labdSays) {
			mark(l, "DELETE /api/devices/{name}/lease").gives = api.Lease{}
		}, `DELETE /api/devices/{name}/lease answers as "text/plain", and the contract tells application/json`, ""},
		{"a route lets in a kind of viewer its mark says it refuses", func(l *labdSays) {
			mark(l, "GET /api/devices/{name}/execs").refuses = "M team member"
		}, "GET /api/devices/{name}/execs is to refuse a kind of viewer its reach lets in (M team member), and the contract's lab never saw it refuse one", ""},
		{"a route refuses another kind of viewer than its mark says", func(l *labdSays) {
			mark(l, "GET /api/devices/{name}/audit").refuses = "External volunteer"
		}, "GET /api/devices/{name}/audit is to refuse a kind of viewer its reach lets in (External volunteer), and the contract's lab never saw it refuse one", ""},
	} {
		changed := saysOfCopy(l)
		c.change(&changed)
		w, err := changed.write()
		if err != nil {
			t.Fatal(err)
		}
		if d := w.unlike(changed.web, got); !slices.ContainsFunc(d, func(s string) bool { return strings.HasPrefix(s, c.told) && strings.HasSuffix(s, c.why) }) {
			t.Errorf("when %s, the test says %q, not %q then %q", c.when, d, c.told, c.why)
		}
	}

	// What the lab's web calls with a Web pass, labd answers to one: a
	// route a Lab token reaches today that the web alone were to call is
	// still answered, by the pass of a Maintainer.
	webOnly := saysOfCopy(l)
	webOnly.tokens = slices.DeleteFunc(webOnly.tokens, func(route string) bool { return route == "GET /api/devices/{name}/audit" })
	if w, err := webOnly.write(); err != nil {
		t.Fatal(err)
	} else if d := w.unlike(webOnly.web, got); len(d) != 0 {
		t.Errorf("the audit called with a Web pass only: %q", d)
	}

	// An export, whose shape is told from its answers, is held to it too:
	// an answer that parts from what every answer had is told.
	for _, c := range []struct {
		when, route string
		change      func(v map[string]any) any
		why         string
	}{
		{"an export is null", "GET /api/v1/reports.json", func(map[string]any) any { return nil }, "ReportsExport: <nil> is not object"},
		{"an export is without its reports", "GET /api/v1/reports.json", func(v map[string]any) any {
			delete(v, "reports")
			return v
		}, "ReportsExport: member reports is missing"},
		{"the rows of the matrix are of another kind", "GET /api/v1/matrix.json", func(v map[string]any) any {
			v["rows"] = "none"
			return v
		}, "MatrixExport: member rows: none is not array"},
		{"the cells of the matrix have a state of another kind", "GET /api/v1/matrix.json", func(v map[string]any) any {
			for _, row := range v["rows"].([]any) {
				for _, cell := range row.(map[string]any)["cells"].(map[string]any) {
					cell.(map[string]any)["state"] = 1
				}
			}
			return v
		}, ": member state: 1 is not string or null"},
		{"a chip of Aurora is without its cells", "GET /api/v1/aurora.json", func(v map[string]any) any {
			for _, chip := range v["chips"].([]any) {
				delete(chip.(map[string]any), "cells")
			}
			return v
		}, "AuroraExport: member chips: item 0: member cells is missing"},
	} {
		parted := maps.Clone(got)
		parted[c.route] = answering(t, got[c.route], c.change)
		told := c.route + " answers "
		if d := w.unlike(l.web, parted); !slices.ContainsFunc(d, func(s string) bool {
			return strings.HasPrefix(s, told) && strings.Contains(s, notTheShape) && strings.HasSuffix(s, c.why)
		}) {
			t.Errorf("when %s, the test says %q, not %q then %q", c.when, d, told, c.why)
		}
	}
}

// The answers that were given a name for the contract are written as they
// were before they had one.
func TestTheContractsNamedAnswersAreWrittenAsBefore(t *testing.T) {
	view := DeviceView{Tier: 2, Alive: true}
	view.Name = "m1"
	events := []api.KernelEvent{{Kind: "oops", Source: "kmsg", Line: "Oops: 0"}}
	warnings := []string{"Release 9.9 has no verdict yet"}
	for _, c := range []struct{ now, before any }{
		{promotionAsked{Confirm: "Promote m1?"}, map[string]any{"confirm": "Promote m1?", "warnings": []string(nil)}},
		{promotionAsked{"Promote m1?", warnings}, map[string]any{"confirm": "Promote m1?", "warnings": warnings}},
		{promotionDone{Job: "j1", KnownGood: "7.2", Log: "a line", Promoted: "m1"},
			map[string]any{"promoted": "m1", "job": "j1", "known_good": "7.2", "log": "a line", "warnings": []string(nil)}},
		{promotionDone{"j1", "7.2", "a line", "m1", warnings},
			map[string]any{"promoted": "m1", "job": "j1", "known_good": "7.2", "log": "a line", "warnings": warnings}},
		{compareHandsDone{Hands: "done", Job: "j1"}, map[string]string{"job": "j1", "hands": "done"}},
		{publishedReport{"https://lab.example/reports/1"}, map[string]string{"report_url": "https://lab.example/reports/1"}},
		{deviceWithEvents{view, events}, struct {
			DeviceView
			Events []api.KernelEvent `json:"recent_events"`
		}{view, events}},
		{deviceWithEvents{}, struct {
			DeviceView
			Events []api.KernelEvent `json:"recent_events"`
		}{}},
	} {
		now, err := json.Marshal(c.now)
		if err != nil {
			t.Fatal(err)
		}
		before, err := json.Marshal(c.before)
		if err != nil {
			t.Fatal(err)
		}
		if string(now) != string(before) {
			t.Errorf("%T is written as %s; it was %s", c.now, now, before)
		}
	}
}
