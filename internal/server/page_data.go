package server

import (
	"net/http"

	"github.com/omacom/omarchy-maclab/internal/reports"
)

type dataPage struct {
	LicenseURL     string
	Schema         int
	UploadsPerHour int
}

// pData is the exports, each with what it holds, and the upload's address.
func (s *Server) pData(w http.ResponseWriter, r *http.Request) {
	writePageJSON(w, 0, dataPage{LicenseURL: reports.LicenseURL, Schema: reports.SchemaVersion, UploadsPerHour: reports.UploadsPerHour})
}
