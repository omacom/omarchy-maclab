package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/roles"
)

// The JSON of each page answers whom its page answers: builds and package
// sets Maintainers only, Releases the M team and up, candidates anyone; a
// person the page keeps out is told it is not there, as the page tells
// them. A page of a person's asks for a Web pass; a Lab token is refused.
// keptOut is how a page's JSON keeps a person out: one signed out is asked
// to sign in, a Mac the person does not see is not found, and the rest is
// refused.
func keptOut(kind roles.Kind, target string) int {
	switch {
	case kind == roles.SignedOut:
		return http.StatusUnauthorized
	case kind == roles.External && strings.HasPrefix(target, "/api/macs/"):
		return http.StatusNotFound
	}
	return http.StatusForbidden
}

func TestEachPagesJSONAnswersWhomItsPageDoes(t *testing.T) {
	l := newMeLab(t)
	maintainers := map[roles.Kind]bool{roles.Maintainer: true, roles.Admin: true}
	team := map[roles.Kind]bool{roles.MTeam: true, roles.Maintainer: true, roles.Admin: true}
	everyone := map[roles.Kind]bool{roles.SignedOut: true, roles.NoRole: true, roles.External: true, roles.MTeam: true, roles.Maintainer: true, roles.Admin: true}
	for _, c := range []struct {
		target string
		page   string
		opens  map[roles.Kind]bool
	}{
		{"/api/builds", "/builds", maintainers},
		{"/api/sets", "/builds/sets", maintainers},
		{"/api/compares", "/compares", maintainers},
		{"/api/releases", "/releases", team},
		{"/api/boot", "/boot", team},
		{"/api/macs/lab-mac", "/macs/lab-mac", team},
		{"/api/candidates", "/candidates", everyone},
		{"/api/home", "/", everyone},
		{"/api/matrix", "/matrix", everyone},
		{"/api/aurora", "/aurora", everyone},
		{"/api/results/reports", "/reports", everyone},
		{"/api/performance", "/performance", everyone},
	} {
		for _, kind := range roles.Kinds {
			var code int
			if kind == roles.SignedOut {
				code = l.withToken("", "GET", c.target, "").Code
			} else {
				code = l.withPass(l.key, l.id[kind], "GET", c.target, "").Code
			}
			switch {
			case c.opens[kind] && code != http.StatusOK:
				t.Errorf("%s: %s is answered %d", c.target, kind, code)
			case !c.opens[kind] && code != keptOut(kind, c.target):
				t.Errorf("%s answers %s %d, whom %s keeps out: want %d", c.target, kind, code, c.page, keptOut(kind, c.target))
			}
		}
	}
	token := l.as[roles.Maintainer].makeToken("laptop", "90")
	for _, target := range []string{"/api/releases", "/api/boot", "/api/compares", "/api/macs/lab-mac"} {
		if w := l.withToken(token, "GET", target, ""); w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), personsOnly) {
			t.Errorf("%s with a Lab token: %d %s", target, w.Code, w.Body)
		}
	}
}

// A Mac's JSON holds what its page shows the person and no more: the
// Availability window's editor, with the Mac's enrollment, is the Admin's
// alone, and no answer carries the Mac's hostname.
func TestAMacsJSONIsWhatItsPageShowsThePerson(t *testing.T) {
	l := newMeLab(t)
	v := l.s.dev("lent-mac")
	v.mu.Lock()
	v.d.Facts.Hostname = "lent-mac-host"
	v.mu.Unlock()
	for _, kind := range []roles.Kind{roles.External, roles.MTeam, roles.Maintainer, roles.Admin} {
		w := l.withPass(l.key, l.id[kind], "GET", "/api/macs/lent-mac", "")
		if w.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", kind, w.Code, w.Body)
		}
		var mac macPageData
		if err := json.Unmarshal(w.Body.Bytes(), &mac); err != nil {
			t.Fatal(err)
		}
		if mac.Mac.Name != "lent-mac" || mac.Admin != (kind == roles.Admin) {
			t.Errorf("%s is told of %q, Admin %v", kind, mac.Mac.Name, mac.Admin)
		}
		if editor := mac.Facts.DeviceID != "" || mac.Facts.Availability != nil; editor != (kind == roles.Admin) {
			t.Errorf("%s is given the window's editor: %v", kind, editor)
		}
		if strings.Contains(w.Body.String(), "lent-mac-host") {
			t.Errorf("%s is told the Mac's hostname", kind)
		}
	}
}

