package server

// A page's form as JSON, for the lab's web. The route is the form's own
// address under /api. The handler checks who may act, asks twice where
// needed and gives the reason for a refusal.
// The body is JSON with the form's fields; confirm is the second press of
// a button that asks twice. Without it the answer is the sentence to
// confirm and nothing changes; with it, done. A refusal is its sentence as
// text, with the form's status. These calls require a person's Web pass.

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strconv"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/roles"
)

// formAsked is a form's answer that asks twice: the sentence its button
// states, to send again with confirm.
type formAsked struct {
	Confirm string `json:"confirm"`
}

// formDone is a form's answer once it did what it was asked.
type formDone struct {
	Done bool `json:"done"`
}

// Bodies of the forms that take fields. Each member is the form's field of
// that name; confirm is sure=yes.
type (
	enrollmentBody struct {
		DeviceID string `json:"device_id,omitempty"`
		Confirm  bool   `json:"confirm,omitempty"`
	}
	enrollmentAsked struct {
		Confirm  string `json:"confirm"`
		DeviceID string `json:"device_id"`
	}
	confirmBody struct {
		Confirm bool `json:"confirm,omitempty"`
	}
	markBody struct {
		Handle string `json:"handle"`
		As     string `json:"as"` // m-team or invite
	}
	reasonBody struct {
		Reason  string `json:"reason,omitempty"`
		Confirm bool   `json:"confirm,omitempty"`
	}
	capBody struct {
		Macs int `json:"macs"`
	}
	whyBody struct {
		Why     string `json:"why,omitempty"`
		Confirm bool   `json:"confirm,omitempty"`
	}
	pauseBody struct {
		// Until is the Pause's end as the Mac's own clock reads, or RFC
		// 3339; none is until Resume.
		Until   string `json:"until,omitempty"`
		Confirm bool   `json:"confirm,omitempty"`
	}
	// macWindowBody is the Admin's Availability window form on a Mac's
	// page: the enrollment the page showed, and Resume, the editor (mode,
	// day, from, to), or one rule added (days, from, to; always) or removed.
	macWindowBody struct {
		DeviceID      string   `json:"device_id"`
		Resume        bool     `json:"resume,omitempty"`
		Mode          string   `json:"mode,omitempty"`
		Day           []string `json:"day,omitempty"`
		Days          string   `json:"days,omitempty"`
		From          string   `json:"from,omitempty"`
		To            string   `json:"to,omitempty"`
		Always        bool     `json:"always,omitempty"`
		Remove        string   `json:"remove,omitempty"`
		ReplaceAlways bool     `json:"replace_always,omitempty"`
		Replace       bool     `json:"replace,omitempty"`
	}
	// availabilityBody is the Availability editor of a card: always, closed,
	// or custom with its days and hours.
	availabilityBody struct {
		Mode string   `json:"mode"`
		Day  []string `json:"day,omitempty"`
		From string   `json:"from,omitempty"`
		To   string   `json:"to,omitempty"`
	}
	// tokenBody names a Lab token to make, and its period: 30, 90 or 365
	// days unused, or never; 90 for none.
	tokenBody struct {
		Name   string `json:"name"`
		Period string `json:"period,omitempty"`
	}
	// lendRequestBody is a Request to lend: the Mac's model as the list of
	// models names it, a note and how to reach the person.
	lendRequestBody struct {
		Model   string `json:"model"`
		Note    string `json:"note,omitempty"`
		Contact string `json:"contact,omitempty"`
	}
	// lendCodeBody is the code `lab lend` shows.
	lendCodeBody struct {
		Code string `json:"code"`
	}
	acceptTermsBody struct {
		AcceptTerms string `json:"accept_terms"`
	}
	// lendApproveBody approves lending the Mac a code opened, under a name:
	// accept_terms is the sha256 of the terms accepted. A Mac signed in as
	// another person is replaced only with replace_signin "yes" and the
	// account and time of that same sign-in, as the code's answer gave them.
	lendApproveBody struct {
		Code             string `json:"code"`
		Name             string `json:"name,omitempty"`
		AcceptTerms      string `json:"accept_terms"`
		ReplaceSignIn    string `json:"replace_signin,omitempty"`
		ReplaceAccountID int    `json:"replace_account_id,omitempty"`
		ReplaceSignedAt  int    `json:"replace_signed_at,omitempty"`
	}
)

func (s *Server) formAsJSON(who roles.Access, body any, handle func(*Server, http.ResponseWriter, *http.Request)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.personAsks(w, r) {
			return
		}
		if !who.Allows(viewerKind(r)) {
			httpErr(w, http.StatusForbidden, "%s", formRefusal(who))
			return
		}
		fields, err := jsonFormFields(http.MaxBytesReader(w, r.Body, formMax), body)
		if err != nil {
			httpErr(w, http.StatusBadRequest, "%v", err)
			return
		}
		r.PostForm, r.Form = fields, fields
		handle(s, w, r)
	}
}

