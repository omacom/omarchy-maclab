package server

// Accept on My Macs: the one control on the site that gives. A Volunteer
// whose Macs wait for the lab's changed terms accepts them here, signed in,
// once for all their Macs (terms.go).

import (
	"errors"
	"net/http"
)

func (s *Server) pAcceptTerms(w http.ResponseWriter, r *http.Request) {
	p := PersonOf(r)
	if p == nil {
		s.notFound(w, r)
		return
	}
	shown := r.PostFormValue("accept_terms")
	if shown == "" {
		httpErr(w, http.StatusBadRequest, "The body is not what this takes: accept_terms must name the sha256 shown")
		return
	}
	_, err := s.acceptTerms(*p, shown)
	if err == nil {
		writeJSON(w, formDone{Done: true})
		return
	}
	code, said := http.StatusInternalServerError, "The lab couldn't do that."
	var no *refusal
	if errors.As(err, &no) {
		code, said = no.code, no.msg
	} else {
		s.log.Printf("My Macs, accepting the terms: %v", err)
	}
	httpErr(w, code, "%s", said)

}
