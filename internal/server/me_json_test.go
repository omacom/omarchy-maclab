package server

import (
	"bufio"
	"crypto/ed25519"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/roles"
)

// meLab is a lab with a person of each kind, signed in in a browser, and
// the web's key for Web passes: a Lab-owned Mac and one its Volunteer lends.
type meLab struct {
	*signInLab
	key ed25519.PrivateKey
	// as are the people by their kind, with their browser; signed out has
	// none.
	as map[roles.Kind]*browser
	id map[roles.Kind]int64
}

func newMeLab(t *testing.T) *meLab {
	t.Helper()
	key := newKey(t)
	keyFile := filepath.Join(t.TempDir(), "web-pass.pub")
	writeKeys(t, keyFile, key)
	l := &meLab{signInLab: pagesLab(t, func(c *Config) { c.WebPassKeys = keyFile }), key: key}
	l.gh.AddUser(lrGrace, "grace")
	l.gh.AddUser(lrLinus, "linus")
	l.lrMac("lab-mac", "", nil)
	l.lrMac("lent-mac", "", lrVolunteers(api.AccessFull, l.s.now().Add(24*time.Hour)))
	l.lrLend("lent-mac", lrLinus)
	l.as = map[roles.Kind]*browser{
		roles.NoRole: l.signedIn(nobodyID), roles.External: l.signedIn(lrLinus), roles.MTeam: l.lrMember(lrGrace),
		roles.Maintainer: l.lrMaintainer(), roles.Admin: l.signedIn(ownerID),
	}
	l.id = map[roles.Kind]int64{roles.NoRole: nobodyID, roles.External: lrLinus, roles.MTeam: lrGrace, roles.Maintainer: maintainerID, roles.Admin: ownerID}
	return l
}

// meWith asks /api/me with a Lab token.
func (l *signInLab) meWith(token string) *httptest.ResponseRecorder {
	l.t.Helper()
	return l.withToken(token, "GET", "/api/me", "")
}

// withToken asks labd through the tunnel with a Lab token, none for "".
func (l *signInLab) withToken(token, method, target, body string) *httptest.ResponseRecorder {
	l.t.Helper()
	r := httptest.NewRequest(method, "http://"+labHost+target, strings.NewReader(body))
	r = r.WithContext(onTunnel(r.Context()))
	r.RemoteAddr = "@"
	r.Header.Set("X-Forwarded-Proto", "https")
	r.Header.Set("CF-Connecting-IP", "203.0.113.9")
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	l.h.ServeHTTP(w, r)
	return w
}

func meOf(t *testing.T, w *httptest.ResponseRecorder) meAnswer {
	t.Helper()
	if w.Code != http.StatusOK {
		t.Fatalf("/api/me: %d %s", w.Code, w.Body)
	}
	var me meAnswer
	if err := json.Unmarshal(w.Body.Bytes(), &me); err != nil {
		t.Fatalf("/api/me: %v: %s", err, w.Body)
	}
	return me
}

// sectionsSaid are an answer's sections, each with its pages, in one line.
func sectionsSaid(me meAnswer) string {
	var out []string
	for _, s := range me.Sections {
		out = append(out, s.Name+" "+strings.Join(s.Pages, " "))
	}
	return strings.Join(out, "; ")
}

