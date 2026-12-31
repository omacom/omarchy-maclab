package server

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestReportCoreBackfillUsesOnlyThePublishingJob(t *testing.T) {
	l := newPublicLab(t, nil)
	body := goldenDoc(t, "m2-max-image2")
	kernel := body["machine"].(doc)["kernel"].(string)
	newJob := func(job string) *api.Job {
		id := l.add(body, "verified:same")
		l.exec("UPDATE reports SET lab_job=? WHERE public_id=?", job, id)
		return &api.Job{ID: job, DeviceID: "original", State: api.JobDone, Spec: api.JobSpec{Device: "same-name"},
			Result: api.JobResult{Booted: true, BootKernel: kernel, OMT: &api.OMTResult{KnownGood: true, Kernel: kernel, ReportID: id}}}
	}
	d := api.Device{ID: "original", Name: "same-name", Enrollment: api.Enrollment{Kind: api.KindLabOwned},
		Facts: api.Facts{Compatible: []string{"apple,j416c"}}, Configuration: &api.Configuration{CPU: 12, GPU: 30}}
	if err := l.s.store.retire(&d, leftByMaintainer, l.at, nil); err != nil {
		t.Fatal(err)
	}
	// An unrelated upload with the same key gets no job evidence.
	manual := l.add(body, "verified:same")
	logged, fleet, hidden, wrong, stale, conflict := newJob("boot"), newJob("fleet"), newJob("hidden"), newJob("wrong"), newJob("stale"), newJob("conflict")
	wrong.Result.BootKernel = "another"
	stale.DeviceID = "replacement"
	l.exec("UPDATE reports SET hidden_at=created_at WHERE public_id=?", hidden.Result.OMT.ReportID)
	for _, j := range []*api.Job{logged, fleet, hidden, wrong, stale, conflict} {
		if err := l.s.store.saveJob(j); err != nil {
			t.Fatal(err)
		}
	}
	writeLog := func(j *api.Job, gpu string) {
		dir := filepath.Join(l.s.jobDir(j.ID), "boot0")
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "kernel.txt"), []byte("private-log-text\nsmp: Brought up 1 node, 12 CPUs\nasahi 406400000.gpu:   Active cores: "+gpu+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	writeLog(logged, "30")
	writeLog(conflict, "38")
	page := func(id string) reportPage { return decodeInto[reportPage](t, l.export("/api/results/reports/"+id)) }
	// Cache the public data first. A write must invalidate this view.
	before := l.exported("/api/v1/reports.json")["reports"]
	l.s.backfillReportCores()
	l.s.backfillReportCores()
	after := l.exported("/api/v1/reports.json")["reports"]
	if before == nil || !reflect.DeepEqual(before, after) {
		t.Error("exact-upload export changed")
	}
	got := page(logged.Result.OMT.ReportID)
	if got.CPUCores != 12 || got.GPUCores != 30 || got.CPUSource != "kernel-log" || got.GPUSource != "kernel-log" || got.CoreConflict || !got.Verified {
		t.Errorf("boot log attribution: %+v", got.CoreEvidence)
	}
	if got := page(fleet.Result.OMT.ReportID); got.GPUSource != "fleet" || got.GPUCores != 30 || got.CPUSource != "frequency-scaling" {
		t.Errorf("fleet fallback: %+v", got.CoreEvidence)
	}
	for _, id := range []string{manual, wrong.Result.OMT.ReportID, stale.Result.OMT.ReportID} {
		if got := page(id); got.GPUCores != 0 || got.GPUSource != "" {
			t.Errorf("borrowed another boot: %+v", got.CoreEvidence)
		}
	}
	if !page(conflict.Result.OMT.ReportID).CoreConflict {
		t.Error("missed disagreement with fleet")
	}
	points := func() (int, int) {
		raw := l.export("/api/models")
		for _, private := range []string{"private-log-text", "same-name", "key:verified:same", hidden.Result.OMT.ReportID} {
			if strings.Contains(raw, private) {
				t.Fatalf("public models contain %s", private)
			}
		}
		for _, m := range decodeInto[modelsPage](t, raw).Support {
			if m.Board == "j416c" {
				if len(m.Configurations) != 3 || len(m.Configurations[1].History) != 0 {
					t.Fatal("ambiguous report credited to full GPU")
				}
				return m.Configurations[0].History[0].Reports, m.Configurations[2].History[0].Reports
			}
		}
		t.Fatal("missing board")
		return 0, 0
	}
	if b, u := points(); b != 2 || u != 4 {
		t.Fatalf("got %d binned and %d unresolved", b, u)
	}
	if err := l.s.reports.Hide(logged.Result.OMT.ReportID, l.at); err != nil {
		t.Fatal(err)
	}
	_, hiddenRun, err := l.s.reports.AroundAny(l.s.catalogue, logged.Result.OMT.ReportID)
	if err != nil || hiddenRun == nil || hiddenRun.CoreEvidence() != (api.CoreEvidence{}) {
		t.Fatal("hidden report retained derived core evidence in the Maintainer view", err)
	}
	if b, u := points(); b != 1 || u != 4 {
		t.Fatal("hidden job contributed evidence")
	}
	if err := l.s.reports.Delete(fleet.Result.OMT.ReportID); err != nil {
		t.Fatal(err)
	}
	l.s.backfillReportCores()
	if got := page(manual); got.GPUCores != 0 {
		t.Fatal("deleted report credited")
	}
	if err := l.s.reports.Show(hidden.Result.OMT.ReportID, l.at); err != nil {
		t.Fatal(err)
	}
	if got := page(hidden.Result.OMT.ReportID); got.GPUCores != 0 {
		t.Fatal("backfilled hidden report")
	}
}

func TestCoreBackfillRejectsWrongBoardAndVolunteerMetadata(t *testing.T) {
	l := newPublicLab(t, nil)
	body := goldenDoc(t, "m2-max-image2")
	kernel := body["machine"].(doc)["kernel"].(string)
	id := l.add(body, "a")
	l.exec("UPDATE reports SET lab_job='job' WHERE public_id=?", id)
	j := &api.Job{ID: "job", DeviceID: "one", Result: api.JobResult{Booted: true, BootKernel: kernel, OMT: &api.OMTResult{KnownGood: true, Kernel: kernel, ReportID: id}}}
	d := api.Device{ID: "one", Enrollment: api.Enrollment{Kind: api.KindVolunteer}, Facts: api.Facts{Compatible: []string{"apple,j416c"}}, Configuration: &api.Configuration{CPU: 12, GPU: 30}}
	l.s.recordReportCores(j, d)
	d.Kind = api.KindLabOwned
	d.Facts.Compatible = []string{"apple,j414c"}
	l.s.recordReportCores(j, d)
	d.Facts.Compatible = []string{"apple,j416c"}
	j.Result.BootKernel, j.Result.OMT.Kernel = "different", "different"
	l.s.recordReportCores(j, d)
	j.Result.BootKernel, j.Result.OMT.Kernel = kernel, kernel
	j.Result.OMT.KnownGood = false
	l.s.recordReportCores(j, d)
	if p := decodeInto[reportPage](t, l.export("/api/results/reports/"+id)); p.GPUCores != 0 {
		t.Errorf("unrelated metadata: %+v", p.CoreEvidence)
	}
}

func TestReportCoreBackfillRetriesRecoveredAndUnreadableBootLogs(t *testing.T) {
	l := newPublicLab(t, nil)
	body := goldenDoc(t, "m2-max-image2")
	kernel := body["machine"].(doc)["kernel"].(string)
	d := api.Device{ID: "mac1", Name: "m2-max", Enrollment: api.Enrollment{Kind: api.KindLabOwned},
		Facts: api.Facts{Compatible: []string{"apple,j416c"}}, Configuration: &api.Configuration{CPU: 12, GPU: 30}}
	if err := l.s.store.retire(&d, leftByMaintainer, l.at, nil); err != nil {
		t.Fatal(err)
	}
	makeJob := func(jobID string) *api.Job {
		id := l.add(body, "verified:same")
		l.exec("UPDATE reports SET lab_job=? WHERE public_id=?", jobID, id)
		j := &api.Job{ID: jobID, DeviceID: d.ID, State: api.JobDone, Spec: api.JobSpec{Device: d.Name},
			Result: api.JobResult{Booted: true, BootKernel: kernel, OMT: &api.OMTResult{KnownGood: true, Kernel: kernel, ReportID: id}}}
		if err := l.s.store.saveJob(j); err != nil {
			t.Fatal(err)
		}
		return j
	}
	recovered := makeJob("recovered-log")
	transient := makeJob("transient-error")
	// Simulate a non-ErrNotExist read failure by placing a directory at boot0/kernel.txt.
	badLogPath := filepath.Join(l.s.jobDir(transient.ID), "boot0", "kernel.txt")
	if err := os.MkdirAll(badLogPath, 0700); err != nil {
		t.Fatal(err)
	}

	page := func(id string) reportPage { return decodeInto[reportPage](t, l.export("/api/results/reports/"+id)) }

	l.s.backfillReportCores()
	// Missing log uses fleet fallback for now.
	if got := page(recovered.Result.OMT.ReportID); got.GPUCores != 30 || got.GPUSource != "fleet" || got.CoreConflict {
		t.Fatalf("missing log should fall back to fleet: %+v", got.CoreEvidence)
	}
	// Non-ErrNotExist read error must not save unverified fleet counts.
	if got := page(transient.Result.OMT.ReportID); got.GPUCores != 0 || got.GPUSource != "" {
		t.Fatalf("transient read error saved unverified fleet counts: %+v", got.CoreEvidence)
	}

	// Recover both boot logs: recovered-log disagrees with fleet (38 vs 30), transient-error agrees (30).
	writeLog := func(jobID, gpu string) {
		dir := filepath.Join(l.s.jobDir(jobID), "boot0")
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "kernel.txt"), []byte("smp: Brought up 1 node, 12 CPUs\nasahi 406400000.gpu:   Active cores: "+gpu+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	writeLog(recovered.ID, "38")
	if err := os.Remove(badLogPath); err != nil {
		t.Fatal(err)
	}
	writeLog(transient.ID, "30")

	l.s.backfillReportCores()

	// Recovered boot log must be read on retry and flag conflict against saved fleet count (38 vs 30).
	if got := page(recovered.Result.OMT.ReportID); !got.CoreConflict || got.GPUCores != 38 || got.GPUSource != "kernel-log" {
		t.Fatalf("recovered boot log was not retried: %+v", got.CoreEvidence)
	}
	// Previously unreadable log must now populate kernel-log counts cleanly.
	if got := page(transient.Result.OMT.ReportID); got.CoreConflict || got.GPUCores != 30 || got.GPUSource != "kernel-log" || got.CPUSource != "kernel-log" {
		t.Fatalf("transient error log did not recover: %+v", got.CoreEvidence)
	}
	// Once both boot-log counts are recorded, neither report remains in the backfill backlog.
	missing, err := l.s.reports.MissingJobCores()
	if err != nil {
		t.Fatal(err)
	}
	if len(missing) != 0 {
		t.Fatalf("resolved reports remained in MissingJobCores backlog: %+v", missing)
	}
}
