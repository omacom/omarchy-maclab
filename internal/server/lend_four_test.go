package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// lendFourLab is a lab where grace and edith may lend.
func lendFourLab(t *testing.T) (l *signInLab, ravi, grace, edith *browser) {
	l, _ = lendLab(t)
	l.t = t
	ravi = l.signedIn(maintainerID)
	ravi.did("/people/mark", "handle", "grace", "as", "invite")
	ravi.did("/people/mark", "handle", "edith", "as", "m-team")
	return l, ravi, l.signedIn(graceID), l.signedIn(edithID)
}

// A check-in of a new boot taken just before its Mac left ends no macOS run
// of the Mac that took the name since.
func TestACheckInJustBeforeAMacLeftEndsNoMacOSRunOfTheMacThatTookItsName(t *testing.T) {
	l, _, grace, edith := lendFourLab(t)
	old, _ := grace.lent("shelf-mac")
	old.heartbeat(api.Checkin{BootID: "boot-1"})
	var edithsMac *dev
	beforeMacOSNotTaken = func() {
		beforeMacOSNotTaken = nil
		if w := grace.post("/my-macs/shelf-mac/leave", "device_id", old.snapshot().ID, "sure", "yes"); w.Code != http.StatusOK {
			t.Errorf("Leave: %d %s", w.Code, refusalIn(w.Body.String()))
		}
		edithsMac, _ = edith.lent("shelf-mac")
		m := l.s.macOS()
		m.mu.Lock()
		m.st.Runs[edithsMac.snapshot().ID] = &api.MacOSRun{ID: "r-ediths", Mac: "shelf-mac", State: api.MacOSStarted}
		m.mu.Unlock()
	}
	t.Cleanup(func() { beforeMacOSNotTaken = nil })
	old.heartbeat(api.Checkin{BootID: "boot-2"})
	if l.s.dev("shelf-mac") != edithsMac {
		t.Fatal("edith's Mac is not shelf-mac")
	}
	if r := l.s.macOS().run(edithsMac.snapshot().ID); r == nil || r.State != api.MacOSStarted {
		t.Errorf("the old Mac's check-in ended the macOS run of edith's Mac: %+v", r)
	}
}

// Blocking a person ends the Macs they lend, never the Mac that took the
// name of one that left meanwhile.
func TestABlockEndsNoMacThatTookTheNameOfOneThePersonLent(t *testing.T) {
	l, ravi, grace, edith := lendFourLab(t)
	old, _ := grace.lent("shelf-mac")
	var edithsMac *dev
	afterEnrollmentsScanned = func() {
		afterEnrollmentsScanned = nil
		if err := l.s.endEnrollment(old, leaving{how: leftByMaintainer, by: Person{AccountID: maintainerID, Handle: "ravi"}}); err != nil {
			t.Errorf("ending the old Mac's enrollment: %v", err)
		}
		edithsMac, _ = edith.lent("shelf-mac")
	}
	t.Cleanup(func() { afterEnrollmentsScanned = nil })
	lendCuts["a Block"](l, cutters{ravi: ravi}, "")
	if v := l.s.dev("shelf-mac"); v == nil || v != edithsMac {
		t.Errorf("Blocking grace ended edith's Mac shelf-mac")
	}
}

// A lend approved while the Mac that reaches the cap is enrolling is
// refused at the approval, not told Approved and then refused at its
// enrollment.
func TestALendApprovedWhileTheLastMacUnderTheCapEnrollsIsRefused(t *testing.T) {
	l, grace, _, told, proof, _, _ := enrollingVolunteer(t, "fifth-mac")
	for i := 1; i <= 4; i++ {
		l.addMac(fmt.Sprintf("grace-%d", i), graceID)
	}
	sixth, sixthProof := l.startLend([]string{"apple," + lendModelID}, true)
	answers := make(chan *httptest.ResponseRecorder, 1)
	afterLendActivated = func() {
		afterLendActivated = nil
		answers <- grace.post("/lend/confirm/approve", "code", sixth.Code, "name", "sixth-mac", "accept_terms", termsSum())
	}
	t.Cleanup(func() { afterLendActivated = nil })
	if !l.enrolls(told.Token, proof) {
		t.Fatal("the fifth Mac does not enroll")
	}
	var w *httptest.ResponseRecorder
	select {
	case w = <-answers:
	default:
		t.Fatal("the sixth lend was never approved")
	}
	if strings.Contains(w.Body.String(), `"done":"Confirmed`) {
		st := l.pollLend(sixth.ID)
		t.Fatalf("a sixth Mac past the cap was told %s; it enrolls: %v", st.State, l.enrolls(st.Token, sixthProof))
	} else if !strings.Contains(refusalIn(w.Body.String()), "your cap") {
		t.Errorf("the sixth approval: %d %s", w.Code, refusalIn(w.Body.String()))
	}
	// What the Mac's lab lend reads on its next poll.
	if st := l.macReadsNow(sixth.ID); st.State != api.LendStateRefused || !strings.Contains(st.Message, "your cap") {
		t.Errorf("the sixth Mac sees %s %q, want refused at the cap", st.State, st.Message)
	}
}

