package server

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"time"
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