// Each of the six kinds of viewer is told its role, and the sections of
// the lab and their pages that labd's page table lets that kind open.
func TestMeNamesEachKindAndTheSectionsItMayOpen(t *testing.T) {
	l := newMeLab(t)
	const (
		public    = "Results /matrix /models /features /gaps /aurora /reports /data; Performance /performance"
		status    = "Status /status /terms"
		lends     = "Home /; Fleet /my-macs; " + public + "; Builds & Releases /candidates; People & Access /me /lend; " + status
		maintains = "Home /; Fleet /macs /boot; Jobs /jobs; Results /matrix /models /features /gaps /aurora /reports /data /compares; Performance /performance; Builds & Releases /builds /builds/sets /candidates /releases; People & Access /people /me /lend; " + status
	)
	for _, c := range []struct {
		kind     roles.Kind
		role     string
		sections string
	}{
		{roles.SignedOut, "Signed out", "Home /; " + public + "; Builds & Releases /candidates; People & Access /lend; " + status},
		// My Macs opens for who lends a Mac, or lent one: not for a person new to the lab.
		{roles.NoRole, "Signed in, no role", "Home /; " + public + "; Builds & Releases /candidates; People & Access /me /lend; " + status},
		{roles.External, "External volunteer", lends},
		{roles.MTeam, "M team member", "Home /; Fleet /macs /boot; Jobs /jobs; " + public + "; Builds & Releases /candidates /releases; People & Access /me /lend; " + status},
		{roles.Maintainer, "Maintainer", maintains},
		{roles.Admin, "Admin", maintains},
	} {
		var me meAnswer
		if b := l.as[c.kind]; b != nil {
			me = meOf(t, b.do("GET", "/api/me", ""))
		} else {
			me = meOf(t, l.meWith(""))
		}
		if me.Role != c.role || me.SignedIn != (c.kind != roles.SignedOut) {
			t.Errorf("%s is told they are %q, signed in %v", c.kind, me.Role, me.SignedIn)
		}
		if got := sectionsSaid(me); got != c.sections {
			t.Errorf("%s may open\n got %s\nwant %s", c.kind, got, c.sections)
		}
		// Each page named is one the page table lets this kind open.
		for _, s := range me.Sections {
			for _, page := range s.Pages {
				pattern := "GET " + page
				if page == "/" {
					pattern = "GET /{$}"
				}
				if !pageOf(pattern).who.Allows(c.kind) {
					t.Errorf("%s is told they may open %s, which the page table keeps from them", c.kind, page)
				}
			}
		}
		if c.kind == roles.SignedOut && (me.Person != nil || len(me.Macs) != 0 || len(me.Leases) != 0) {
			t.Errorf("signed out, /api/me tells of a person, Macs or Leases: %+v", me)
		}
	}
}

// Admin and Maintainer are two roles in the answer, and what each may do on
// a free Mac is not the same: only Admin acts on one without a Lease.
func TestMeTellsAdminFromMaintainer(t *testing.T) {
	l := newMeLab(t)
	admin, maintainer := meOf(t, l.as[roles.Admin].do("GET", "/api/me", "")), meOf(t, l.as[roles.Maintainer].do("GET", "/api/me", ""))
	if admin.Role != "Admin" || maintainer.Role != "Maintainer" {
		t.Fatalf("Admin is told %q and a Maintainer %q", admin.Role, maintainer.Role)
	}
	acts := func(me meAnswer, mac string) []string {
		for _, m := range me.Macs {
			if m.Name == mac {
				return m.May
			}
		}
		t.Fatalf("@%s is not told of %s: %+v", me.Person.Handle, mac, me.Macs)
		return nil
	}
	for _, word := range []string{"job", "exec", "watch", "promote", "agent_update"} {
		if !slices.Contains(acts(admin, "lab-mac"), word) {
			t.Errorf("Admin is not told they may %s: %v", word, acts(admin, "lab-mac"))
		}
		if slices.Contains(acts(maintainer, "lab-mac"), word) || slices.Contains(acts(maintainer, "lent-mac"), word) {
			t.Errorf("a Maintainer without a Lease is told they may %s: %v, %v", word, acts(maintainer, "lab-mac"), acts(maintainer, "lent-mac"))
		}
	}
}

// A Lab token, a browser session and a Web pass of one person get one
// answer, for every kind of person.
func TestMeIsOneAnswerForATokenASessionAndAWebPass(t *testing.T) {
	l := newMeLab(t)
	l.as[roles.Maintainer].mustLease("lab-mac", "ravi", time.Hour)
	for _, kind := range roles.Kinds[1:] {
		b := l.as[kind]
		session := b.do("GET", "/api/me", "")
		token := l.meWith(b.makeToken("laptop", "90"))
		pass := l.withPass(l.key, l.id[kind], "GET", "/api/me", "")
		for how, w := range map[string]*httptest.ResponseRecorder{"a Lab token": token, "a Web pass": pass} {
			if w.Code != http.StatusOK || w.Body.String() != session.Body.String() {
				t.Errorf("%s with %s is told\n%d %s\nand with a browser session\n%d %s", kind, how, w.Code, w.Body, session.Code, session.Body)
			}
		}
	}
}

