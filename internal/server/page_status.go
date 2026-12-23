package server

import (
	"net/http"
)

// /status shows the lab's parts as labd last saw them (watch.go). It is
// open to anyone, so it carries states and times only: no reason, address
// or path. It asks nothing when it is opened.

// hStatus is /status as JSON: everything the page shows.
func (s *Server) hStatus(w http.ResponseWriter, r *http.Request) {
	st := s.statusNow()
	if st.Parts == nil {
		st.Parts = []StatusPart{}
	}
	writeJSON(w, st)
}
