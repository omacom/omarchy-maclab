package server

// People as JSON, for the lab's web: what the People page shows a
// Maintainer, the table and its requests, and a person's opened row.

import (
	"net/http"
	"strconv"
)

// peopleShown is People: the requests waiting, everyone the lab knows and
// the record of who did what, newest first.
type peopleShown struct {
	Requests []peopleRequest   `json:"requests"`
	Forgets  []forgetRequest   `json:"forgets"`
	People   []personShown     `json:"people"`
	Record   []recordShownLine `json:"record"`
}

// personShown is one row of People.
type personShown struct {
	AccountID int64 `json:"account_id"`
	// Handle is "" for a person forgotten and kept as Blocked.
	Handle string `json:"handle"`
	// Kind is the badge of the row: the person's role, or Blocked.
	Kind string `json:"kind"`
	You  bool   `json:"you"`
	// Twin is a handle the lab keeps for more than one account.
	Twin        bool             `json:"twin"`
	Macs        []string         `json:"macs"`
	Enrollments []lentEnrollment `json:"enrollments"`
	Leases      []string         `json:"leases"`
	// SignedIn is how many Macs are signed in as the person for Verified
	// runs, Counted whether those count.
	SignedIn int  `json:"signed_in"`
	Counted  bool `json:"counted"`
	// LeaveNoMac is leave to lend with no Mac lent yet.
	LeaveNoMac bool   `json:"leave_no_mac"`
	LastSeen   string `json:"last_seen"`
}

// personOpened is a person's row opened: what the lab keeps of them, and
// the sentence of each button that asks twice, "" where the viewer may not
// use it.
type personOpened struct {
	MayMakeMaintainer   bool `json:"may_make_maintainer"`
	MayRemoveMaintainer bool `json:"may_remove_maintainer"`
	MayMarkTeam         bool `json:"may_mark_team"`
	MayRaiseCap         bool `json:"may_raise_cap"`
	MayUnblock          bool `json:"may_unblock"`
	personShown
	// Lend is leave to lend.
	Lend          bool   `json:"lend"`
	BlockedAt     string `json:"blocked_at"`
	BlockedBy     string `json:"blocked_by"`
	BlockedReason string `json:"blocked_reason"`
	MayBlock      bool   `json:"may_block"`
	BlockSentence string `json:"block_sentence"`
	// LeavesTeam is the sentence of Remove from M team.
	LeavesTeam   string            `json:"leaves_team"`
	Tokens       []personToken     `json:"tokens"`
	MacsSignedIn []personMacSignIn `json:"macs_signed_in"`
	EndAll       string            `json:"end_all"`
	Forget       string            `json:"forget"`
	ForgetWhy    string            `json:"forget_why"`
	Record       []recordShownLine `json:"record"`
	// LeaseRecord is the person's part of the Lease record.
	LeaseRecord []recordShownLine `json:"lease_record"`
	// Lends counts toward Cap, 0 for a Maintainer, who has none;
	// JoinCommand is the Mac their unused Join command names.
	Lends       int    `json:"lends"`
	Cap         int    `json:"cap"`
	JoinCommand string `json:"join_command"`
}

// personToken is one of a person's Lab tokens as People shows it.
type personToken struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Expired  bool   `json:"expired"`
	Expires  string `json:"expires"`
	LastUsed string `json:"last_used"`
	// Address is where it was last used from.
	Address string `json:"address"`
}

// personMacSignIn is a Mac signed in as the person.
type personMacSignIn struct {
	ID int64 `json:"id"`
	// Model is "" for a Mac that sent no report yet.
	Model   string `json:"model"`
	Since   string `json:"since"`
	Reports string `json:"reports"`
}

func shownRow(row personRow) personShown {
	p := personShown{AccountID: row.AccountID, Handle: row.Handle, Kind: row.Badge, You: row.You, Twin: row.Twin,
		Macs: row.Macs, Enrollments: row.Enrollments, Leases: row.Leases, SignedIn: row.SignedIn, Counted: row.Counted, LeaveNoMac: row.LeaveNoMac, LastSeen: row.Seen}
	if p.Macs == nil {
		p.Macs = []string{}
	}
	if p.Leases == nil {
		p.Leases = []string{}
	}
	return p
}

