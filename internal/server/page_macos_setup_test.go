package server

import (
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestSetUpMacOSOnMyMacsGivesTheVolunteerTheRunnersLine(t *testing.T) {
	l, as := jsonLab(t)
	open := l.s.now().Add(2 * time.Hour)
	l.lentMac("linus-air", linusID, api.AccessQualification, open)
	l.lentMac("other-air", edithID, api.AccessQualification, open)
	l.signedIn(linusID)
	l.signedIn(edithID)
	const setup = "/api/my-macs/linus-air/macos"
	if got := as(edithID, "POST", setup, nil); !strings.HasPrefix(got, "404 ") || strings.Contains(got, "mos_enr_") {
		t.Error("another Volunteer was not refused")
	}
	if w := l.browser().do("POST", setup, "", "Content-Type", "application/json"); w.Code != 401 || strings.Contains(w.Body.String(), "mos_enr_") {
		t.Errorf("signed out: %d", w.Code)
	}
	card := func() {
		t.Helper()
		got := as(linusID, "GET", "/api/my-macs", nil)
		if !strings.HasPrefix(got, "200 ") || !strings.Contains(got, "linus-air") || strings.Contains(got, "mos_enr_") {
			t.Fatal("expected the Mac without its setup line")
		}
	}
	card()
	got := as(linusID, "POST", setup, nil)
	if !strings.HasPrefix(got, "200 ") || strings.Count(got, "mos_enr_") != 1 {
		t.Fatal("expected exactly one setup line")
	}
	line := decodeInto[macOSLine](t, got[4:])
	runner := regexp.MustCompile(`^echo (mos_enr_[0-9a-f]{32}) \| sudo /usr/local/lab/bin/lab-macos-runner enroll --server \S+ --token-stdin$`)
	m := runner.FindStringSubmatch(line.Line)
	if m == nil {
		t.Fatal("unexpected runner command")
	}
	card()
	l.lentMac("graces-air", graceID, api.AccessFull, open)
	l.lrMember(graceID)
	mine := as(graceID, "GET", "/api/my-macs", nil)
	if !strings.HasPrefix(mine, "200 ") {
		t.Fatal("M team member cannot see Mine")
	}
	cards := decodeInto[myMacs](t, mine[4:]).Cards
	if len(cards) != 1 || cards[0].Name != "graces-air" {
		t.Fatal("wrong Macs under Mine")
	}
	own := as(graceID, "POST", "/api/my-macs/graces-air/macos", nil)
	if !strings.HasPrefix(own, "200 ") {
		t.Fatal("M team member cannot set up their Mac")
	}
	token := runner.FindStringSubmatch(decodeInto[macOSLine](t, own[4:]).Line)
	if token == nil {
		t.Fatal("missing runner command for M team member")
	}
	const enroll = "/api/macos/runner/enroll"
	if w := l.withToken(token[1], "POST", enroll, ""); w.Code != 200 ||
		decodeInto[api.MacOSEnrolled](t, w.Body.String()).Mac != "graces-air" {
		t.Errorf("enrolling graces-air: %d", w.Code)
	}
	w := l.withToken(m[1], "POST", enroll, "")
	if w.Code != 200 || decodeInto[api.MacOSEnrolled](t, w.Body.String()).Mac != "linus-air" {
		t.Fatalf("enrolling linus-air: %d", w.Code)
	}
	if again := l.withToken(m[1], "POST", enroll, ""); again.Code != 401 {
		t.Errorf("reusing the line: %d", again.Code)
	}
}
