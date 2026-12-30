package server

// GET /api/me: who the caller is to the lab. The person, their role with
// Admin and Maintainer told apart, their marks, their own Leases, the
// sections of the lab they may open and, for each Mac they see, what they
// may do on it now. The web builds its navigation and buttons from it, and
// `lab` and MCP may read it too: the same person gets the same answer with a
// Lab token, a browser session or a Web pass. The sections are the page
// table's own reach and the acts are may's own answers, so nothing here is
// a second copy of a rule. Signed out, it says so. It holds nothing of
// anyone else, and is never kept by a cache.

import (
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/roles"
)

// meAnswer is GET /api/me's answer.
type meAnswer struct {
	SignedIn bool `json:"signed_in"`
	// Person is nil signed out.
	Person *mePerson `json:"person"`
	// Role is the caller's kind, in the words of the interface: Signed
	// out, Signed in, no role, External volunteer, M team member,
	// Maintainer or Admin.
	Role     string      `json:"role"`
	Marks    meMarks     `json:"marks"`
	Sections []meSection `json:"sections"`
	Leases   []meLease   `json:"leases"`
	Macs     []meMac     `json:"macs"`
}

// mePerson is the person who asks: their GitHub account id and handle.
type mePerson struct {
	AccountID int64  `json:"account_id"`
	Handle    string `json:"handle"`
}

// meMarks are the marks the lab keeps of the person: the M team's, leave
// to lend (an Invite or an approved Request to lend), and lending a Mac
// that is enrolled now.
type meMarks struct {
	MTeam       bool `json:"m_team"`
	LeaveToLend bool `json:"leave_to_lend"`
	Volunteer   bool `json:"volunteer"`
}

// meSection is a section of the lab's navigation, with the pages of it the
// person may open.
type meSection struct {
	Name  string   `json:"name"`
	Pages []string `json:"pages"`
}

// meLease is a Lease the person holds.
type meLease struct {
	Mac      string    `json:"mac"`
	Holder   string    `json:"holder"`
	Expires  time.Time `json:"expires"`
	Extended bool      `json:"extended"`
	Job      string    `json:"job,omitempty"`
}

// meMac is a Mac the person sees, and what they may do on it now.
type meMac struct {
	Name string   `json:"name"`
	May  []string `json:"may"`
}

var navAccess = map[string]roles.Access{
	"GET /aurora":      roles.Anyone,
	"GET /boot":        roles.MTeamUp,
	"GET /builds":      roles.Maintainers,
	"GET /builds/sets": roles.Maintainers,
	"GET /candidates":  roles.Anyone,
	"GET /compares":    roles.Maintainers,
	"GET /data":        roles.Anyone,
	"GET /features":    roles.Anyone,
	"GET /gaps":        roles.Anyone,
	"GET /jobs":        roles.MTeamUp,
	"GET /lend":        roles.Anyone,
	"GET /macs":        roles.MTeamUp,
	"GET /matrix":      roles.Anyone,
	"GET /me":          roles.SignedIn,
	"GET /models":      roles.Anyone,
	"GET /my-macs":     roles.SignedIn,
	"GET /people":      roles.Maintainers,
	"GET /performance": roles.Anyone,
	"GET /releases":    roles.MTeamUp,
	"GET /reports":     roles.Anyone,
	"GET /status":      roles.Anyone,
	"GET /terms":       roles.Anyone,
	"GET /{$}":         roles.Anyone,
}

// navSections are the sections of the lab's navigation, each with the
// pages it opens. A section is the person's when one of its pages is.
var navSections = []struct {
	name  string
	pages []string
}{
	{"Home", []string{"GET /{$}"}},
	{"Fleet", []string{"GET /macs", "GET /my-macs", "GET /boot"}},
	{"Jobs", []string{"GET /jobs"}},
	{"Models", []string{"GET /models"}},
	{"Results", []string{"GET /matrix", "GET /features", "GET /gaps", "GET /aurora", "GET /reports", "GET /data", "GET /compares"}},
	{"Performance", []string{"GET /performance"}},
	{"Builds & Releases", []string{"GET /builds", "GET /builds/sets", "GET /candidates", "GET /releases"}},
	{"People & Access", []string{"GET /people", "GET /me", "GET /lend"}},
	{"Status", []string{"GET /status", "GET /terms"}},
}

