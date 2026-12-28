package server

import (
	"encoding/json"
	"net/http"

	"github.com/omacom/omarchy-maclab/internal/roles"
)

type Field struct{ Name, Value string }

func viewerKind(r *http.Request) roles.Kind {
	if p := PersonOf(r); p != nil {
		return p.Role()
	}
	return roles.SignedOut
}

func (s *Server) notFound(w http.ResponseWriter, r *http.Request) { httpErr(w, 404, "Not found.") }

func (s *Server) sure(w http.ResponseWriter, r *http.Request, sentence string) bool {
	if r.PostFormValue("sure") == "yes" {
		return true
	}
	writeJSON(w, formAsked{Confirm: sentence})
	return false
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

func (s *Server) pageJSONRoutes() []route {
	read := func(pattern string, reach reach, who roles.Access, h http.HandlerFunc) route {
		return route{pattern, reach, func(w http.ResponseWriter, r *http.Request) {
			if !who.Allows(roles.SignedOut) && !s.personAsks(w, r) {
				return
			}
			if !who.Allows(viewerKind(r)) {
				s.notFound(w, r)
				return
			}
			h(w, r)
		}}
	}
	return []route{
		read("GET /api/home", anyone, roles.Anyone, s.pHome),
		read("GET /api/aurora", anyone, roles.Anyone, s.pAurora),
		read("GET /api/results/reports", anyone, roles.Anyone, s.pReports),
		read("GET /api/matrix", anyone, roles.Anyone, s.pMatrix),
		read("GET /api/gaps", anyone, roles.Anyone, s.pGaps),
		read("GET /api/features", anyone, roles.Anyone, s.pFeatures),
		read("GET /api/features/{id}", anyone, roles.Anyone, s.pFeature),
		read("GET /api/models", anyone, roles.Anyone, s.pModels),
		read("GET /api/models/{board}", anyone, roles.Anyone, s.pModel),
		read("GET /api/candidates", anyone, roles.Anyone, s.pCandidates),
		read("GET /api/candidates/{set}", anyone, roles.Anyone, s.pCandidate),
		read("GET /api/performance", anyone, roles.Anyone, s.pPerformance),
		read("GET /api/performance/{board}/{cores}", anyone, roles.Anyone, s.pPerformanceConfiguration),
		read("GET /api/data", anyone, roles.Anyone, s.pData),
		read("GET /api/compares/{id}", anyone, roles.Anyone, s.pCompare),
		read("GET /api/compares", maintainers, roles.Maintainers, s.pCompares),
		read("GET /api/boot", team, roles.MTeamUp, s.pBoot),
		read("GET /api/releases", team, roles.MTeamUp, s.pReleases),
		read("GET /api/macs/{name}", macNamed, roles.SignedIn, s.pMac),
		read("GET /api/me/account", personal, roles.SignedIn, s.pMe),
		read("GET /api/terms", anyone, roles.Anyone, s.pTerms),
		read("GET /api/lend", anyone, roles.Anyone, s.pLend),
		read("GET /api/lend/confirm", personal, roles.SignedIn, s.pLendConfirm),
		{"GET /api/results/reports/{id}", anyone, s.hReportPage},
	}
}
func badge(k roles.Kind) string {
	return [...]string{"", "no role", "External volunteer", "M team", "Maintainer", "Admin"}[k]
}
func badgeClass(k roles.Kind) string {
	return [...]string{"", "kind-none", "kind-external", "kind-mteam", "kind-maintainer", "kind-admin"}[k]
}
