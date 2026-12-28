package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// Releases, the M team's and the Maintainers' page: every Release whose
// manifest is frozen, one opened in place, the verdict and Promotion. And
// the one line of it a visitor sees, on Candidates.

func relSHA(name string) string {
	sum := sha256.Sum256([]byte("manifest of " + name))
	return hex.EncodeToString(sum[:])
}

// relFreeze lists a Release as a freeze of its manifest would.
func relFreeze(t *testing.T, s *Server, name string, at time.Time, by Person, packages []api.ReleasePackage, macs ...api.ReleaseMac) {
	t.Helper()
	if macs == nil {
		macs = []api.ReleaseMac{}
	}
	err := s.store.addRelease(api.Release{Name: name, FrozenBy: by.Handle, FrozenByID: by.AccountID, FrozenAt: at, ManifestSHA256: relSHA(name),
		Kernel: "7.1.12-aurora-" + name, Packages: packages, Macs: macs})
	if err != nil {
		t.Fatal(err)
	}
}

// relRun keeps a finished Installed run of the Release on that Mac.
func relRun(t *testing.T, s *Server, id, release, mac string, at time.Time, outcome string) {
	t.Helper()
	j := &api.Job{ID: id, Spec: api.JobSpec{Device: mac, InstalledManifest: relSHA(release)}, State: api.JobDone, Outcome: outcome, Created: at, Updated: at}
	if err := s.store.saveJob(j); err != nil {
		t.Fatal(err)
	}
}

func relVerdict(t *testing.T, s *Server, by Person, release, state, note string) {
	t.Helper()
	if _, err := s.verdict(by, release, api.VerdictRequest{State: state, Note: note, Confirm: true}); err != nil {
		t.Fatalf("the verdict %s on %s: %v", state, release, err)
	}
}

func (s *Server) releaseNowOrNil(name string) *api.Release {
	r, _ := s.releaseNow(name)
	return r
}

func kernelPackage(version string) []api.ReleasePackage {
	return []api.ReleasePackage{{Name: "linux-aurora", Version: version}}
}

// setsPackages are every package the run names, at its versions: a Release
// of exactly these matches the run's set.
func setsPackages(t *testing.T, body doc) []api.ReleasePackage {
	t.Helper()
	var packages []api.ReleasePackage
	for _, item := range at(body, "system", "packages").([]any) {
		pkg := item.(doc)
		packages = append(packages, api.ReleasePackage{Name: pkg["name"].(string), Version: pkg["version"].(string)})
	}
	return packages
}

// twoReleases is a lab with Release 9.8, frozen first, and Release 9.9 on
// two Macs of two Configurations: m1-pro has a passed Installed run after a
// failed one, m2-max a failed one.
func twoReleases(t *testing.T) (l *signInLab, grace, linus, ravi *browser) {
	t.Helper()
	l = leaseLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	l.lrMac("m2-max", "j414c", nil)
	grace, linus, ravi = l.lrMember(lrGrace), l.lrMember(lrLinus), l.lrMaintainer()
	at := l.s.now()
	relFreeze(t, l.s, "9.8", at.Add(-48*time.Hour), l.who(maintainerID), kernelPackage("9.8-1"))
	relFreeze(t, l.s, "9.9", at.Add(-24*time.Hour), l.who(lrGrace),
		[]api.ReleasePackage{{Name: "linux-aurora", Version: "7.1.12.aurora2-2"}, {Name: "omarchy-mac-boot", Version: "20260925-3"}},
		api.ReleaseMac{Mac: "m1-pro", DeviceID: "d-m1-pro", Board: "apple,j316s", Configuration: "j316s, 10 CPU and 16 GPU cores"},
		api.ReleaseMac{Mac: "m2-max", DeviceID: "d-m2-max", Board: "apple,j414c", Configuration: "j414c, 12 CPU and 38 GPU cores"})
	relRun(t, l.s, "job-a1", "9.9", "m1-pro", at.Add(-3*time.Hour), api.OutcomeTestsFailed)
	relRun(t, l.s, "job-a2", "9.9", "m1-pro", at.Add(-2*time.Hour), api.OutcomePass)
	relRun(t, l.s, "job-b1", "9.9", "m2-max", at.Add(-time.Hour), api.OutcomePanicked)
	return l, grace, linus, ravi
}