// A person cancels a build over JSON as on its page: the first ask changes
// nothing and answers the sentence to confirm, the second cancels. Only a
// Maintainer may; a Lab token cancels at once, as it always has.
func TestABuildsCancelAsksTwiceAsItsPageDoes(t *testing.T) {
	l := newMeLab(t)
	now := l.s.now()
	for _, id := range []string{"b-first", "b-token"} {
		if err := l.s.store.saveBuild(&api.Build{ID: id, Key: id, State: api.BuildQueued, Device: "lab-mac", Release: "7.2.0-lab1", AskedBy: "ravi", Created: now, Updated: now}); err != nil {
			t.Fatal(err)
		}
	}
	state := func(id string) api.BuildState {
		b, err := l.s.getBuild(id)
		if err != nil {
			t.Fatal(err)
		}
		return b.State
	}
	if w := l.withPass(l.key, lrGrace, "POST", "/api/builds/b-first/cancel", `{"confirm":true}`); w.Code != http.StatusForbidden {
		t.Errorf("an M team member canceling a build: %d %s", w.Code, w.Body)
	}
	w := l.withPass(l.key, maintainerID, "POST", "/api/builds/b-first/cancel", "")
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"confirm":"Cancel: build b-first stops`) || state("b-first") != api.BuildQueued {
		t.Fatalf("the first Cancel: %d %s, the build %s", w.Code, w.Body, state("b-first"))
	}
	w = l.withPass(l.key, maintainerID, "POST", "/api/builds/b-first/cancel", `{"confirm":true}`)
	if w.Code != http.StatusOK || w.Body.String() != "{\"done\":true}\n" || state("b-first") != api.BuildCanceled {
		t.Fatalf("the second Cancel: %d %s, the build %s", w.Code, w.Body, state("b-first"))
	}
	token := l.as[roles.Maintainer].makeToken("laptop", "90")
	if w := l.withToken(token, "POST", "/api/builds/b-token/cancel", ""); w.Code != http.StatusOK || state("b-token") != api.BuildCanceled {
		t.Errorf("a Lab token's cancel: %d %s, the build %s", w.Code, w.Body, state("b-token"))
	}
}

// The Admin's change of a Mac's window over JSON is the Mac's page form:
// it names the enrollment the page showed, and a change without it, or for
// an enrollment that has ended, is refused as the form refuses it.
func TestAWindowChangeForAnEndedEnrollmentIsRefused(t *testing.T) {
	l := newMeLab(t)
	for _, body := range []string{`{"mode":"always"}`, `{"mode":"always","device_id":"d-before"}`} {
		w := l.withPass(l.key, ownerID, "POST", "/api/macs/lent-mac/window", body)
		if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "This Mac's enrollment changed; reload the page and try again.") {
			t.Errorf("%s: %d %s", body, w.Code, w.Body)
		}
	}
	w := l.withPass(l.key, ownerID, "POST", "/api/macs/lent-mac/window", `{"mode":"always","device_id":"d-lent-mac"}`)
	if w.Code != http.StatusOK || w.Body.String() != "{\"done\":true}\n" {
		t.Errorf("a change for the Mac's own enrollment: %d %s", w.Code, w.Body)
	}
	if w := l.withPass(l.key, maintainerID, "POST", "/api/macs/lent-mac/window", `{"mode":"always","device_id":"d-lent-mac"}`); w.Code != http.StatusForbidden {
		t.Errorf("a Maintainer's change: %d %s", w.Code, w.Body)
	}
}

