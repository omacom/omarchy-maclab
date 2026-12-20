package server

// Reports as JSON, for the lab's web: one report as its own page has it,
// and every report as a Maintainer lists it on Reports. A Hidden report is
// a Maintainer's alone: to anyone else it is not found, as a report the lab
// never had.

import (
	"net/http"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// reportListed is a report as a Maintainer lists it: Hidden ones too, and
// how each arrived.
type reportListed struct {
	ID       string `json:"id"`
	Uploaded string `json:"uploaded"`
	Model    string `json:"model"`
	// Label is the run's stack and version, Build its build's label, ""
	// when the report names none.
	Label     string         `json:"label"`
	Build     string         `json:"build"`
	Verified  bool           `json:"verified"`
	MacHandle *api.MacHandle `json:"mac_handle"`
	Hidden    bool           `json:"hidden"`
	// Arrived is how the lab published it from a job's run; nil for a
	// report that came by its Mac's own tool.
	Arrived *reportArrived `json:"arrived"`
}

// reportArrived is the job a report was published from, who asked for
// that, "" when the lab published it by itself, and the job's Mac and who
// queued it, "" once the job is gone.
type reportArrived struct {
	Job    string `json:"job"`
	Asked  string `json:"asked"`
	Mac    string `json:"mac"`
	Queued string `json:"queued"`
}

func (s *Server) hReportJSON(w http.ResponseWriter, r *http.Request) {
	around := s.reports.Around
	if s.maintains(r) {
		around = s.reports.AroundAny
	}
	p, run, err := around(s.catalogue, r.PathValue("id"))
	switch {
	case err != nil:
		s.pageFailed(w, err)
	case run == nil:
		httpErr(w, http.StatusNotFound, "No report has that id.")
	default:
		sendJSON(w, p.ReportJSON(run, s.reportURL(r)(run)))
	}
}

func (s *Server) hEveryReport(w http.ResponseWriter, r *http.Request) {
	if !s.personAsks(w, r) {
		return
	}
	every := s.everyReport(w)
	if every == nil {
		return
	}
	out := []reportListed{}
	for _, row := range every.Rows {
		listed := reportListed{ID: row.PublicID, Uploaded: row.Uploaded, Model: row.Model, Label: row.Label, Verified: row.Verified, MacHandle: row.Mac, Hidden: row.Hidden}
		if row.Build != nil {
			listed.Build = row.Build.Label
		}
		if a := row.Arrived; a.Job != "" {
			listed.Arrived = &reportArrived{Job: a.Job, Asked: a.Asked, Mac: a.Mac, Queued: a.Queued}
		}
		out = append(out, listed)
	}
	writeJSON(w, out)
}
