package server

import (
	"database/sql"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/reports"
)

// The prefilled GitHub issue a Maintainer opens from a failure or a gap,
// translated from the old site's issue_prefill_test.rb: on omacom/linux
// (Asahi hardware, Aurora additions) or omacom/omarchy-mac (Omarchy
// integration). The lab only builds the link; it never calls GitHub.

// issuesLab is a lab with a Maintainer signed in and reports the test stores.
type issuesLab struct {
	*publicLab
	people     *signInLab
	maintainer *browser
}

func newIssuesLab(t *testing.T) *issuesLab { return newIssuesLabWith(t, nil) }

func newIssuesLabWith(t *testing.T, config func(*Config)) *issuesLab {
	t.Helper()
	people := rolesLab(t, config)
	db, err := sql.Open("sqlite", filepath.Join(people.s.cfg.DataDir, "reports.db")+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return &issuesLab{publicLab: &publicLab{reportsLab: &reportsLab{t: t, s: people.s, h: people.h, remote: viaProxy}, db: db, at: time.Date(2026, 10, 4, 12, 0, 0, 0, time.UTC)},
		people: people, maintainer: people.signedIn(maintainerID)}
}

func TestOnlyAMaintainerSeesIssueLinks(t *testing.T) {
	l := newIssuesLab(t)
	id := l.add(goldenWith(t, "m2-max-image2", "gpu.driver", "fails"), "a")
	member := l.people.signedIn(edithID)
	l.maintainer.did("/people/mark", "handle", "edith", "as", "m-team")
	for _, target := range []string{"/api/results/reports/" + id, "/api/gaps"} {
		check := func(who string, code int, body string, want bool) {
			t.Helper()
			if code != 200 || strings.Contains(body, "/issues/new") != want {
				t.Errorf("%s as %s: status %d, want issue links %v", target, who, code, want)
			}
		}
		code, body, _ := l.get(target)
		check("visitor", code, body, false)
		for _, b := range []*browser{member, l.maintainer} {
			w := b.do("GET", target, "")
			check("signed in", w.Code, w.Body.String(), b == l.maintainer)
		}
	}
}

func reportCheckByID(t *testing.T, page reportPage, id string) reportCheck {
	t.Helper()
	for _, s := range page.Sections {
		for _, c := range s.Checks {
			if c.ID == id {
				return c
			}
		}
	}
	t.Fatalf("missing check %s", id)
	return reportCheck{}
}
func (l *issuesLab) checkIssue(id, check string) *issueView {
	l.t.Helper()
	w := l.maintainer.do("GET", "/api/results/reports/"+id, "")
	return reportCheckByID(l.t, decodeInto[reportPage](l.t, w.Body.String()), check).Issue
}
func (l *issuesLab) gaps() gapsPage {
	l.t.Helper()
	return decodeInto[gapsPage](l.t, l.maintainer.do("GET", "/api/gaps", "").Body.String())
}
func issue(t *testing.T, link *issueView) (repo, title, body string) {
	t.Helper()
	if link == nil {
		t.Fatal("missing issue")
	}
	u, err := url.Parse(link.URL)
	if err != nil || u.Scheme != "https" || u.Host != "github.com" || u.Path != "/"+link.Repo+"/issues/new" || u.Query().Get("title") != link.Title {
		t.Fatalf("invalid issue: %v", link)
	}
	return link.Repo, link.Title, u.Query().Get("body")
}
func TestAFailingChecksIssueGoesToItsLayersProjectWithTheReportTheMacAndTheEvidence(t *testing.T) {
	l := newIssuesLab(t)
	id := l.add(goldenWith(t, "m2-max-image2", "gpu.driver", "fails"), "a")

	repo, title, body := issue(t, l.checkIssue(id, "setup.first-boot-hardware"))
	if repo != "omacom/omarchy-mac" || title != "First-boot hardware setup: doesn't work, but should on this Mac · MacBook Pro (16-inch, M2 Max, 2023), converged 4.0.0-alpha" {
		t.Errorf("the issue: %s %q", repo, title)
	}
	for _, want := range []string{"Report: " + labAddress + "/reports/" + id, "Apple MacBook Pro (16-inch, M2 Max, 2023), M2 Max (t6021, board j416c)",
		"- Kernel: 7.1.12-2-2-ARCH, linux-aurora 7.1.12.aurora2-2", "- Expected: aurora supported, omarchy supported",
		"```text\n2026-09-26T08:37:37+10:00 <hostname> omarchy-provision-hardware", "- Feature: First-boot hardware setup (`first-boot-hardware-setup`), Omarchy integration layer",
		"- Stack: converged 4.0.0-alpha", "From " + labHost + ", feature catalogue v"} {
		if !strings.Contains(body, want) {
			t.Errorf("the body lacks %q:\n%s", want, body)
		}
	}
	repo, title, _ = issue(t, l.checkIssue(id, "gpu.driver"))
	if repo != "omacom/linux" || !strings.HasPrefix(title, "GPU: ") {
		t.Errorf("the Asahi hardware layer goes to the Aurora kernel: %s %q", repo, title)
	}
	if l.checkIssue(id, "gpu.vulkan") != nil {
		t.Error("an issue for what works")
	}
}

func TestARegressionsIssueSaysSoAndLinksTheLastVerifiedPass(t *testing.T) {
	l := newIssuesLab(t)
	pass := l.add(goldenDoc(t, "m2-max-image2"), "verified:t")
	failing := l.add(goldenWith(t, "m2-max-image2", "gpu.driver", "fails", "gpu.vulkan", "fails"), "a")
	const title = "Regression: GPU · MacBook Pro (16-inch, M2 Max, 2023), converged 4.0.0-alpha"
	repo, got, body := issue(t, l.checkIssue(failing, "gpu.driver"))
	if repo != "omacom/linux" || got != title || !strings.Contains(body, "Last verified pass on the same model and stack: "+labAddress+"/reports/"+pass) || !strings.Contains(body, "(a regression)") {
		t.Errorf("the check's issue: %s %q\n%s", repo, got, body)
	}
	regressions := l.gaps().Regressions
	if len(regressions) != 1 || regressions[0].Feature != "gpu" || regressions[0].PassHref != "/reports/"+pass {
		t.Fatalf("regressions: %+v", regressions)
	}
	repo, got, body = issue(t, regressions[0].Issue)
	if repo != "omacom/linux" || got != title || !strings.Contains(body, "Last verified pass: "+labAddress+"/reports/"+pass) ||
		!strings.Contains(body, "Runs with the regression:\n- "+labAddress+"/reports/"+failing+" (converged 4.0.0-alpha, 2026-10-04)") {
		t.Errorf("the open regression's issue: %s %q\n%s", repo, got, body)
	}
	if strings.Contains(body, "team-t") {
		t.Error("the issue names who the Mac was signed in as")
	}
}

func TestEveryGapOnTheKernelGapPageHasAnIssue(t *testing.T) {
	l := newIssuesLab(t)
	id := l.add(goldenWith(t, "m2-max-image2", "input.ambient-light", "not-in-aurora"), "a")
	page := l.gaps()
	var reported, hardware *issueView
	for _, group := range page.Reported {
		for _, g := range group.Gaps {
			if g.Feature == "aop" && g.Outcome == "not-in-aurora" {
				reported = g.Issue
			}
		}
	}
	for _, u := range page.Unclaimed {
		if u.Compatible == "apple,t6020-avd" {
			hardware = u.Issue
		}
	}
	link := labAddress + "/reports/" + id
	repo, title, body := issue(t, reported)
	if repo != "omacom/linux" || title != "Always-on processor (AOP: ambient light sensor, lid angle): not yet supported by Aurora on M2 Max" || !strings.Contains(body, "Reports:\n- "+link) ||
		!strings.Contains(body, "found by 1 machine: MacBook Pro (16-inch, M2 Max, 2023).") {
		t.Errorf("the reported gap's issue: %s %q\n%s", repo, title, body)
	}
	repo, title, body = issue(t, hardware)
	if repo != "omacom/linux" || title != "No driver claims apple,t6020-avd on M2 Max" || !strings.Contains(body, link) || !strings.Contains(body, "Feature catalogue: Video decoder: ") {
		t.Errorf("the unclaimed hardware's issue: %s %q\n%s", repo, title, body)
	}
	gaps := page.Unverified.Gaps
	if len(gaps) == 0 {
		t.Fatal("no catalogue gap")
	}
	repo, title, body = issue(t, gaps[0].Issue)
	if repo != "omacom/linux" || !strings.Contains(title, ": verify Aurora on ") || !strings.Contains(body, "Feature page: "+labAddress+"/features/") {
		t.Errorf("the catalogue gap's issue: %s %q\n%s", repo, title, body)
	}
}

func TestLongEvidenceIsCutShortWithItsFenceClosed(t *testing.T) {
	l := newIssuesLab(t)
	long := goldenDoc(t, "m2-max-image2")
	var evidence []any
	for i := 0; i < 50; i++ {
		evidence = append(evidence, "line: [probe] (/sys/x) "+strings.Repeat(":/[", 150))
	}
	checkOf(t, long, "setup.first-boot-hardware")["evidence"] = evidence
	id := l.add(long, "a")
	link := l.checkIssue(id, "setup.first-boot-hardware")
	_, _, body := issue(t, link)
	if len(link.URL) > reports.IssueMaxURL {
		t.Errorf("the link is %d bytes: percent-encoded, it must still fit in a GitHub link", len(link.URL))
	}

	if len([]rune(body)) >= reports.IssueMaxBody+100 || !strings.Contains(body, "Report: "+labAddress+"/reports/"+id) ||
		strings.Count(body, "```")%2 != 0 || !strings.Contains(body, "cut short") {
		t.Errorf("the body, %d characters:\n%s", len([]rune(body)), body[:min(len(body), 600)])
	}
}
