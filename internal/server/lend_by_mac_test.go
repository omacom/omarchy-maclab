package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestALateMacOSStartAndAtMacCannotTakeAnotherMacsRun(t *testing.T) {
	l, _, grace, edith := lendFourLab(t)
	old, _ := grace.lent("shelf-mac")
	// The agent and the page have both been admitted for the first Mac.
	req := httptest.NewRequest("POST", "/api/agent/macos-started", nil)
	req = req.WithContext(context.WithValue(req.Context(), ctxKey{}, old))
	if w := grace.post("/my-macs/shelf-mac/leave", "device_id", old.snapshot().ID, "sure", "yes"); w.Code != 303 {
		t.Fatal(w.Code)
	}
	_, next := edith.lent("shelf-mac")
	if _, err := l.s.macOS().queueRun(l.s.dev("shelf-mac").snapshot().ID, &api.MacOSRun{Mac: "shelf-mac", PerfRun: 7}, l.s.now()); err != nil {
		t.Fatal(err)
	}
	if _, err := l.s.atTheMac(old, Person{AccountID: graceID, Handle: "grace"}); err == nil {
		t.Error("grace answered for edith's Mac")
	}
	w := httptest.NewRecorder()
	l.s.hMacOSStarted(w, req)
	if w.Code != http.StatusConflict {
		t.Errorf("old Mac starting the replacement's run: %d", w.Code)
	}
	if w := l.asMac("POST", req.URL.Path, next, ""); w.Code != 200 {
		t.Errorf("replacement starting its own run: %d", w.Code)
	}
}

func TestConfirmingLeaveOrEndEnrollmentAfterTheNameWasReused(t *testing.T) {
	for _, end := range []bool{false, true} {
		l, ravi, grace, _ := lendFourLab(t)
		old, _ := grace.lent("shelf-mac")
		who, path, page := grace, "/my-macs/shelf-mac/leave", "/my-macs"
		if end {
			who, path, page = ravi, personPath(graceID, "enrollments/shelf-mac/end"), "/people?open=8"
		}
		id := old.snapshot().ID
		field := `name="device_id" value="` + id + `"`
		if !strings.Contains(who.do("GET", page, "").Body.String(), field) {
			t.Errorf("%s does not show the enrollment", page)
		}
		if w := who.post(path, "device_id", id); w.Code != 200 || !strings.Contains(w.Body.String(), field) {
			t.Errorf("%s lost the enrollment before confirmation", path)
		}
		grace.did("/my-macs/shelf-mac/leave", "device_id", id, "sure", "yes")
		replacement, secret := grace.lent("shelf-mac")
		if w := who.post(path, "device_id", id, "sure", "yes"); w.Code != 409 || !strings.Contains(w.Body.String(), "enrollment has ended") {
			t.Errorf("%s stale confirmation: %d", path, w.Code)
		}
		if l.s.dev("shelf-mac") != replacement || l.checkin(secret, api.Checkin{}).Code != 200 {
			t.Errorf("%s ended the replacement's enrollment", path)
		}
	}
}

func TestTheWebConfirmsOnlyTheEnrollmentItSaw(t *testing.T) {
	l, as := jsonLab(t)
	ravi := l.lrMaintainer()
	ravi.did("/people/mark", "handle", "grace", "as", "invite")
	grace := l.signedIn(graceID)
	old, _ := grace.lent("shelf-mac")
	id := old.snapshot().ID
	leave := "/api/my-macs/shelf-mac/leave"
	end := "/api" + personPath(graceID, "enrollments/shelf-mac/end")
	actions := map[string]int64{leave: graceID, end: maintainerID}
	for path, person := range actions {
		got := as(person, "POST", path, nil)
		if !strings.HasPrefix(got, "200 ") || !strings.Contains(got, `"device_id":"`+id+`"`) {
			t.Fatalf("asking %s: %s", path, got)
		}
	}
	grace.did("/my-macs/shelf-mac/leave", "device_id", id, "sure", "yes")
	_, secret := grace.lent("shelf-mac")
	for path, person := range actions {
		for _, shown := range []string{id, ""} {
			got := as(person, "POST", path, enrollmentBody{DeviceID: shown, Confirm: true})
			if !strings.HasPrefix(got, "409 ") {
				t.Errorf("confirming %s: %s", path, got)
			}
		}
	}
	if w := l.checkin(secret, api.Checkin{}); w.Code != 200 {
		t.Errorf("the replacement's check-in: %d", w.Code)
	}
}

// A poll admitted just before retirement cannot report a build for the
// replacement, take its started run or displace its runner.
func TestALateRunnerCannotTakeTheReplacementMacsRun(t *testing.T) {
	l, _, grace, edith := lendFourLab(t)
	old, _ := grace.lent("shelf-mac")
	enroll := func(v *dev) string {
		t.Helper()
		line, err := l.s.macOSEnrollLine(httptest.NewRequest("GET", "/", nil), v)
		if err != nil {
			t.Fatal(err)
		}
		w := l.asMac("POST", "/api/macos/runner/enroll", line.Token, "")
		if w.Code != 200 {
			t.Fatalf("enrolling runner: %d", w.Code)
		}
		return decodeInto[api.MacOSEnrolled](t, w.Body.String()).Secret
	}
	secret := enroll(old)
	path := fmt.Sprintf("/api/macos/runner/poll?boot=%s&booted=%d", strings.Repeat("a", 32), l.s.now().Unix())
	req := httptest.NewRequest("GET", path+"&version=27.2&build=25C56", nil)
	req.Header.Set("Authorization", "Bearer "+secret)
	w := httptest.NewRecorder()
	var next string
	l.s.macosRunner(func(w http.ResponseWriter, r *http.Request) {
		grace.did("/my-macs/shelf-mac/leave", "device_id", old.snapshot().ID, "sure", "yes")
		v, agent := edith.lent("shelf-mac")
		next = enroll(v)
		if _, err := l.s.macOS().queueRun(v.snapshot().ID, &api.MacOSRun{Mac: "shelf-mac"}, l.s.now()); err != nil {
			t.Fatal(err)
		}
		if got := l.asMac("POST", "/api/agent/macos-started", agent, ""); got.Code != 200 {
			t.Fatal(got.Code)
		}
		l.s.hMacOSPoll(w, r)
	})(w, req)
	if decodeInto[api.MacOSPoll](t, w.Body.String()).Run != nil || l.s.macOSSide("shelf-mac").Build != "" {
		t.Error("the old runner took the run or set the replacement's build")
	}
	got := l.asMac("GET", path, next, "")
	if got.Code != 200 || decodeInto[api.MacOSPoll](t, got.Body.String()).Run == nil {
		t.Error("the replacement's runner did not get the run")
	}
}