// A published Compare shows no raw journal line to the public, on its page
// or in its JSON: a candidate's journal can name the Mac's host, its
// addresses and home folders. A Maintainer, who sees it unpublished, does.
func TestAPublicCompareShowsNoJournalLine(t *testing.T) {
	l := newMeLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	journal := "kernel: secret-desk-host eth0 192.0.2.77 up\nsystemd[1]: /home/somebody/.config failed"
	published := l.s.now()
	l.pcCompare("c-pub", published.Add(-time.Hour), api.CompareSpec{Before: "7.2", After: "edge-1"}, func(j *api.Job) {
		j.Result.Compare.Sides[1].Journal = journal
		j.Result.Compare.Published, j.Result.Compare.PublishedBy = &published, "ravi"
	})
	leaks := func(body string) bool {
		for _, secret := range []string{"secret-desk-host", "192.0.2.77", "/home/somebody"} {
			if strings.Contains(body, secret) {
				return true
			}
		}
		return false
	}
	for target, w := range map[string]*httptest.ResponseRecorder{
		"its JSON":         l.withToken("", "GET", "/api/compares/c-pub", ""),
		"an M team member": l.withPass(l.key, lrGrace, "GET", "/api/compares/c-pub", ""),
	} {
		if w.Code != http.StatusOK || leaks(w.Body.String()) {
			t.Errorf("%s: %d, a journal line shown: %v", target, w.Code, leaks(w.Body.String()))
		}
	}
	if w := l.withPass(l.key, maintainerID, "GET", "/api/compares/c-pub", ""); w.Code != http.StatusOK || !leaks(w.Body.String()) {
		t.Errorf("a Maintainer is not shown the journal: %d", w.Code)
	}
}

// A person's Promotion over JSON answers as the Releases page's form: a Mac
// of the Release that the lab no longer has is 409, said, not a page not
// found. A Lab token keeps lab's 404.
func TestAPersonsPromotionOfAMacGoneAnswersAsItsForm(t *testing.T) {
	l, msha, _ := installedLab(t, nil)
	j := l.runHeld(api.JobSpec{InstalledManifest: msha, Holder: "tester"})
	l.expect(j, api.OutcomePass)
	ada, err := l.s.person(testAccount(harnessMaintainer))
	if err != nil {
		t.Fatal(err)
	}
	l.s.mu.Lock()
	delete(l.s.devs, "sim-mac")
	l.s.mu.Unlock()
	body := `{"device":"sim-mac","job":"` + j.ID + `","confirm":true}`
	r := httptest.NewRequest("POST", "/api/installed/9.9/promote", strings.NewReader(body))
	r.SetPathValue("release", "9.9")
	r = r.WithContext(context.WithValue(r.Context(), signedInKey{}, &signedIn{Person: ada}))
	w := httptest.NewRecorder()
	l.s.hPromote(w, r)
	if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "no device sim-mac") {
		t.Errorf("a person's Promotion of a Mac gone: %d %s", w.Code, w.Body)
	}
	if resp, said := l.as(harnessToken, "POST", "/api/installed/9.9/promote", promoteReq{Device: "sim-mac", Job: j.ID, Confirm: true}); resp.StatusCode != http.StatusNotFound {
		t.Errorf("a Lab token's Promotion of a Mac gone: %s %s", resp.Status, said)
	}
}