// formRefusal is the sentence for a person the form's reach lets in and its
// page does not.
func formRefusal(who roles.Access) string {
	if who == roles.Admins {
		return "This is an Admin's to do."
	}
	return "This is not yours to do."
}

// jsonFormFields are the form's fields that a JSON body of type of gives. A body
// that is not of that type, or names a field it has not, is refused.
func jsonFormFields(body io.Reader, of any) (map[string][]string, error) {
	fields := map[string][]string{}
	raw, err := io.ReadAll(body)
	if err != nil {
		return nil, err
	}
	if of == nil {
		of = confirmBody{}
	}
	v := reflect.New(reflect.TypeOf(of))
	if len(raw) > 0 {
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.DisallowUnknownFields()
		if err := dec.Decode(v.Interface()); err != nil {
			return nil, errors.New("The body is not what this takes: " + err.Error())
		}
		if dec.Decode(&struct{}{}) != io.EOF {
			return nil, errors.New("The body is not what this takes: one JSON object, and nothing after it")
		}
	}
	e := v.Elem()
	for i := range e.NumField() {
		name, _, _ := strings.Cut(e.Type().Field(i).Tag.Get("json"), ",")
		switch f := e.Field(i); f.Kind() {
		case reflect.Bool:
			switch {
			case !f.Bool():
			case name == "confirm":
				fields["sure"] = []string{"yes"}
			default:
				fields[name] = []string{"yes"}
			}
		case reflect.String:
			if f.String() != "" {
				fields[name] = []string{f.String()}
			}
		case reflect.Int:
			fields[name] = []string{strconv.FormatInt(f.Int(), 10)}
		case reflect.Slice:
			for j := range f.Len() {
				fields[name] = append(fields[name], f.Index(j).String())
			}
		}
	}
	return fields, nil
}

