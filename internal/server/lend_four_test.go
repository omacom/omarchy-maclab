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
		if w := grace.post("/my-macs/shelf-mac/leave", "sure", "yes"); w.Code != http.StatusSeeOther {
			t.Errorf("Leave: %d %s", w.Code, refusalIn(w.Body.String()))
		}
		edithsMac, _ = edith.lent("shelf-mac")
		m := l.s.macOS()
		m.mu.Lock()
		m.st.Runs["shelf-mac"] = &api.MacOSRun{ID: "r-ediths", Mac: "shelf-mac", State: api.MacOSStarted}
		m.mu.Unlock()
	}
	t.Cleanup(func() { beforeMacOSNotTaken = nil })
	old.heartbeat(api.Checkin{BootID: "boot-2"})
	if l.s.dev("shelf-mac") != edithsMac {
		t.Fatal("edith's Mac is not shelf-mac")
	}
	if r := l.s.macOS().run("shelf-mac"); r == nil || r.State != api.MacOSStarted {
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
	if strings.Contains(w.Body.String(), `id="lend-done"`) {
		st := l.pollLend(sixth.ID)
		t.Errorf("a sixth Mac past the cap was told %s; it enrolls: %v", st.State, l.enrolls(st.Token, sixthProof))
	} else if !strings.Contains(refusalIn(w.Body.String()), "your cap") {
		t.Errorf("the sixth approval: %d %s", w.Code, refusalIn(w.Body.String()))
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