func checkedPackage(t *testing.T, body doc, name string) string {
	t.Helper()
	for _, item := range at(body, "system", "packages").([]any) {
		if pkg := item.(doc); pkg["name"] == name {
			return pkg["version"].(string)
		}
	}
	t.Fatalf("the report has no package %s", name)
	return ""
}

// A Release stored before the freeze refused a package named twice says
// nothing certain of that package: it links no set, whichever version of
// it comes last, and shows no verdict on Candidates.
func TestAStoredReleaseNamingAPackageTwiceLinksNoSet(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(onSet(working(t, "m2-max-image2"), "edge-1"), "verified:t")
	packages := setsPackages(t, goldenDoc(t, "m2-max-image2"))
	ravi := Person{AccountID: 3003, Handle: "ravi", Maintainer: true}
	kernel := checkedPackage(t, goldenDoc(t, "m2-max-image2"), "linux-aurora")
	twice := append([]api.ReleasePackage{{Name: "linux-aurora", Version: "0.0.1-1"}}, packages...)
	if twice[len(twice)-1].Name == "linux-aurora" || kernel == "0.0.1-1" {
		t.Fatal("the run's kernel package is not after the other version")
	}
	relFreeze(t, l.s, "twice", time.Date(2026, 11, 1, 9, 0, 0, 0, time.UTC), ravi, twice)
	relVerdict(t, l.s, ravi, "twice", api.ReleaseNotQualified, "no")
	if n := strings.Count(l.do("GET", "/api/candidates", "").Body.String(), "twice"); n != 0 {
		t.Errorf("a Release naming linux-aurora twice put %d verdict lines on Candidates", n)
	}
	r := httptest.NewRequest("GET", "/releases", nil)
	r = r.WithContext(context.WithValue(r.Context(), signedInKey{}, &signedIn{Person: ravi}))
	shown := httptest.NewRecorder()
	l.s.pReleases(shown, r)
	if n := strings.Count(shown.Body.String(), "/candidates/"); n != 0 {
		t.Errorf("a Release naming linux-aurora twice links %d sets on Releases", n)
	}
}