// The answer is never kept by a cache, and tells nobody of anyone else: not
// who holds a Lease on a Mac they see, nor another person's Leases.
func TestMeIsNeverCachedAndTellsOfNoOneElse(t *testing.T) {
	l := newMeLab(t)
	l.as[roles.Maintainer].mustLease("lab-mac", "ravi-the-holder", time.Hour)
	for _, kind := range roles.Kinds {
		var w *httptest.ResponseRecorder
		if b := l.as[kind]; b != nil {
			w = b.do("GET", "/api/me", "")
		} else {
			w = l.meWith("")
		}
		if got := w.Header().Get("Cache-Control"); !strings.Contains(got, "no-store") {
			t.Errorf("%s: /api/me is sent with Cache-Control %q", kind, got)
		}
		me := meOf(t, w)
		if kind == roles.Maintainer {
			if len(me.Leases) != 1 || me.Leases[0].Mac != "lab-mac" || me.Leases[0].Holder != "ravi-the-holder" {
				t.Errorf("the Maintainer is not told of their own Lease: %+v", me.Leases)
			}
			continue
		}
		if len(me.Leases) != 0 || strings.Contains(w.Body.String(), "ravi") {
			t.Errorf("%s is told of another person: %s", kind, w.Body)
		}
	}
	// A Volunteer is told of their own Mac and of no other.
	if me := meOf(t, l.as[roles.External].do("GET", "/api/me", "")); len(me.Macs) != 1 || me.Macs[0].Name != "lent-mac" {
		t.Errorf("the Volunteer is told of %+v", me.Macs)
	}
}

// meAgrees pairs each word /api/me says with the act of the table of who may
// act on a Mac whose route does it: the route lets the person through where
// /api/me says they may, and refuses them where it does not.
var meAgrees = []struct{ word, act string }{
	{"lease", "a Lease"},
	{"renew", "a longer Lease on the Macs page"},
	{"release", "the end of a Lease on the Macs page"},
	{"end_lease", "the end of a Lease, forced"},
	{"job", "a job"},
	{"exec", "lab exec"},
	{"reset", "a Hard reset"},
	{"watch", "the journal"},
	{"screenshot", "a screenshot"},
	{"screens", "the Mac's kept screens"},
	{"promote", "Promotion on the Releases page, from a passed run"},
	{"sign_in", "lab sign-in"},
	{"agent_update", "an agent update"},
	{"counted", "whether the Mac's results count, on the Mac's page"},
	{"handle", "the Mac's handle"},
	{"window_override", "the Mac's Availability window on the Mac's page, as JSON"},
	{"own_mac", "a Pause"},
}

// refusedForTheMac is whether a route's answer refuses for what the Mac
// does now, after may let the person through: /api/me says what may
// allows, and the route still finds the Mac offline, without the job asked
// of it, or with no Pause to resume.
func refusedForTheMac(answer string) bool {
	for _, state := range []struct{ status, says string }{
		{"409", " is offline"},
		{"409", " is not responding"},
		{"400", "is not an installed job"},
		{"409", "No Pause taken on the site holds this Mac"},
	} {
		if strings.HasPrefix(answer, state.status+" ") && strings.Contains(answer, state.says) {
			return true
		}
	}
	return false
}

// refusedForWho is whether a route's answer refuses the person, as may or
// the route's reach does (401, 403, 404, 409), or as Macs does a Hard reset
// the lab would not take now. Any other answer, a 500 say, is no answer the
// test expects.
func refusedForWho(answer string) bool {
	for _, code := range []string{"401", "403", "404", "409"} {
		if strings.HasPrefix(answer, code) {
			return true
		}
	}
	return strings.HasPrefix(answer, "503 no Hard reset was sent")
}

