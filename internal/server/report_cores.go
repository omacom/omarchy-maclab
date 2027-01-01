package server

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/detect"
	"github.com/omacom/omarchy-maclab/internal/reports"
)

// backfillReportCores runs off the public request path. A Mac name can be
// reused. Only the job that published the report and the enrollment that
// ran it may supply additional facts, including after retirement.
func (s *Server) backfillReportCores() {
	if s.reports == nil {
		return
	}
	missing, err := s.reports.MissingJobCores()
	if err != nil {
		s.log.Printf("published reports missing core counts: %v", err)
		return
	}
	if len(missing) == 0 {
		return
	}
	macs := map[string]api.Device{}
	retired, err := s.store.retiredMacs(1 << 20)
	if err != nil {
		s.log.Printf("retired configurations for published reports: %v", err)
	}
	for _, m := range retired {
		macs[m.ID] = m.Device
	}
	for _, v := range s.allDevs() {
		d := v.snapshot()
		macs[d.ID] = d
	}
	for _, r := range missing {
		if s.ctx.Err() != nil {
			return
		}
		j, err := s.store.job(r.Job)
		if err != nil {
			if !errors.Is(err, sql.ErrNoRows) {
				s.log.Printf("reading job for published core counts: %v", err)
			}
			continue
		}
		if j.ID != r.Job || j.Result.OMT == nil || j.Result.OMT.ReportID != r.PublicID {
			continue
		}
		d := macs[j.DeviceID]
		if r.LogOnly {
			// A later fleet snapshot may come from a different, capped boot.
			// Compare any recovered log with the evidence already stored.
			d.Configuration = nil
		}
		s.recordReportCores(j, d)
	}
}

// Only Lab-owned jobs contribute private-side observations. The public
// report of a Volunteer can still identify a configuration on its own.
func (s *Server) recordReportCores(j *api.Job, d api.Device) {
	o := j.Result.OMT
	if d.Kind != api.KindLabOwned || d.Volunteer || d.ID == "" || d.ID != j.DeviceID ||
		!j.Result.Booted || j.Result.FellBack || o == nil || !o.KnownGood || o.ReportID == "" ||
		o.Kernel == "" || o.Kernel != j.Result.BootKernel || j.Spec.Mesa != nil || j.Spec.InstalledManifest != "" ||
		!filepath.IsLocal(j.ID) || filepath.Base(j.ID) != j.ID || j.ID == "." {
		return
	}
	board := detect.Board(d.Facts.Compatible)
	if board == "" {
		return
	}
	var c reports.JobCores
	if kept := d.Configuration; kept != nil && (kept.Board == "" || kept.Board == board) {
		c.FleetCPU, c.FleetGPU = kept.CPU, kept.GPU
	}
	log, err := s.bootCoreLog(j.ID)
	if err == nil {
		c.LogCPU, c.LogGPU, c.Conflict = detect.ReportCoreCounts(log)
	} else if !errors.Is(err, os.ErrNotExist) {
		s.log.Printf("reading boot core counts: %v", err)
		return
	}
	if err := s.reports.SaveJobCores(reports.JobReport{PublicID: o.ReportID, Job: j.ID}, board, o.Kernel, c); err != nil {
		s.log.Printf("saving core counts for published report: %v", err)
	}
}
