package server

// A page's form as JSON, for the lab's web. The route is the form's own
// address under /api, and the page's own handler does the work, so each
// keeps its form's rule of who may, its ask-twice step and its refusals.
// The body is JSON with the form's fields; confirm is the second press of
// a button that asks twice. Without it the answer is the sentence to
// confirm and nothing changes; with it, done. A refusal is its sentence as
// text, with the form's status. What only a browser session reaches today
// stays a person's: a Lab token is refused.

import (
	"bytes"
	"context"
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
		AcceptTerms shownTerms `json:"accept_terms,omitempty"`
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

// Older callers omit accept_terms. An explicit empty string or null must
// not become an omitted field when jsonFormFields builds the form.
type shownTerms string

func (sum *shownTerms) UnmarshalJSON(raw []byte) error {
	var value string
	if err := json.Unmarshal(raw, &value); err != nil {
		return err
	}
	if value == "" {
		return errors.New("accept_terms must name the sha256 shown")
	}
	*sum = shownTerms(value)
	return nil
}

type formJSONKey struct{}

// asJSONForm is whether r is a form asked as JSON.
func asJSONForm(r *http.Request) bool {
	on, _ := r.Context().Value(formJSONKey{}).(bool)
	return on
}

// pageOf is the page route registered as pattern.
func pageOf(pattern string) pageRoute {
	for _, p := range pageRoutes {
		if p.pattern == pattern {
			return p
		}
	}
	panic("no page route " + pattern)
}

// formAsJSON answers the page form page as JSON. body is the type of what
// it takes, nil for a form with no field.
func (s *Server) formAsJSON(page string, body any) http.HandlerFunc {
	p := pageOf(page)
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.personAsks(w, r) {
			return
		}
		if !p.who.Allows(s.viewerOf(r).Kind) {
			httpErr(w, http.StatusForbidden, "%s", formRefusal(p.who))
			return
		}
		fields, err := jsonFormFields(http.MaxBytesReader(w, r.Body, formMax), body)
		if err != nil {
			httpErr(w, http.StatusBadRequest, "%v", err)
			return
		}
		r.PostForm, r.Form = fields, fields
		a := &formAnswer{ResponseWriter: w}
		p.h(s, a, r.WithContext(context.WithValue(r.Context(), formJSONKey{}, true)))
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

// formAnswer is the writer of a form asked as JSON: the form's way back to
// its page is the answer that it is done.
type formAnswer struct {
	http.ResponseWriter
	moved bool
}

func (a *formAnswer) WriteHeader(code int) {
	if code != http.StatusSeeOther && code != http.StatusFound {
		a.ResponseWriter.WriteHeader(code)
		return
	}
	a.moved = true
	a.Header().Del("Location")
	writeJSON(a.ResponseWriter, formDone{Done: true})
}

func (a *formAnswer) Write(b []byte) (int, error) {
	if a.moved {
		return len(b), nil
	}
	return a.ResponseWriter.Write(b)
}

// formRefused answers a form asked as JSON with err, its refusal, and
// reports whether it did.
func formRefused(w http.ResponseWriter, r *http.Request, status int, refused string) bool {
	if !asJSONForm(r) {
		return false
	}
	httpErr(w, status, "%s", refused)
	return true
}

// jsonRoutes are the JSON routes of what only a page gives today: People,
// a Volunteer's own Macs, the Maintainers' actions on reports, Macs by Chip,
// Status, a person's own account, lending a Mac and changed terms. A form's
// route is its page's address under /api.
func (s *Server) jsonRoutes() []route {
	form := func(page string, reach reach, body any) route {
		method, path, _ := strings.Cut(page, " ")
		return route{method + " /api" + path, reach, s.formAsJSON(page, body)}
	}
	return []route{
		{"GET /api/people", maintainers, s.hPeople},
		{"GET /api/people/{id}", maintainers, s.hPerson},
		form("POST /people/mark", maintainers, markBody{}),
		form("POST /people/{id}/m-team", maintainers, nil),
		form("POST /people/{id}/m-team/remove", maintainers, nil),
		form("POST /people/{id}/maintainer", maintainers, nil),
		form("POST /people/{id}/maintainer/remove", maintainers, nil),
		form("POST /people/{id}/request/approve", maintainers, nil),
		form("POST /people/{id}/request/decline", maintainers, reasonBody{}),
		form("POST /people/{id}/cap", maintainers, capBody{}),
		form("POST /people/{id}/block", maintainers, reasonBody{}),
		form("POST /people/{id}/unblock", maintainers, nil),
		form("POST /people/{id}/forget", maintainers, nil),
		form("POST /people/{account}/end-all-access", maintainers, nil),
		form("POST /people/{account}/tokens/{token}/revoke", maintainers, nil),
		form("POST /people/{id}/macs/{signin}/sign-out", maintainers, nil),
		form("POST /people/{id}/leases/{mac}/end", maintainers, whyBody{}),
		form("POST /people/{id}/enrollments/{mac}/end", maintainers, enrollmentBody{}),

		{"GET /api/my-macs", personal, s.hMyMacs},
		form("POST /my-macs/{name}/pause", macNamed, pauseBody{}),
		form("POST /my-macs/{name}/resume", macNamed, nil),
		form("POST /my-macs/{name}/limit", macNamed, nil),
		form("POST /my-macs/{name}/remove-limit", macNamed, nil),
		form("POST /my-macs/{name}/window", macNamed, availabilityBody{}),
		form("POST /my-macs/{name}/leave", macNamed, enrollmentBody{}),
		form("POST /my-macs/{name}/macos", macNamed, nil),
		form("POST /my-macs/{name}/reports/{id}/delete", macNamed, nil),

		{"GET /api/macs", team, s.hMacs},
		{"GET /api/status", anyone, s.hStatus},
		{"GET /api/reports", maintainers, s.hEveryReport},
		{"GET /api/reports/{id}", anyone, s.hReportJSON},
		form("POST /reports/{id}/hide", maintainers, nil),
		form("POST /reports/{id}/show", maintainers, nil),
		form("POST /reports/{id}/delete", maintainers, nil),

		form("POST /me/tokens", personal, tokenBody{}),
		form("POST /me/tokens/{token}/renew", personal, nil),
		form("POST /me/tokens/{token}/revoke", personal, nil),
		form("POST /me/macs/{signin}/sign-out", personal, nil),
		form("POST /me/sign-out-everywhere", personal, nil),
		form("POST /me/end-all-access", personal, nil),
		form("POST /me/forget", personal, nil),

		form("POST /lend/request", personal, lendRequestBody{}),
		form("POST /lend/request/withdraw", personal, nil),
		form("POST /lend/confirm", personal, lendCodeBody{}),
		form("POST /lend/confirm/approve", personal, lendApproveBody{}),
		form("POST /lend/confirm/cancel", personal, lendCodeBody{}),
		form("POST /my-macs/accept-terms", personal, acceptTermsBody{}),
	}
}