// An enrollment the lab fails on its side is answered as the lab's
// failure, never as a refusal that has the person choose another name.
func TestAnEnrollmentTheLabFailsIsAnsweredAsTheLabsFailure(t *testing.T) {
	l, _, _, told, proof, _, _ := enrollingVolunteer(t, "unlucky-mac")
	afterLendActivated = func() {
		afterLendActivated = nil
		l.s.reports.Close() // reports.db fails the Mac's sign-in
	}
	t.Cleanup(func() { afterLendActivated = nil })
	b, _ := json.Marshal(api.EnrollRequest{Token: told.Token, ActivationKey: keyA, TermsSHA256: termsSum(), SignIn: proof})
	w := l.asMac("POST", "/api/agent/enroll", "", string(b))
	if w.Code != http.StatusInternalServerError || strings.Contains(w.Body.String(), "Name taken") {
		t.Errorf("the Mac is told %d %q", w.Code, strings.TrimSpace(w.Body.String()))
	}
}

// A Mac leaving with lab-agent uninstall cancels its own jobs, never those
// of the Mac that took its name while it was leaving.
func TestAMacLeavingCancelsNoJobOfTheMacThatTookItsName(t *testing.T) {
	l, _, grace, edith := lendFourLab(t)
	old, secret := grace.lent("shelf-mac")
	var job *api.Job
	beforeLeaveCancels = func() {
		beforeLeaveCancels = nil
		if err := l.s.endEnrollment(old, leaving{how: leftByMaintainer, by: Person{AccountID: maintainerID, Handle: "ravi"}}); err != nil {
			t.Errorf("ending the old Mac's enrollment: %v", err)
		}
		ediths, _ := edith.lent("shelf-mac")
		job = &api.Job{ID: "j-ediths", State: api.JobQueued, DeviceID: ediths.snapshot().ID, Spec: api.JobSpec{Device: "shelf-mac"}}
		if err := l.s.store.saveJob(job); err != nil {
			t.Error(err)
		}
	}
	t.Cleanup(func() { beforeLeaveCancels = nil })
	l.asMac("POST", "/api/agent/leave", secret, `{"reason":"lab-agent uninstall"}`)
	if beforeLeaveCancels != nil {
		t.Fatal("the old Mac's leave never came to its jobs")
	}
	if j, err := l.s.store.job("j-ediths"); err != nil || j.State != api.JobQueued {
		t.Errorf("the old Mac's leave cancelled the job of edith's Mac: %+v %v", j, err)
	}
}

// Taking a leave back (lab-agent uninstall stopping) brings a Volunteer's
// Mac back only under their cap: a Mac that took its place keeps it.
func TestALeaveTakenBackStaysUnderTheCap(t *testing.T) {
	l, _, grace, _ := lendFourLab(t)
	for i := 1; i <= 4; i++ {
		l.addMac(fmt.Sprintf("grace-%d", i), graceID)
	}
	leaving, secret := grace.lent("shelf-mac")
	if w := l.asMac("POST", "/api/agent/leave", secret, `{"reason":"lab-agent uninstall"}`); w.Code != http.StatusOK || leaving.snapshot().State != api.StateLeft {
		t.Fatalf("leave: %d %s", w.Code, w.Body)
	}
	grace.lent("fifth-mac") // the left Mac does not count: grace lends 5 again
	w := l.asMac("POST", "/api/agent/leave", secret, `{"reason":"uninstall stopped","undo":true}`)
	if w.Code == http.StatusOK || leaving.snapshot().State != api.StateLeft {
		t.Errorf("the leave was taken back past the cap: %d %s, %s now", w.Code, strings.TrimSpace(w.Body.String()), leaving.snapshot().State)
	}
	if n := l.count(`SELECT count(*) FROM devices WHERE json_extract(data, '$.volunteer_id') = ? AND json_extract(data, '$.state') != ?`, graceID, string(api.StateLeft)); n > 5 {
		t.Errorf("grace lends %d Macs, past her cap of 5", n)
	}
}

