package server

import (
	"net/http"
	"strings"
	"testing"
)

// Reports for Maintainers, translated from the old site's admin_test.rb:
// what its admin did to reports, a Maintainer does on Reports. Hide and Show
// are Maintainers'; Delete is a Maintainer's or the link holder's; hidden
// reports and who uploaded each show to Maintainers alone; every action
// writes a record line. The old admin session and its token are gone: the
// sign-in cases are slice 08's.

// reportState is "hidden", "published" or "" for a report that is gone.
func (l *issuesLab) reportState(id string) string {
	l.t.Helper()
	report, err := l.s.reports.Report(id)
	switch {
	case err != nil:
		return ""
	case report.Hidden:
		return "hidden"
	}
	return "published"
}

func TestAMaintainerListsEveryReportAndHidesOneWhichLeavesThePublicPagesAndTheMatrix(t *testing.T) {
	l := newIssuesLab(t)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	other := l.add(goldenDoc(t, "m2-max-image2"), "b")

	var list reportsPage
	decodeAnswer(t, l.maintainer.page("/reports"), &list)
	if list.Every == nil || len(list.Every.Rows) != 2 || len(list.Reports) != 2 {
		t.Fatal(list)
	}
	if !strings.Contains(l.people.browser().page("/api/matrix"), "works") {
		t.Fatal("missing agreement")
	}

	w := l.maintainer.post("/reports/" + m2 + "/hide")
	if w.Code != 200 {
		t.Fatalf("Hide: %d to %q", w.Code, w.Header().Get("Location"))
	}
	if l.reportState(m2) != "hidden" || l.reportState(other) != "published" {
		t.Fatalf("after Hide: %s, %s", l.reportState(m2), l.reportState(other))
	}
	list = reportsPage{}
	decodeAnswer(t, l.maintainer.page("/reports"), &list)
	if list.Every == nil || len(list.Every.Rows) != 2 || list.Every.Rows[0].Hidden == list.Every.Rows[1].Hidden {
		t.Fatal(list)
	}
	// Nobody else does, and nothing public counts it.
	if got := l.status("/api/results/reports/" + m2); got != http.StatusNotFound {
		t.Errorf("a Hidden report's page, signed out: %d", got)
	}
	public := l.people.browser()
	if body := public.page("/reports"); strings.Contains(body, m2) || !strings.Contains(body, other) {
		t.Error(body)
	}
	if !strings.Contains(public.page("/api/matrix"), "unconfirmed") {
		t.Error("matrix counts hidden report")
	}
	for _, export := range []string{"/api/v1/reports.json", "/api/v1/reports.csv", "/api/v1/checks.csv"} {
		if body := l.do("GET", export, "").Body.String(); strings.Contains(body, m2) || !strings.Contains(body, other) {
			t.Errorf("%s: the Hidden report is exported, or the published one is not", export)
		}
	}
	// The Maintainer's own public list is the public's.
	if got := len(list.Reports); got != 1 {
		t.Errorf("the Maintainer's public list has %d rows, want 1", got)
	}
}

func TestAMaintainerShowsAHiddenReportAgain(t *testing.T) {
	l := newIssuesLab(t)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	l.exec(`UPDATE reports SET hidden_at = ? WHERE public_id = ?`, l.at.UnixMicro(), m2)
	if got := l.status("/api/results/reports/" + m2); got != http.StatusNotFound {
		t.Fatalf("a Hidden report's page: %d", got)
	}

	w := l.maintainer.post("/reports/" + m2 + "/show")
	if w.Code != 200 {
		t.Fatalf("Show: %d to %q", w.Code, w.Header().Get("Location"))
	}
	for _, b := range []*browser{l.maintainer, l.people.browser()} {
		if body := b.page("/reports/" + m2); strings.Contains(body, `"Hidden":true`) {
			t.Error(body)
		}
	}
}

