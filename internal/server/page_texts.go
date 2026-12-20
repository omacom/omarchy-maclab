package server

import (
	"net/http"

	"github.com/omacom/omarchy-maclab/internal/roles"
	"github.com/omacom/omarchy-maclab/internal/terms"
	"github.com/omacom/omarchy-maclab/internal/web"
)

func init() {
	addPage("GET /terms", roles.Anyone, (*Server).pTerms)
}

func (s *Server) pTerms(w http.ResponseWriter, r *http.Request) {
	s.render(w, r, "text", web.Page{Title: "Terms", Data: termsShown(terms.Shipped())})
}

// termsShown is the Volunteer's terms as a page shows them: their text,
// its one line, its date and its sha256, which a Volunteer accepts by
// sending it back.
type termsShown struct {
	Body   string `json:"body"`
	Line   string `json:"line"`
	Date   string `json:"date"`
	SHA256 string `json:"sha256"`
}