// meActs are what /api/me asks of each Mac the person sees, by the word its
// answer says: each as the route that does it asks may, behind that
// route's reach. volunteers is an act the Mac's page offers only on a
// Volunteer's Mac.
var meActs = []struct {
	word, route string
	volunteers  bool
	asks        func(s *Server, who actor, v *dev, l *api.Lease) error
}{
	{"lease", "POST /api/devices/{name}/lease", false, mayDo(func(who actor, _ *api.Lease) act { return toLease(who.Handle, nil) })},
	{"renew", "POST /api/devices/{name}/lease", false, mayDo(func(_ actor, l *api.Lease) act { return toRenew(l) })},
	{"release", "DELETE /api/devices/{name}/lease", false, mayDo(func(actor, *api.Lease) act { return toRelease })},
	{"end_lease", "DELETE /api/devices/{name}/lease", false, mayDo(func(_ actor, l *api.Lease) act { return toEndLease(l, "", true, new(bool)) })},
	{"job", "POST /api/jobs", false, mayDo(func(actor, *api.Lease) act { return toTakeJob(&api.JobSpec{}) })},
	{"exec", "POST /api/devices/{name}/exec", false, mayDo(func(actor, *api.Lease) act { return toExec })},
	// A Hard reset as Macs offers it: what the lab would take now.
	{"reset", "POST /api/devices/{name}/reset", false, func(s *Server, who actor, v *dev, _ *api.Lease) error { return s.hardResetRefusal(v, who, nil) }},
	{"watch", "GET /api/devices/{name}/logs", false, mayDo(func(actor, *api.Lease) act { return toWatch })},
	{"screenshot", "POST /api/devices/{name}/screenshot", false, mayDo(func(actor, *api.Lease) act { return toCapture })},
	{"screens", "GET /api/devices/{name}/screens", false, mayDo(func(actor, *api.Lease) act { return toSeeScreens })},
	{"promote", "POST /api/installed/{release}/promote", false, mayDo(func(actor, *api.Lease) act { return toPromote })},
	{"sign_in", "POST /api/devices/{name}/sign-in", false, mayDo(func(actor, *api.Lease) act { return toSignIn })},
	{"agent_update", "POST /api/devices/{name}/agent-update", false, mayDo(func(actor, *api.Lease) act { return toUpdateAgent })},
	{"counted", "POST /api/devices/{name}/counted", true, mayDo(func(actor, *api.Lease) act { return toMarkCounted })},
	{"window_override", "POST /api/macs/{name}/window", true, mayDo(func(actor, *api.Lease) act { return toOverrideWindow })},
	{"own_mac", "POST /api/my-macs/{name}/pause", false, mayDo(func(actor, *api.Lease) act { return toControlOwnMac })},
	// I am at the Mac, while its macOS run waits for one who may say so.
	{"at_mac", "POST /api/devices/{name}/macos/at-mac", false, func(s *Server, who actor, v *dev, _ *api.Lease) error {
		if s.macOSWaitWords(v, who.Person) == "" {
			return errNoMacOSWait
		}
		return nil
	}},
	// A Mac's handle, assigned: its reach is the whole decision.
	{"handle", "PATCH /api/devices/{name}", false, func(*Server, actor, *dev, *api.Lease) error { return nil }},
}

// mayDo asks may the act a gives for who and the Mac's Lease now.
func mayDo(a func(who actor, l *api.Lease) act) func(*Server, actor, *dev, *api.Lease) error {
	return func(s *Server, who actor, v *dev, l *api.Lease) error { return s.may(who, v, a(who, l)) }
}

func (s *Server) meRoutes() []route {
	return []route{{"GET /api/me", anyone, s.hMe}}
}

func (s *Server) hMe(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if u := tokenUseOf(r); u != nil {
		switch {
		case u.Blocked:
			httpErr(w, http.StatusForbidden, "%s", blockedSentence)
			return
		case u.expired:
			s.noCredential(w, r)
			return
		}
	}
	p := credentialOf(r)
	if p == nil && r.Header.Get("Authorization") != "" {
		s.noCredential(w, r)
		return
	}
	writeJSON(w, s.whoIsAsking(p))
}

// whoIsAsking is what /api/me answers p, nil signed out.
func (s *Server) whoIsAsking(p *Person) meAnswer {
	kind := roles.SignedOut
	out := meAnswer{Leases: []meLease{}, Macs: []meMac{}}
	if p != nil {
		kind = p.Role()
		out.SignedIn, out.Person = true, &mePerson{AccountID: p.AccountID, Handle: p.Handle}
		out.Marks = meMarks{MTeam: p.MTeam, LeaveToLend: p.Lend, Volunteer: p.Volunteer}
	}
	out.Role = kind.String()
	for _, sec := range navSections {
		var pages []string
		for _, pattern := range sec.pages {
			if navAccess[pattern].Allows(kind) && (pattern != "GET /my-macs" || s.opensMyMacs(p)) {
				pages = append(pages, strings.TrimSuffix(strings.TrimPrefix(pattern, "GET "), "{$}"))
			}
		}
		if len(pages) > 0 {
			out.Sections = append(out.Sections, meSection{Name: sec.name, Pages: pages})
		}
	}
	if p == nil {
		return out
	}
	reaches := map[string]reach{}
	for _, rt := range s.apiRoutes() {
		reaches[rt.pattern] = rt.reach
	}
	devs, c, who := s.allDevs(), callerAs(*p), actorFor(*p)
	sort.Slice(devs, func(i, j int) bool { return devs[i].snapshot().Name < devs[j].snapshot().Name })
	for _, v := range devs {
		name := v.snapshot().Name
		if !s.sees(c, name) {
			continue
		}
		v.mu.Lock()
		l := v.liveLeaseLocked()
		if l != nil && leaseIsOf(l, *p) {
			out.Leases = append(out.Leases, meLease{Mac: name, Holder: l.Holder, Expires: l.Expires, Extended: l.Extended, Job: l.Job})
		}
		volunteers := v.d.IsVolunteer()
		v.mu.Unlock()
		mac := meMac{Name: name, May: []string{}}
		for _, a := range meActs {
			if (!a.volunteers || volunteers) && reaches[a.route].admits(p.access()) && a.asks(s, who, v, l) == nil {
				mac.May = append(mac.May, a.word)
			}
		}
		out.Macs = append(out.Macs, mac)
	}
	return out
}

// opensMyMacs is whether My Macs opens for p, as its page decides: for who
// lends a Mac now or lent one. It reads only, unlike building the page.
func (s *Server) opensMyMacs(p *Person) bool {
	if p == nil {
		return false
	}
	for _, name := range s.macsLentBy(p.AccountID) {
		if v := s.dev(name); v != nil && s.lends(v, *p) == nil {
			return true
		}
	}
	left, err := s.store.retiredMacsOf(p.AccountID, 1)
	return err == nil && len(left) > 0
}