func TestAMaintainerDeletesAnyReportAskedTwice(t *testing.T) {
	l := newIssuesLab(t)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	hidden := l.add(goldenDoc(t, "m2-max-image2"), "b")
	l.maintainer.did("/reports/" + hidden + "/hide")

	// Asked once, the lab asks again and deletes nothing.
	w := l.maintainer.post("/reports/" + m2 + "/delete")

	if w.Code != http.StatusOK || l.reportState(m2) != "published" {
		t.Fatalf("Delete asked once: %d, the report is %q", w.Code, l.reportState(m2))
	}
	if !strings.Contains(w.Body.String(), "Delete this report and its evidence for good") {
		t.Error("the lab does not ask again with the sentence that states the effect")
	}

	for _, id := range []string{m2, hidden} {
		w = l.maintainer.post("/reports/"+id+"/delete", "sure", "yes")
		if w.Code != 200 {
			t.Fatalf("Delete: %d to %q", w.Code, w.Header().Get("Location"))
		}
		if l.reportState(id) != "" {
			t.Errorf("the report %s is still there", id)
		}
		if got := l.maintainer.do("GET", "/api/results/reports/"+id, "").Code; got != http.StatusNotFound {
			t.Errorf("a deleted report's page, for the Maintainer: %d", got)
		}
	}
	if body := l.maintainer.page("/reports"); strings.Contains(body, m2) || strings.Contains(body, hidden) {
		t.Error(body)
	}
	// What is gone cannot be hidden, shown or deleted.
	for _, action := range []string{"hide", "show", "delete"} {
		if w := l.maintainer.post("/reports/"+m2+"/"+action, "sure", "yes"); w.Code != http.StatusNotFound {
			t.Errorf("%s of a deleted report: %d", action, w.Code)
		}
	}
}

func TestNobodyButAMaintainerHidesShowsOrDeletes(t *testing.T) {
	l := newIssuesLab(t)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	hidden := l.add(goldenDoc(t, "m2-max-image2"), "b")
	l.maintainer.did("/reports/" + hidden + "/hide")

	member := l.people.signedIn(edithID)
	l.maintainer.did("/people/mark", "handle", "edith", "as", "m-team")
	nobody := l.people.signedIn(graceID)
	actions := []string{"/reports/" + m2 + "/hide", "/reports/" + hidden + "/show", "/reports/" + m2 + "/delete", "/reports/" + hidden + "/delete"}
	for name, b := range map[string]*browser{"an M team member": member, "a person with no role": nobody} {
		for _, action := range actions {
			if w := b.post(action, "sure", "yes"); w.Code != 403 {
				t.Errorf("%s, POST %s: %d, want 403", name, action, w.Code)
			}
		}
	}
	// Signed out, an action leads to sign-in and does nothing.
	for _, action := range actions {
		if w := l.people.browser().post(action, "sure", "yes"); w.Code != 401 {
			t.Errorf("signed out, POST %s: %d to %q", action, w.Code, w.Header().Get("Location"))
		}
	}

	if l.reportState(m2) != "published" || l.reportState(hidden) != "hidden" {
		t.Fatalf("something changed: %s, %s", l.reportState(m2), l.reportState(hidden))
	}
	// The actions are forms: a link does nothing.
	for _, action := range actions {
		if w := l.maintainer.do("GET", "/api"+action, ""); w.Code != http.StatusNotFound && w.Code != http.StatusMethodNotAllowed {
			t.Errorf("GET %s: %d", action, w.Code)
		}
	}
	if l.reportState(m2) != "published" || l.reportState(hidden) != "hidden" {
		t.Fatalf("a GET changed something: %s, %s", l.reportState(m2), l.reportState(hidden))
	}
}