func (s *Server) hPeople(w http.ResponseWriter, r *http.Request) {
	if !s.personAsks(w, r) {
		return
	}
	page, err := s.peopleOf(PersonOf(r), "", "")
	if err != nil {
		s.log.Printf("People: %v", err)
		httpErr(w, 500, "The lab couldn't read its people.")
		return
	}
	out := peopleShown{Requests: page.Requests, Forgets: page.Forgets, People: []personShown{}, Record: page.Record}
	if out.Requests == nil {
		out.Requests = []peopleRequest{}
	}
	if out.Forgets == nil {
		out.Forgets = []forgetRequest{}
	}
	for _, row := range page.Rows {
		out.People = append(out.People, shownRow(row))
	}
	writeJSON(w, out)
}

func (s *Server) hPerson(w http.ResponseWriter, r *http.Request) {
	if !s.personAsks(w, r) {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		httpErr(w, http.StatusNotFound, "%v", errUnknownPerson)
		return
	}
	page, err := s.peopleOf(PersonOf(r), "", strconv.FormatInt(id, 10))
	if err != nil {
		s.log.Printf("People: %v", err)
		httpErr(w, 500, "The lab couldn't read its people.")
		return
	}
	for _, row := range page.Rows {
		if o := row.Open; o != nil {
			p := personOpened{personShown: shownRow(row), Lend: row.Lend, BlockedAt: o.BlockedAt, BlockedBy: o.BlockedBy, BlockedReason: row.BlockedReason,
				MayMakeMaintainer:   o.ViewerAdmin && row.MTeam && !row.Blocked && !row.isMaintainer(),
				MayRemoveMaintainer: !row.Blocked && mayRemoveMaintainer(PersonOf(r), row.knownPerson) == nil,
				MayMarkTeam:         !row.Blocked && !row.OnMTeam(), MayRaiseCap: !row.Blocked && o.Cap > 0, MayUnblock: row.Blocked,
				MayBlock: o.MayBlock, BlockSentence: o.BlockSentence, LeavesTeam: o.LeavesTeam, Tokens: []personToken{}, MacsSignedIn: []personMacSignIn{},
				EndAll: o.EndAll, Forget: o.Forget, ForgetWhy: o.ForgetWhy, Record: orNone(o.Record), LeaseRecord: orNone(o.Leases),
				Lends: o.Lends, Cap: o.Cap, JoinCommand: o.JoinCommand}
			// As the page: Remove from M team only on an M team member's
			// row, no token of a Blocked person, and of an expired token
			// only when it expired.
			if row.Blocked || row.Admin || row.Maintainer || !row.MTeam {
				p.LeavesTeam = ""
			}
			for _, t := range o.Tokens {
				if row.Blocked {
					break
				}
				if t.Expired {
					t.LastUsed, t.Address = "", ""
				}
				p.Tokens = append(p.Tokens, personToken{ID: t.ID, Name: t.Name, Expired: t.Expired, Expires: t.Expires, LastUsed: t.LastUsed, Address: t.Address})
			}
			for _, m := range o.MacsSignedIn {
				p.MacsSignedIn = append(p.MacsSignedIn, personMacSignIn{ID: m.ID, Model: m.Model, Since: m.Since, Reports: m.Reports})
			}
			writeJSON(w, p)
			return
		}
	}
	httpErr(w, http.StatusNotFound, "%v", errUnknownPerson)
}

func orNone(lines []recordShownLine) []recordShownLine {
	if lines == nil {
		return []recordShownLine{}
	}
	return lines
}

// personAsks is whether r is a signed-in person's, by a browser session or
// a Web pass; it has answered w when not. What only a browser reached is
// no Lab token's.
func (s *Server) personAsks(w http.ResponseWriter, r *http.Request) bool {
	if signedInOf(r) == nil {
		httpErr(w, http.StatusForbidden, "%s", personsOnly)
		return false
	}
	return true
}

const personsOnly = "This is a signed-in person's to do on the lab's site, not with a Lab token."