func TestPrivateCompareForPublication(t *testing.T) {
	l := newMeLab(t)
	l.lrMac("m1-pro", "j316s", nil)
	l.pcCompare("c-ready", l.s.now().Add(-time.Hour), api.CompareSpec{Before: "7.2", After: "edge-1"}, nil)
	const path = "/api/compares/c-ready"
	if w := l.withPass(l.key, lrGrace, "GET", path, ""); w.Code != 404 {
		t.Fatalf("M team: %d", w.Code)
	}
	if w := l.withPass(l.key, maintainerID, "GET", path, ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"CanPublish":true`) {
		t.Fatalf("Maintainer: %d, want a Compare with Publish", w.Code)
	}
}

func TestResultsUseThePagesCatalogue(t *testing.T) {
	l := newPublicLab(t, nil)
	id := l.add(goldenDoc(t, "m2-max-converged"), "verified:a")
	for path, words := range map[string]string{"/api/results/reports": `"Verified":true`, "/api/results/reports/" + id: `"OutcomeWords":`, "/api/aurora": "/reports/" + id} {
		if body := l.export(path); !strings.Contains(body, words) {
			t.Errorf("%s lacks %s", path, words)
		}
	}
}

func TestChartAndActionAnswers(t *testing.T) {
	l := newMeLab(t)
	for _, k := range roles.Kinds {
		w := l.withToken("", "GET", "/api/perf/macs", "")
		if k != roles.SignedOut {
			w = l.withPass(l.key, l.id[k], "GET", "/api/perf/macs", "")
		}
		want := keptOut(k, "/api/perf/macs")
		if k == roles.MTeam || k == roles.Maintainer || k == roles.Admin {
			want = 200
		}
		if w.Code != want {
			t.Errorf("per Mac for %s: got %d want %d", k, w.Code, want)
		}
	}
	w := l.withPass(l.key, l.id[roles.Admin], "GET", "/api/boot", "")
	if !strings.Contains(w.Body.String(), `"GUI":true`) || !strings.Contains(w.Body.String(), `"GUI":false`) {
		t.Error("boot choices lack GUI")
	}
	p, f := perfPagesLab(t)
	code, body, _ := p.get("/api/performance/j314s/10c-16g?set=" + testSet)
	for _, word := range []string{`"Key":"fio-seq-read@1000"`, `"trend_from":"6.18.0-1"`, `"overall_trend":`, `"base_change":`} {
		if code != 200 || !strings.Contains(body, word) {
			t.Errorf("Configuration %d lacks %s", code, word)
		}
	}
	if strings.Contains(body, f.key('a')) {
		t.Error("a Mac key reached the public")
	}
}

func TestReleaseOffersThePassedRunAndVerdictPermissions(t *testing.T) {
	l := newMeLab(t)
	now := l.s.now()
	relFreeze(t, l.s, "9.9", now.Add(-time.Hour), l.who(l.id[roles.Admin]), kernelPackage("9.9-1"), api.ReleaseMac{Mac: "lab-mac", DeviceID: l.s.dev("lab-mac").snapshot().ID, Board: "apple,j316s", Configuration: "j316s"})
	relRun(t, l.s, "job-pass", "9.9", "lab-mac", now.Add(-time.Minute), api.OutcomePass)
	for _, k := range []roles.Kind{roles.MTeam, roles.Maintainer, roles.Admin} {
		w := l.withPass(l.key, l.id[k], "GET", "/api/releases?open=9.9", "")
		b := w.Body.String()
		if !strings.Contains(b, `"PassedRun":"job-pass"`) || !strings.Contains(b, `"Record":true`) || !strings.Contains(b, `"Revoke":false`) || !strings.Contains(b, fmt.Sprintf(`"MayPromote":%t`, k == roles.Admin)) {
			t.Errorf("%s: %s", k, b)
		}
	}
}

// Every page that lists Macs in sections by chip is told each Mac's chip:
// a Configuration's words name only its board.
func TestPagesNameAMacsChip(t *testing.T) {
	l := newMeLab(t)
	v := l.s.dev("lent-mac")
	v.mu.Lock()
	v.d.Facts.Compatible = []string{"apple,j314s", "apple,t6000"}
	v.mu.Unlock()
	owner, err := l.s.person(v.snapshot().VolunteerID)
	if err != nil {
		t.Fatal(err)
	}
	row, card := l.s.macRow(v, l.s.view(v), owner, false), l.s.macCard(v, owner)
	if row.Chip != "M1 Pro" || card.Chip != "M1 Pro" {
		t.Errorf("Fleet says %q and My Macs %q of %s", row.Chip, card.Chip, row.Configuration)
	}
	release := l.s.openRelease(&owner, &api.Release{Name: "9.9", Macs: []api.ReleaseMac{
		{Mac: "gone", Board: "apple,j414c", Configuration: api.Configuration{Board: "j414c", CPU: 12, GPU: 38}.String()},
		{Mac: "parted", Board: "apple,j414c", Configuration: api.Configuration{Board: "j314s"}.String()},
		{Mac: "odd", Board: "j999", Configuration: api.Configuration{Board: "j999"}.String()},
	}})
	for i, want := range []string{"M2 Max", "M1 Pro", ""} {
		if got := release.Macs[i]; got.Chip != want {
			t.Errorf("Releases says %q of %s, want %q", got.Chip, got.Mac, want)
		}
	}
	w := l.withPass(l.key, l.id[roles.Admin], "GET", "/api/boot", "")
	var boot bootData
	if err := json.Unmarshal(w.Body.Bytes(), &boot); err != nil {
		t.Fatalf("%d %v", w.Code, err)
	}
	at := slices.IndexFunc(boot.Macs, func(m bootMac) bool { return m.Name == "lent-mac" })
	if at < 0 {
		t.Fatalf("Boot does not offer lent-mac: %+v", boot.Macs)
	}
	if boot.Macs[at].Chip != "M1 Pro" {
		t.Errorf("Boot says %q of %s", boot.Macs[at].Chip, boot.Macs[at].About)
	}
}
