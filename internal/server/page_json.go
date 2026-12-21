package server

// A page as JSON, for the lab's web: what the page shows its viewer, made
// by the page's own handler, at the page's address under /api. So each
// keeps its page's rule of who may open it and of what it shows to whom,
// and the web decides neither. A page a Lab token opens only as a signed-out
// visitor today is opened with a Web pass, or not at all.

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/omacom/omarchy-maclab/internal/roles"
)

type pageJSONKey struct{}

// asPageJSON is whether r asks for a page as JSON.
func asPageJSON(r *http.Request) bool {
	on, _ := r.Context().Value(pageJSONKey{}).(bool)
	return on
}

// pageAsJSON answers the page route page with what the page shows, as JSON.
func (s *Server) pageAsJSON(page string) http.HandlerFunc {
	p := pageOf(page)
	public := p.who.Allows(roles.SignedOut)
	return func(w http.ResponseWriter, r *http.Request) {
		if !public && !s.personAsks(w, r) {
			return
		}
		if !p.who.Allows(s.viewerOf(r).Kind) {
			httpErr(w, http.StatusNotFound, "Not found.")
			return
		}
		ctx := context.WithValue(context.WithValue(r.Context(), pageJSONKey{}, true), publicPageKey{}, public)
		p.h(s, w, r.WithContext(ctx))
	}
}

// writePageJSON writes data, a page's own, as the page's JSON answer.
func writePageJSON(w http.ResponseWriter, status int, data any) {
	if status == 0 {
		status = http.StatusOK
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(data)
}

type pageAsJSONRow struct {
	page, route string
	reach       reach
}

// pagesAsJSON are the page routes the lab's web reads as JSON, each at its
// address under /api: what no other JSON route gives of them.
var pagesAsJSON = []pageAsJSONRow{
	{"GET /{$}", "GET /api/home", anyone},
	{"GET /aurora", "GET /api/aurora", anyone},
	{"GET /reports", "GET /api/results/reports", anyone},
	{"GET /matrix", "GET /api/matrix", anyone},
	{"GET /gaps", "GET /api/gaps", anyone},
	{"GET /features", "GET /api/features", anyone},
	{"GET /features/{id}", "GET /api/features/{id}", anyone},
	{"GET /models", "GET /api/models", anyone},
	{"GET /models/{board}", "GET /api/models/{board}", anyone},
	{"GET /candidates", "GET /api/candidates", anyone},
	{"GET /candidates/{set}", "GET /api/candidates/{set}", anyone},
	{"GET /performance", "GET /api/performance", anyone},
	{"GET /performance/{board}/{cores}", "GET /api/performance/{board}/{cores}", anyone},
	{"GET /data", "GET /api/data", anyone},
	{"GET /compares/{id}", "GET /api/compares/{id}", anyone},
	{"GET /compares", "GET /api/compares", maintainers},
	{"GET /boot", "GET /api/boot", team},
	{"GET /releases", "GET /api/releases", team},
	{"GET /macs/{name}", "GET /api/macs/{name}", macNamed},
	{"GET /me", "GET /api/me/account", personal},
	{"GET /terms", "GET /api/terms", anyone},
	{"GET /lend", "GET /api/lend", anyone},
	{"GET /lend/confirm", "GET /api/lend/confirm", personal},
}

// pageJSONRoutes are the routes of pagesAsJSON, and the Admin's window
// form of a Mac's page: lab's own window route changes it as a Volunteer
// does, without the enrollment the page showed.
func (s *Server) pageJSONRoutes() []route {
	var out []route
	for _, p := range pagesAsJSON {
		out = append(out, route{p.route, p.reach, s.pageAsJSON(p.page)})
	}
	// The report itself is served outside the page table, beside its deletion link.
	out = append(out, route{"GET /api/results/reports/{id}", anyone, func(w http.ResponseWriter, r *http.Request) {
		s.hReportPage(w, r.WithContext(context.WithValue(r.Context(), pageJSONKey{}, true)))
	}})
	return append(out, route{"POST /api/macs/{name}/window", maintainers, s.formAsJSON("POST /macs/{name}/window", macWindowBody{})})
}