func TestHiddenReportsShowToMaintainersOnlyAndMacHandlesToEveryone(t *testing.T) {
	l := newIssuesLab(t)
	verified := l.add(goldenDoc(t, "m2-max-image2"), "verified:t")
	community := l.add(goldenWith(t, "m2-max-image2", "gpu.driver", "fails"), "a")
	hidden := l.add(goldenWith(t, "m2-max-image2", "gpu.driver", "fails"), "verified:u")
	l.maintainer.did("/reports/" + hidden + "/hide")
	member := l.people.signedIn(edithID)
	l.maintainer.did("/people/mark", "handle", "edith", "as", "m-team")

	var list reportsPage
	decodeAnswer(t, l.maintainer.page("/reports"), &list)
	if list.Every == nil || len(list.Every.Rows) != 3 || len(list.Reports) != 2 {
		t.Fatal(list)
	}
	page := l.maintainer.page("/reports/" + hidden)
	if !strings.Contains(page, `"Hidden":true`) || strings.Contains(page, "issues/new") {
		t.Error(page)
	}
	if !strings.Contains(l.maintainer.page("/reports/"+community), "issues/new") {
		t.Error("published report offers no issue")
	}

	// Nobody else sees the list, who a Mac was signed in as when a report
	// came, or a Hidden report; everyone sees the Mac handle.
	seenBy := map[string]func(string) (int, string){
		"a visitor":        func(target string) (int, string) { w := l.do("GET", target, ""); return w.Code, w.Body.String() },
		"an M team member": func(target string) (int, string) { w := member.do("GET", target, ""); return w.Code, w.Body.String() },
	}
	for who, get := range seenBy {
		for _, target := range []string{"/reports", "/reports/" + verified, "/reports/" + community} {
			code, body := get("/api/results" + target)
			if code != http.StatusOK {
				t.Fatalf("%s, GET %s: %d", who, target, code)
			}
			if !strings.Contains(body, `"Mac":{"state":`) {
				t.Errorf("%s, GET %s: no Mac handle", who, target)
			}
			for _, secret := range []string{`"Every"`, `"Arrived":{`, "team-t", "team-u", "/hide", "/show", "/delete", hidden} {
				if strings.Contains(body, secret) {
					t.Errorf("%s, GET %s: the page says %q", who, target, secret)
				}
			}
		}
		if code, _ := get("/api/results/reports/" + hidden); code != http.StatusNotFound {
			t.Errorf("%s opens a Hidden report: %d", who, code)
		}
	}
}

func TestEachReportActionWritesARecordLine(t *testing.T) {
	l := newIssuesLab(t)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	before := len(l.people.recorded())
	l.maintainer.did("/reports/" + m2 + "/hide")
	l.maintainer.did("/reports/" + m2 + "/show")
	// Asking again is no action.
	l.maintainer.post("/reports/" + m2 + "/delete")
	l.maintainer.did("/reports/"+m2+"/delete", "sure", "yes")
	// Nor is what did nothing.
	l.maintainer.post("/reports/"+m2+"/hide", "sure", "yes")

	got := l.people.recorded()[before:]
	want := []string{
		"@ravi hid the report " + m2 + " (MacBook Pro (16-inch, M2 Max, 2023))",
		"@ravi showed the report " + m2 + " (MacBook Pro (16-inch, M2 Max, 2023)) again",
		"@ravi deleted the report " + m2 + " (MacBook Pro (16-inch, M2 Max, 2023))",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("the record:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	lines, err := l.s.store.recordLines(3)
	if err != nil || len(lines) != 3 {
		t.Fatal(err)
	}
	for _, line := range lines {
		if line.ActorID != maintainerID || line.At.IsZero() {
			t.Errorf("a line without its actor or its time: %+v", line)
		}
	}
	// The Maintainers' record on People shows them.
	if body := l.maintainer.page("/people"); !strings.Contains(body, "deleted the report "+m2) {
		t.Error("People's record does not show the deletion")
	}
}

// The link holder still deletes, signed in or not, whatever their role: the
// link's secret is the credential. Without it an M team member deletes
// nothing.
func TestTheLinkHolderDeletesAndAnMTeamMemberWithoutTheLinkDoesNot(t *testing.T) {
	l := newIssuesLabWith(t, func(c *Config) { c.MachineIDKey = testMachineIDKey() })
	up := l.reportsLab.upload("m2-max-image2")
	member := l.people.signedIn(edithID)
	l.maintainer.did("/people/mark", "handle", "edith", "as", "m-team")

	if w := member.do("POST", "/reports/"+up.ID, "_method=delete&token=not-the-secret", "Content-Type", formType, "Origin", labAddress); w.Code != 404 {
		t.Errorf("an M team member with a wrong secret: %d", w.Code)
	}
	if w := member.post("/reports/"+up.ID+"/delete", "sure", "yes"); w.Code != http.StatusForbidden {
		t.Errorf("an M team member, Delete: %d", w.Code)
	}
	if l.reportState(up.ID) != "published" {
		t.Fatal("the report is gone")
	}
	if w := member.do("POST", "/reports/"+up.ID, "_method=delete&token="+up.token(t), "Content-Type", formType, "Origin", labAddress); w.Code != 200 || !strings.Contains(w.Body.String(), "Report deleted") {
		t.Errorf("the link holder, signed in: %d", w.Code)
	}
	if l.reportState(up.ID) != "" {
		t.Error("the link did not delete its report")
	}
}
