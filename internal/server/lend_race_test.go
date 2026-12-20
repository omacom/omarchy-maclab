package server

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// lendCuts are the cuts that cancel a Volunteer's unused Join command for
// the Mac called mac while their approval of a lend is on its way.
var lendCuts = map[string]func(l *signInLab, mac string){
	"End all access by a Maintainer": func(l *signInLab, _ string) {
		l.signedIn(maintainerID).did(personPath(graceID, "end-all-access"), "sure", "yes")
	},
	"End all access by the Volunteer in another browser": func(l *signInLab, _ string) {
		if w := l.signedIn(graceID).form("/me/end-all-access", "sure", "yes"); w.Code != http.StatusSeeOther {
			l.t.Errorf("End all access: %d %s", w.Code, w.Body)
		}
	},
	"a Block": func(l *signInLab, _ string) {
		l.signedIn(maintainerID).did(personPath(graceID, "block"), "sure", "yes")
	},
	"a Maintainer revoking it by name": func(l *signInLab, mac string) {
		if w := l.asMac("DELETE", "/api/enroll-tokens/"+mac, "lab_adm_secret", ""); w.Code != http.StatusOK {
			l.t.Errorf("revoking the Join command for %s: %d %s", mac, w.Code, w.Body)
		}
	},
}

// lendingVolunteer is a lab where grace, with leave to lend, has a Mac
// waiting on `lab lend`.
func lendingVolunteer(t *testing.T) (*signInLab, *browser, api.LendStart) {
	l, _ := lendLab(t)
	l.t = t
	l.signedIn(maintainerID).did("/people/mark", "handle", "grace", "as", "invite")
	grace := l.signedIn(graceID)
	start, _ := l.startLend([]string{"apple," + lendModelID}, true)
	return l, grace, start
}

// macSees is what the Mac's next poll of its lend session says, as lab lend
// reads it: the session's state, or that there is none.
func (l *signInLab) macSees(id string) (status int, st api.LendStatus) {
	l.t.Helper()
	w := l.asMac("GET", "/api/lend/session?wait=0", id, "")
	if w.Code == http.StatusOK {
		st = l.pollLend(id)
	}
	return w.Code, st
}

// A Join command cancelled after its approval is saved and before the Mac is
// told is never told to the Mac: the Mac is told lending was cancelled, the
// Volunteer's browser says so, and no Mac enrolls.
func TestAJoinCommandCancelledBeforeTheMacIsToldIsNeverTold(t *testing.T) {
	for name, cut := range lendCuts {
		t.Run(name, func(t *testing.T) {
			l, grace, start := lendingVolunteer(t)
			cutDone := make(chan struct{})
			afterLendTokenSaved = func() {
				afterLendTokenSaved = nil
				go func() {
					defer close(cutDone)
					cut(l, "race-mac")
				}()
				// The cut's cancel is in once the saved Join command is gone.
				for deadline := time.Now().Add(10 * time.Second); l.count(`SELECT count(*) FROM tokens WHERE name = 'race-mac'`) != 0; {
					if time.Now().After(deadline) {
						t.Errorf("the cut never cancelled the saved Join command")
						return
					}
					time.Sleep(5 * time.Millisecond)
				}
			}
			t.Cleanup(func() { afterLendTokenSaved = nil })
			w := grace.post("/lend/confirm/approve", "code", start.Code, "name", "race-mac", "accept_terms", termsSum())
			select {
			case <-cutDone:
			case <-time.After(10 * time.Second):
				t.Fatal("the cut never finished")
			}
			body := w.Body.String()
			if strings.Contains(body, `id="lend-done"`) || strings.Contains(body, "Confirmed for race-mac") {
				t.Errorf("the Volunteer is told lending was confirmed for a Join command that was cancelled: %d", w.Code)
			}
			if !strings.Contains(body, lendCancelledSentence) {
				t.Errorf("the Volunteer is not told lending was cancelled: %d", w.Code)
			}
			code, st := l.macSees(start.ID)
			if code != http.StatusOK || st.State != api.LendStateRefused || st.Token != "" || st.Message != lendCancelledForTheMac {
				t.Errorf("the Mac sees %d %s %q (a token: %t), want it told lending was cancelled", code, st.State, st.Message, st.Token != "")
			}
			if st.Token != "" {
				if w := l.enrollWith(st.Token, keyA); w.Code == http.StatusOK {
					t.Errorf("the cancelled Join command enrolls a Mac")
				}
			}
			if l.s.dev("race-mac") != nil {
				t.Errorf("a Mac called race-mac is in the lab")
			}
		})
	}
}