// whoMayActTable is testdata/who-may-act.txt by act, Mac, who asks and the
// Mac's state, "any" said for each of the three.
func whoMayActTable(t *testing.T) map[string]string {
	t.Helper()
	f, err := os.Open(filepath.Join("testdata", "who-may-act.txt"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	table := map[string]string{}
	lines := bufio.NewScanner(f)
	for lines.Scan() {
		if strings.HasPrefix(lines.Text(), "#") {
			continue
		}
		cells := strings.SplitN(lines.Text(), " | ", 5)
		if len(cells) != 5 {
			t.Fatalf("who-may-act.txt: %q is no line of the table", lines.Text())
		}
		states := []string{cells[3]}
		if cells[3] == "any" {
			states = []string{"free", "own Lease", "another's Lease"}
		}
		for _, state := range states {
			table[strings.Join(append(cells[:3:3], state), " | ")] = cells[4]
		}
	}
	return table
}

// /api/me says a person may do on a Mac exactly what the routes of the table
// of who may act let them do, for every kind of person, on a Lab-owned Mac
// and a Volunteer's, free, under their own Lease and under another's.
func TestMeSaysWhatTheRoutesOfWhoMayActAllow(t *testing.T) {
	table := whoMayActTable(t)
	l := newWMLab(t, &wmHeard{})
	states := map[string]string{"free": "free", "own": "own Lease", "other": "another's Lease"}
	compared := map[bool]int{}
	for _, pair := range meAgrees {
		i := slices.IndexFunc(wmActs, func(a wmAct) bool { return a.name == pair.act })
		if i < 0 {
			t.Fatalf("the table of who may act has no act %q", pair.act)
		}
		asks := wmAct{name: pair.act, mac: wmActs[i].mac, ask: func(c *wmCell) string {
			me := meOf(t, l.meWith(c.who.token))
			for _, m := range me.Macs {
				if m.Name == c.mac {
					return fmt.Sprint(slices.Contains(m.May, pair.word))
				}
			}
			return "not told of the Mac"
		}}
		for _, volunteers := range []bool{false, true} {
			kind, callers := "a Lab-owned Mac", []wmWho{l.admin, l.maintainer, l.member, l.another}
			if volunteers {
				kind, callers = "a Volunteer's Mac", append(callers, l.volunteer)
			}
			for _, who := range callers {
				for state, said := range states {
					got := l.cell(asks, volunteers, who, state)
					want, asked := table[strings.Join([]string{pair.act, kind, who.kind, said}, " | ")]
					if got == "-" || !asked || want == "-" {
						continue
					}
					lets := strings.HasPrefix(want, "2") || strings.HasPrefix(want, "3") || refusedForTheMac(want)
					if !lets && !refusedForWho(want) {
						t.Errorf("%s, %s, %s, %s: the route answers %s, which says neither that it let the person through nor that it refused them", pair.act, kind, who.kind, said, want)
						continue
					}
					if got == "not told of the Mac" && !lets {
						continue
					}
					compared[lets]++
					if got != fmt.Sprint(lets) {
						t.Errorf("%s, %s, %s, %s: /api/me says %s may %s: %s; the route answers %s", pair.act, kind, who.kind, said, who.handle, pair.word, got, want)
					}
				}
			}
		}
	}
	if compared[true] < 50 || compared[false] < 50 {
		t.Errorf("only %d cells where the route lets the person through and %d where it refuses were compared", compared[true], compared[false])
	}
}

// formsAndRoutes pair each act of the table of who may act done on a
// JSON route with the same act done by today's form.
var formsAndRoutes = []struct{ route, form string }{
	{"the Mac's handle, refreshed", "the Mac's handle"},
	{"whether the Mac's results count", "whether the Mac's results count, on the Mac's page"},
	{"the Mac's Availability window on the Mac's page, as JSON", "the Mac's Availability window on the Mac's page"},
	{"the report of another person's job, published", "the report of another person's job, published on its page"},
	{"Promotion", "Promotion on the Releases page, from a passed run"},
}

// answerKind is whether an answer of the table of who may act lets the
// person through, refuses them, or finds nothing.
func answerKind(answer string) string {
	lower := strings.ToLower(answer)
	switch {
	case strings.HasPrefix(answer, "2"), strings.HasPrefix(answer, "3"):
		return "let through"
	case strings.HasPrefix(answer, "404"):
		return "not found"
	case strings.HasPrefix(answer, "401"), strings.HasPrefix(answer, "403"), strings.HasPrefix(answer, "409") && strings.Contains(answer, " is leased by "):
		return "refused"
	// Past who may: what the Mac is, or what the job or Release lacks.
	case refusedForTheMac(answer), strings.HasPrefix(answer, "409 ") && (strings.Contains(answer, "is a Lab-owned Mac: its values make the headline") || strings.Contains(lower, "not published: this job has no omarchy-m-test report")):
		return "let through"
	}
	return "unexpected"
}

// Each act of a Mac's on a JSON route answers each kind of caller as its
// form does: let through where the form lets them, refused or not found
// where it does not. A page answers 404 where the role may not open it at
// all; the JSON route says why, 403, as it has always told `lab`.
func TestEachActOfAMacAnswersAsItsFormDoes(t *testing.T) {
	table := whoMayActTable(t)
	compared := 0
	for _, pair := range formsAndRoutes {
		for key, form := range table {
			act, rest, _ := strings.Cut(key, " | ")
			if act != pair.form || form == "-" {
				continue
			}
			route, ok := table[pair.route+" | "+rest]
			if !ok {
				t.Errorf("%s | %s has no row for its JSON route %q", act, rest, pair.route)
				continue
			}
			got, want := answerKind(route), answerKind(form)
			if got == "unexpected" || want == "unexpected" {
				t.Errorf("%s | %s: an answer the test does not expect: the JSON route %s, the form %s", pair.route, rest, route, form)
				continue
			}
			if got != want && !(want == "not found" && got == "refused" && strings.HasPrefix(route, "403")) {
				t.Errorf("%s | %s: the JSON route %s (%s), the form %s (%s)", pair.route, rest, got, route, want, form)
			}
			compared++
		}
	}
	if compared < 50 {
		t.Errorf("only %d cells compared", compared)
	}
}

// The bytes of /api/me's answer, pinned: the web reads them by these names.
func TestTheAnswerOfMeIsWrittenSo(t *testing.T) {
	expires := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		answer any
		want   string
	}{
		{meAnswer{Role: "Signed out", Sections: []meSection{{Name: "Home", Pages: []string{"/"}}}, Leases: []meLease{}, Macs: []meMac{}},
			`{"signed_in":false,"person":null,"role":"Signed out","marks":{"m_team":false,"leave_to_lend":false,"volunteer":false},"sections":[{"name":"Home","pages":["/"]}],"leases":[],"macs":[]}`},
		{meAnswer{SignedIn: true, Person: &mePerson{AccountID: 8101, Handle: "grace"}, Role: "M team member", Marks: meMarks{MTeam: true},
			Leases: []meLease{{Mac: "m1", Holder: "grace", Expires: expires, Job: "j1"}}, Macs: []meMac{{Name: "m1", May: []string{"release", "job"}}}},
			`{"signed_in":true,"person":{"account_id":8101,"handle":"grace"},"role":"M team member","marks":{"m_team":true,"leave_to_lend":false,"volunteer":false},"sections":null,"leases":[{"mac":"m1","holder":"grace","expires":"2026-12-01T09:00:00Z","extended":false,"job":"j1"}],"macs":[{"name":"m1","may":["release","job"]}]}`},
	} {
		got, err := json.Marshal(c.answer)
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != c.want {
			t.Errorf("%T is written as\n%s\nnot\n%s", c.answer, got, c.want)
		}
	}
}

// I am at the Mac is offered while the Mac's macOS run waits for a person,
// to who may say so, as the Mac's page offers it; and only then.
func TestMeOffersIAmAtTheMacWhileARunWaits(t *testing.T) {
	l := newMeLab(t)
	atMac := func(kind roles.Kind) bool {
		for _, m := range meOf(t, l.as[kind].do("GET", "/api/me", "")).Macs {
			if m.Name == "lab-mac" {
				return slices.Contains(m.May, "at_mac")
			}
		}
		return false
	}
	if atMac(roles.Maintainer) {
		t.Fatal("I am at the Mac is offered with no macOS run waiting")
	}
	now := l.s.now()
	expires := now.Add(time.Hour)
	if _, err := l.s.macOS().queueRun(l.s.dev("lab-mac").snapshot().ID, &api.MacOSRun{ID: "run-1", Mac: "lab-mac", Tier: api.TierExtended, Set: testSet, PerfRun: 7, Attended: true,
		State: api.MacOSQueued, Queued: now, Told: &now, Expires: &expires}, now); err != nil {
		t.Fatal(err)
	}
	if !atMac(roles.Maintainer) {
		t.Error("a Maintainer is not offered I am at the Mac while its run waits")
	}
	page := l.as[roles.Maintainer].page("/macs/lab-mac")
	if !strings.Contains(page, "/macos/at-mac") {
		t.Error("the Mac's page does not offer it either: the test sets up no waiting run")
	}
	if atMac(roles.NoRole) {
		t.Error("a person with no role is offered I am at the Mac")
	}
}

// A Mac's handle is offered to who reaches its route, a Maintainer, and to
// nobody else.
func TestMeOffersTheHandleToMaintainers(t *testing.T) {
	l := newMeLab(t)
	for _, kind := range []roles.Kind{roles.External, roles.MTeam, roles.Maintainer, roles.Admin} {
		offered := false
		for _, m := range meOf(t, l.as[kind].do("GET", "/api/me", "")).Macs {
			offered = offered || slices.Contains(m.May, "handle")
		}
		if want := kind == roles.Maintainer || kind == roles.Admin; offered != want {
			t.Errorf("%s is offered the handle: %v", kind, offered)
		}
	}
}