// A Join command for a Lab-owned Mac is refused for the name of a Mac
// enrolling now, before it is in the fleet: its first check-in would spend it.
func TestALabOwnedJoinCommandIsRefusedForTheNameOfAMacEnrollingNow(t *testing.T) {
	l, _, _, told, proof, _, _ := enrollingVolunteer(t, "busy-mac")
	answers := make(chan *httptest.ResponseRecorder, 1)
	afterLendActivated = func() {
		afterLendActivated = nil
		answers <- l.asMac("POST", "/api/enroll-tokens", "lab_adm_secret", `{"name":"busy-mac"}`)
	}
	t.Cleanup(func() { afterLendActivated = nil })
	if !l.enrolls(told.Token, proof) {
		t.Fatal("the lent Mac does not enroll")
	}
	if w := <-answers; w.Code != http.StatusConflict {
		t.Errorf("a Join command for busy-mac made while it enrolled: %d %s", w.Code, strings.TrimSpace(w.Body.String()))
	}
}

// macReadsNow is the lend session as lab lend reads it now, without
// waiting for it to change.
func (l *signInLab) macReadsNow(id string) (st api.LendStatus) {
	l.t.Helper()
	w := l.asMac("GET", "/api/lend/session?wait=0", id, "")
	body := w.Body.Bytes()
	if strings.HasPrefix(w.Header().Get("Content-Type"), heldType) {
		body = heldLast(l.t, w.Body.String()).Result
	}
	if w.Code != http.StatusOK || json.Unmarshal(body, &st) != nil {
		l.t.Fatalf("GET /api/lend/session: %d %s", w.Code, w.Body)
	}
	return st
}

// Of two raises of a cap at once, the higher stands: the one written last
// lowers nothing.
func TestOfTwoCapRaisesTheHigherStands(t *testing.T) {
	l, _, _, _ := lendFourLab(t)
	for _, macs := range []int{7, 6} {
		if _, err := l.s.store.setLendCap(graceID, macs); err != nil {
			t.Fatal(err)
		}
	}
	if got, err := l.s.store.lendCapOf(graceID); err != nil || got != 7 {
		t.Errorf("grace's cap is %d (%v), want 7", got, err)
	}
}

// A lend refused at the cap when it is saved ends the Mac's lend session
// as refused, whatever the page counted: here its Maintainer, with no cap,
// stopped being one meanwhile.
func TestALendRefusedAtTheCapWhenSavedIsRefusedToTheMac(t *testing.T) {
	l, _ := lendLab(t)
	l.t = t
	owner, ravi := l.signedIn(ownerID), l.signedIn(maintainerID)
	for i := 1; i <= 5; i++ {
		l.addMac(fmt.Sprintf("ravi-%d", i), maintainerID)
	}
	start, _ := l.startLend([]string{"apple," + lendModelID}, true)
	beforeJoinCommandStored = func() {
		beforeJoinCommandStored = nil
		owner.did(personPath(maintainerID, "maintainer/remove"), "sure", "yes")
	}
	t.Cleanup(func() { beforeJoinCommandStored = nil })
	w := ravi.post("/lend/confirm/approve", "code", start.Code, "name", "sixth-mac", "accept_terms", termsSum())
	if strings.Contains(w.Body.String(), `"done":"Confirmed`) {
		t.Fatalf("a sixth Mac was lent past the cap")
	}
	if st := l.macReadsNow(start.ID); st.State != api.LendStateRefused || !strings.Contains(st.Message, "your cap") {
		t.Errorf("the Mac sees %s %q, want refused at the cap (the browser: %d %s)", st.State, st.Message, w.Code, refusalIn(w.Body.String()))
	}
}

// An unused Join command counts toward the cap when a leave is taken back.
func TestALeaveTakenBackCountsTheUnusedJoinCommand(t *testing.T) {
	l, _, grace, _ := lendFourLab(t)
	for i := 1; i <= 4; i++ {
		l.addMac(fmt.Sprintf("grace-%d", i), graceID)
	}
	leaving, secret := grace.lent("shelf-mac")
	if w := l.asMac("POST", "/api/agent/leave", secret, `{"reason":"lab-agent uninstall"}`); w.Code != http.StatusOK {
		t.Fatalf("leave: %d %s", w.Code, w.Body)
	}
	_, token := grace.makeJoin("fifth-mac") // approved, not enrolled yet
	if w := l.asMac("POST", "/api/agent/leave", secret, `{"reason":"uninstall stopped","undo":true}`); w.Code == http.StatusOK || leaving.snapshot().State != api.StateLeft {
		t.Errorf("the leave was taken back with grace's unused Join command at her cap: %d %s", w.Code, strings.TrimSpace(w.Body.String()))
	}
	if w := l.enrollWith(token, "activation-key-of-fifth-mac-0123456789abcdef"); w.Code != http.StatusOK {
		t.Errorf("the approved fifth Mac does not enroll: %d %s", w.Code, w.Body)
	}
}