// jsonRoutes are the JSON routes of what only a page gives today: People,
// a Volunteer's own Macs, the Maintainers' actions on reports, Macs by Chip,
// Status, a person's own account, lending a Mac and changed terms. A form's
// route is its page's address under /api.
func (s *Server) jsonRoutes() []route {
	form := func(path string, reach reach, body any, who roles.Access, handle func(*Server, http.ResponseWriter, *http.Request)) route {
		return route{"POST /api" + path, reach, s.formAsJSON(who, body, handle)}
	}
	return []route{
		form("/me/globe", team, globeProfile{}, roles.MTeamUp, (*Server).pGlobeProfile),
		form("/macs/{name}/boot", maintainers, fleetBootBody{}, roles.Maintainers, (*Server).pFleetBoot),
		form("/macs/{name}/globe", macNamed, globeBody{}, roles.SignedIn, (*Server).pGlobe),
		form("/macs/{name}/window", maintainers, macWindowBody{}, roles.Admins, (*Server).pMacWindow),
		{"GET /api/people", maintainers, s.hPeople},
		{"GET /api/people/{id}", maintainers, s.hPerson},
		form("/people/mark", maintainers, markBody{}, roles.Maintainers, (*Server).pMarkHandle),
		form("/people/{id}/m-team", maintainers, nil, roles.Maintainers, onPerson((*Server).markMTeam)),
		form("/people/{id}/m-team/remove", maintainers, nil, roles.Maintainers, (*Server).pUnmarkMTeam),
		form("/people/{id}/maintainer", maintainers, nil, roles.Admins, onPerson((*Server).makeMaintainer)),
		form("/people/{id}/maintainer/remove", maintainers, nil, roles.Admins, (*Server).pRemoveMaintainer),
		form("/people/{id}/request/approve", maintainers, nil, roles.Maintainers, onPerson(func(s *Server, r *http.Request, k knownPerson) error {
			return s.answerRequest(r, k, true, "")
		})),
		form("/people/{id}/request/decline", maintainers, reasonBody{}, roles.Maintainers, onPerson(func(s *Server, r *http.Request, k knownPerson) error {
			return s.answerRequest(r, k, false, r.PostFormValue("reason"))
		})),
		form("/people/{id}/cap", maintainers, capBody{}, roles.Maintainers, onPerson(func(s *Server, r *http.Request, k knownPerson) error {
			macs, err := strconv.Atoi(r.PostFormValue("macs"))
			if err != nil {
				return refuse(http.StatusUnprocessableEntity, "A cap is a number of Macs.")
			}
			return s.raiseCap(r, k, macs)
		})),
		form("/people/{id}/block", maintainers, reasonBody{}, roles.Maintainers, (*Server).pBlock),
		form("/people/{id}/unblock", maintainers, nil, roles.Maintainers, onPerson((*Server).unblock)),
		form("/people/{id}/forget", maintainers, nil, roles.Maintainers, (*Server).pForget),
		form("/people/{account}/end-all-access", maintainers, nil, roles.Maintainers, (*Server).pEndAccess),
		form("/people/{account}/tokens/{token}/revoke", maintainers, nil, roles.Maintainers, (*Server).pRevokeToken),
		form("/people/{id}/macs/{signin}/sign-out", maintainers, nil, roles.Maintainers, (*Server).pSignMacOut),
		form("/people/{id}/leases/{mac}/end", maintainers, whyBody{}, roles.Maintainers, (*Server).pEndLease),
		form("/people/{id}/enrollments/{mac}/end", maintainers, enrollmentBody{}, roles.Maintainers, (*Server).pEndEnrollment),

		{"GET /api/my-macs", personal, s.hMyMacs},
		form("/my-macs/{name}/pause", macNamed, pauseBody{}, roles.SignedIn, (*Server).pPauseMac),
		form("/my-macs/{name}/resume", macNamed, nil, roles.SignedIn, controlOf((*Server).resumeMac)),
		form("/my-macs/{name}/limit", macNamed, nil, roles.SignedIn, (*Server).pLimitMac),
		form("/my-macs/{name}/remove-limit", macNamed, nil, roles.SignedIn, controlOf((*Server).unlimitMac)),
		form("/my-macs/{name}/window", macNamed, availabilityBody{}, roles.SignedIn, (*Server).pWindowMac),
		form("/my-macs/{name}/leave", macNamed, enrollmentBody{}, roles.SignedIn, (*Server).pLeaveMac),
		form("/my-macs/{name}/macos", macNamed, nil, roles.SignedIn, (*Server).pSetUpMacOS),
		form("/my-macs/{name}/reports/{id}/delete", macNamed, nil, roles.SignedIn, (*Server).pDeleteMyReport),

		{"GET /api/macs", team, s.hMacs},
		{"GET /api/fleet-own", scoped, s.hMyMacs},
		form("/macs/{name}/hard-reset", team, formAsked{}, roles.MTeamUp, (*Server).pMacHardReset),
		{"GET /api/jobs/{id}/log", jobNamed, s.hJobLog},
		{"GET /api/job-list", team, s.hJobList},
		{"GET /api/jobs/{id}/view", jobNamed, s.hJobView},
		{"GET /api/status", anyone, s.hStatus},
		{"GET /api/reports", maintainers, s.hEveryReport},
		{"GET /api/reports/{id}", anyone, s.hReportJSON},
		form("/reports/{id}/hide", maintainers, nil, roles.Maintainers, (*Server).pHideReport),
		form("/reports/{id}/show", maintainers, nil, roles.Maintainers, (*Server).pShowReport),
		form("/reports/{id}/delete", maintainers, nil, roles.Maintainers, (*Server).pDeleteReport),

		form("/me/tokens", personal, tokenBody{}, roles.SignedIn, (*Server).pMakeToken),
		form("/me/tokens/{token}/renew", personal, nil, roles.SignedIn, (*Server).pRenewToken),
		form("/me/tokens/{token}/revoke", personal, nil, roles.SignedIn, (*Server).pRevokeOwnToken),
		form("/me/macs/{signin}/sign-out", personal, nil, roles.SignedIn, (*Server).pSignOwnMacOut),
		form("/me/sign-out-everywhere", personal, nil, roles.SignedIn, (*Server).pSignOutEverywhere),
		form("/me/end-all-access", personal, nil, roles.SignedIn, (*Server).pEndOwnAccess),
		form("/me/forget", personal, nil, roles.SignedIn, (*Server).pAskToBeForgotten),

		form("/lend/request", personal, lendRequestBody{}, roles.SignedIn, (*Server).pRequestToLend),
		form("/lend/request/withdraw", personal, nil, roles.SignedIn, (*Server).pWithdrawRequest),
		form("/lend/confirm", personal, lendCodeBody{}, roles.SignedIn, (*Server).pLendConfirmLookup),
		form("/lend/confirm/approve", personal, lendApproveBody{}, roles.SignedIn, (*Server).pLendConfirmApprove),
		form("/lend/confirm/cancel", personal, lendCodeBody{}, roles.SignedIn, (*Server).pLendConfirmCancel),
		form("/my-macs/accept-terms", personal, acceptTermsBody{}, roles.SignedIn, (*Server).pAcceptTerms),
	}
}
