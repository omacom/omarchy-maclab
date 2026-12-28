package server

// "Lend a Mac", readable by anyone (signed out or signed in), and what People
// adds for Requests to lend and caps. The page opens with the Test machine
// rule, the table of what the lab may and may not do, and the terms. Below
// them: signed out, the one install command (`install/lab`, which runs `lab
// lend`) and a link to Sign in; signed in with leave to lend, the cap count
// and that same command; without leave, a Request to lend to send, waiting or
// declined.

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/omacom/omarchy-maclab/internal/terms"
)

// lendAsked is a Request to lend as its own person sees it.
type lendAsked struct {
	When   string `json:"when"`
	Model  string `json:"model"`
	Reason string `json:"reason"`
}

// lendPage is what "Lend a Mac" shows, and its JSON for the lab's web (GET
// /api/lend). A refusal is never in the JSON: an action answers in its own
// words.
type lendPage struct {
	Terms      termsShown `json:"terms"`
	Address    string     `json:"address"`     // the Lab address, as the page names it
	InstallURL string     `json:"install_url"` // <Lab address>/install/lab
	SignedIn   bool       `json:"signed_in"`
	// Leave is whether the signed-in person has leave to lend. Without it,
	// Waiting is their request no Maintainer has answered and Declined the one
	// a Maintainer declined; with neither the page asks for one.
	Leave    bool        `json:"leave"`
	Waiting  *lendAsked  `json:"waiting"`
	Declined *lendAsked  `json:"declined"`
	Models   []lendModel `json:"models"`
	// Model is the model the Request to lend form has chosen: the one asked
	// for, or the declined request's.
	Model string `json:"model"`
	// Lends counts toward Cap, which is 0 for a Maintainer; AtCap leaves no
	// room for another Mac.
	Lends int  `json:"lends"`
	Cap   int  `json:"cap"`
	AtCap bool `json:"at_cap"`
}

func (s *Server) pLend(w http.ResponseWriter, r *http.Request) {
	p := PersonOf(r)
	base := s.publicBase(r)
	page := &lendPage{
		Terms:      termsShown(terms.Shipped()),
		Address:    base,
		InstallURL: base + "/install/lab",
		SignedIn:   p != nil,
		Models:     []lendModel{},
	}
	if p != nil {
		s.expireJoinCommands()
		page.Leave = p.MayLend()
		page.Models = lendModels()
		page.Model = r.FormValue("model")
		if page.Leave {
			l, err := s.lendsOf(*p)
			if err != nil {
				s.pageFailed(w, err)
				return
			}
			page.Lends, page.Cap = len(l.Macs), l.Cap
			page.AtCap = l.Cap != 0 && len(l.Macs) >= l.Cap
		} else {
			switch q, err := s.store.lastRequest(p.AccountID); {
			case errors.Is(err, sql.ErrNoRows):
			case err != nil:
				s.pageFailed(w, err)
				return
			case q.State == requestWaiting:
				page.Waiting = &lendAsked{When: utcMinute(q.Asked), Model: q.ModelName()}
			case q.State == requestDeclined:
				page.Declined = &lendAsked{When: utcMinute(q.Answered), Model: q.ModelName(), Reason: q.Reason}
				if page.Model == "" {
					page.Model = q.Model
				}
			}
		}
	}
	writePageJSON(w, 0, page)
}

// lendDone answers an action on "Lend a Mac": back to the page, or the page
// itself saying why the lab refused.
func (s *Server) lendDone(w http.ResponseWriter, r *http.Request, err error) {
	var no *refusal
	switch {
	case err == nil:
		writeJSON(w, formDone{Done: true})
	case errors.As(err, &no):
		httpErr(w, no.code, "%s", no.msg)
	default:
		s.log.Printf("Lend a Mac, %s: %v", r.URL.Path, err)
		httpErr(w, http.StatusInternalServerError, "%s", "The lab couldn't do that.")
	}
}

func (s *Server) pRequestToLend(w http.ResponseWriter, r *http.Request) {
	s.lendDone(w, r, s.requestToLend(r, r.PostFormValue("model"), r.PostFormValue("note"), r.PostFormValue("contact")))
}

func (s *Server) pWithdrawRequest(w http.ResponseWriter, r *http.Request) {
	if !s.sure(w, r, "Withdraw: your Request to lend is taken back") {
		return
	}
	s.lendDone(w, r, s.withdrawRequest(r))
}