func TestCandidatesShowsTheLabsVerdictBesideTheMatchingSet(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(onSet(working(t, "m2-max-image2"), "edge-1"), "verified:t")
	l.add(onSet(working(t, "m1-pro-converged"), "edge-2"), "verified:u")
	kernel := checkedPackage(t, goldenDoc(t, "m2-max-image2"), "linux-aurora")
	if kernel == checkedPackage(t, goldenDoc(t, "m1-pro-converged"), "linux-aurora") {
		t.Fatal("the two sets are on one kernel package: the test tells nothing apart")
	}
	linus := Person{AccountID: 8102, Handle: "linus-the-judge", MTeam: true}
	ravi := Person{AccountID: 3003, Handle: "ravi-the-maintainer", Maintainer: true}
	frozen := time.Date(2026, 11, 10, 9, 0, 0, 0, time.UTC)
	mac := api.ReleaseMac{Mac: "secret-mac-name", DeviceID: "d-1", Board: "apple,j414c", Configuration: "j414c, 12 CPU and 38 GPU cores"}

	lines := func() map[string]string {
		got := map[string]string{}
		var list candidatesPage
		code, body, _ := l.get("/api/candidates")
		if code != 200 || json.Unmarshal([]byte(body), &list) != nil {
			t.Fatalf("candidates: %d", code)
		}
		for _, row := range list.Sets {
			var detail candidatePage
			code, body, _ = l.get("/api/candidates/" + row.Name)
			if code != 200 || json.Unmarshal([]byte(body), &detail) != nil {
				t.Fatalf("%s: %d", row.Name, code)
			}
			if row.Lab != detail.Lab || row.Verdict != detail.Verdict || !strings.Contains(row.Words, "Verified runs on 1 model") {
				t.Errorf("%s: %q %q, lab %q / %q", row.Name, row.Verdict, row.Words, row.Lab, detail.Lab)
			}
			got[row.Name] = row.Lab
		}
		return got
	}
	same(t, "with no Release", lines(), map[string]string{"edge-1": "", "edge-2": ""})

	// A Release with no verdict says nothing; one matching no set shows
	// nowhere, the one of the set's kernel package alone included.
	relFreeze(t, l.s, "rel-2026.11", frozen, linus, setsPackages(t, goldenDoc(t, "m2-max-image2")), mac)
	relFreeze(t, l.s, "rel-unmatched", frozen, linus, kernelPackage("0.0.1-1"), mac)
	relFreeze(t, l.s, "rel-kernel-only", frozen, linus, kernelPackage(kernel), mac)
	relRun(t, l.s, "job-secret-1", "rel-2026.11", "secret-mac-name", frozen.Add(time.Hour), api.OutcomePass)
	relRun(t, l.s, "job-secret-2", "rel-unmatched", "secret-mac-name", frozen.Add(time.Hour), api.OutcomePass)
	same(t, "with no verdict", lines(), map[string]string{"edge-1": "", "edge-2": ""})

	day := func(at time.Time) string { return at.UTC().Format(time.DateOnly) }
	judge := func(by Person, release, state, note string) time.Time {
		t.Helper()
		relVerdict(t, l.s, by, release, state, note)
		return l.s.releaseNowOrNil(release).Verdicts[0].Time
	}
	at := judge(linus, "rel-2026.11", api.ReleaseQualified, "a note nobody outside reads")
	judge(linus, "rel-unmatched", api.ReleaseQualified, "another private note")
	judge(linus, "rel-kernel-only", api.ReleaseNotQualified, "a kernel alone")
	same(t, "qualified", lines(), map[string]string{"edge-1": "Qualified by the lab, " + day(at), "edge-2": ""})
	at = judge(ravi, "rel-2026.11", api.ReleaseNotQualified, "a second private note")
	same(t, "not qualified", lines(), map[string]string{"edge-1": "Not qualified, " + day(at), "edge-2": ""})
	at = judge(ravi, "rel-2026.11", api.ReleaseRevoked, "a third private note")
	same(t, "revoked", lines(), map[string]string{"edge-1": "Qualification revoked, " + day(at), "edge-2": ""})

	// No handle, note, Mac, job or Release name reaches a visitor, on any public page.
	for _, target := range []string{"/api/home", "/api/candidates", "/api/candidates/edge-1", "/api/candidates/edge-2", "/api/results/reports", "/api/matrix", "/api/data"} {
		code, body, _ := l.get(target)
		if code != 200 {
			t.Fatalf("%s: %d", target, code)
		}
		for _, never := range []string{"linus-the-judge", "ravi-the-maintainer", "private note", "secret-mac-name", "job-secret", "rel-2026.11", "rel-unmatched", "rel-kernel-only", "j414c, 12 CPU", "/releases"} {
			if strings.Contains(body, never) {
				t.Errorf("%s says %q", target, never)
			}
		}
	}
}

func TestASetMatchedByTwoReleasesShowsTheVerdictRecordedLast(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(onSet(working(t, "m2-max-image2"), "edge-1"), "verified:t")
	packages := setsPackages(t, goldenDoc(t, "m2-max-image2"))
	ravi := Person{AccountID: 3003, Handle: "ravi", Maintainer: true}
	relFreeze(t, l.s, "first", time.Date(2026, 11, 1, 9, 0, 0, 0, time.UTC), ravi, packages)
	relFreeze(t, l.s, "second", time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC), ravi, packages)
	relVerdict(t, l.s, ravi, "second", api.ReleaseNotQualified, "no")
	time.Sleep(2 * time.Millisecond)
	relVerdict(t, l.s, ravi, "first", api.ReleaseNotQualified, "no")
	time.Sleep(2 * time.Millisecond)
	relVerdict(t, l.s, ravi, "first", api.ReleaseRevoked, "recorded on the wrong one")
	for _, target := range []string{"/api/candidates", "/api/candidates/edge-1"} {
		code, body, _ := l.get(target)
		if code != 200 || !strings.Contains(body, "Qualification revoked, ") {
			t.Errorf("%s: no latest verdict", target)
		}
	}
	l.s.store.db.Close()
	for _, target := range []string{"/api/candidates", "/api/candidates/edge-1"} {
		code, body, _ := l.get(target)
		if code != 200 || !strings.Contains(body, "edge-1") || strings.Contains(body, "Qualification revoked, ") {
			t.Errorf("%s with labd.db shut: %d", target, code)
		}
	}
}