// A cut after the Mac is told cancels the Join command and ends the lend
// session: the Mac's next poll finds none, and the line it was told enrolls
// nothing.
func TestACutAfterTheMacIsToldEndsItsLendSession(t *testing.T) {
	for name, cut := range lendCuts {
		t.Run(name, func(t *testing.T) {
			l, grace, start := lendingVolunteer(t)
			w := grace.post("/lend/confirm/approve", "code", start.Code, "name", "told-mac", "accept_terms", termsSum())
			if !strings.Contains(w.Body.String(), `id="lend-done"`) {
				t.Fatalf("the approval: %d %s", w.Code, refusalIn(w.Body.String()))
			}
			told := l.pollLend(start.ID)
			if told.State != api.LendStateApproved || told.Token == "" {
				t.Fatalf("the Mac was told %+v", told)
			}
			cut(l, "told-mac")
			if code, st := l.macSees(start.ID); code != http.StatusNotFound {
				t.Errorf("after the cut the Mac sees %d %s, want no lend session", code, st.State)
			}
			if w := l.enrollWith(told.Token, keyA); w.Code == http.StatusOK {
				t.Errorf("the Join command the Mac was told enrolls it after the cut")
			}
		})
	}
}

// A cut that cancels the Join command after the approval found it waiting,
// as the approval tells the Mac, is a cut after the telling: the Volunteer
// is told lending was confirmed and the Mac is told Approved, and then the
// lend session ends, so the Mac's next poll finds none and the line it was
// told enrolls nothing. The cut waits for the telling to drop the session;
// a drop before it would leave the Mac told Approved at every poll.
func TestACutAsTheMacIsToldEndsItsLendSessionAfterTheTelling(t *testing.T) {
	for _, name := range []string{"End all access by a Maintainer", "a Maintainer revoking it by name"} {
		cut := lendCuts[name]
		t.Run(name, func(t *testing.T) {
			l, grace, start := lendingVolunteer(t)
			cutDone := make(chan struct{})
			beforeLendTold = func() {
				beforeLendTold = nil
				go func() {
					defer close(cutDone)
					cut(l, "racing-mac")
				}()
				for deadline := time.Now().Add(10 * time.Second); l.count(`SELECT count(*) FROM tokens WHERE name = 'racing-mac'`) != 0; {
					if time.Now().After(deadline) {
						t.Errorf("the cut never cancelled the saved Join command")
						return
					}
					time.Sleep(5 * time.Millisecond)
				}
				// The cut's drop of the lend session, if it does not wait.
				select {
				case <-cutDone:
				case <-time.After(time.Second):
				}
			}
			t.Cleanup(func() { beforeLendTold = nil })
			w := grace.post("/lend/confirm/approve", "code", start.Code, "name", "racing-mac", "accept_terms", termsSum())
			if !strings.Contains(w.Body.String(), `id="lend-done"`) {
				t.Errorf("the Volunteer is not told lending was confirmed: %d", w.Code)
			}
			select {
			case <-cutDone:
			case <-time.After(10 * time.Second):
				t.Fatal("the cut never finished")
			}
			if code, st := l.macSees(start.ID); code != http.StatusNotFound {
				t.Errorf("after the cut the Mac sees %d %s, want no lend session", code, st.State)
			}
			if l.s.dev("racing-mac") != nil {
				t.Errorf("a Mac called racing-mac is in the lab")
			}
		})
	}
}
