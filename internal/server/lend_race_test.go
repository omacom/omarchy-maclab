package server

import (
	"crypto/ed25519"
	"crypto/rand"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/sshsig"
)

// cutters are signed in before a cut runs, so that a cut run beside a
// request makes no sign-in of its own: a Maintainer, and the Volunteer in
// another browser.
type cutters struct{ ravi, graceElsewhere *browser }

// lendCuts are the cuts that cancel a Volunteer's unused Join command for
// the Mac called mac while their approval of a lend is on its way. Each may
// run beside the request, so it fails the test without stopping it.
var lendCuts = map[string]func(l *signInLab, by cutters, mac string){
	"End all access by a Maintainer": func(l *signInLab, by cutters, _ string) {
		if w := by.ravi.post(personPath(graceID, "end-all-access"), "sure", "yes"); w.Code != http.StatusSeeOther {
			l.t.Errorf("End all access: %d %s", w.Code, refusalIn(w.Body.String()))
		}
	},
	"End all access by the Volunteer in another browser": func(l *signInLab, by cutters, _ string) {
		if w := by.graceElsewhere.form("/me/end-all-access", "sure", "yes"); w.Code != http.StatusSeeOther {
			l.t.Errorf("End all access: %d %s", w.Code, refusalIn(w.Body.String()))
		}
	},
	"a Block": func(l *signInLab, by cutters, _ string) {
		if w := by.ravi.post(personPath(graceID, "block"), "sure", "yes"); w.Code != http.StatusSeeOther {
			l.t.Errorf("Block: %d %s", w.Code, refusalIn(w.Body.String()))
		}
	},
	"a Maintainer revoking it by name": func(l *signInLab, _ cutters, mac string) {
		if w := l.asMac("DELETE", "/api/enroll-tokens/"+mac, "lab_adm_secret", ""); w.Code != http.StatusOK {
			l.t.Errorf("revoking the Join command for %s: %d %s", mac, w.Code, w.Body)
		}
	},
}

// lendingVolunteer is a lab where grace, with leave to lend, has a Mac
// waiting on `lab lend`, and those who cut are signed in.
func lendingVolunteer(t *testing.T) (*signInLab, *browser, cutters, api.LendStart, *api.SignInProof) {
	l, _ := lendLab(t)
	l.t = t
	ravi := l.signedIn(maintainerID)
	ravi.did("/people/mark", "handle", "grace", "as", "invite")
	grace := l.signedIn(graceID)
	by := cutters{ravi: ravi, graceElsewhere: l.signedIn(graceID)}
	start, proof := l.startLend([]string{"apple," + lendModelID}, true)
	return l, grace, by, start, proof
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

// enrolls reports whether the Mac enrolls with the line it was told, its
// Machine key's proof with it, as lab lend sends them.
func (l *signInLab) enrolls(token string, proof *api.SignInProof) bool {
	l.t.Helper()
	if l.lendProofs == nil {
		l.lendProofs = map[string]*api.SignInProof{}
	}
	l.lendProofs[token] = proof
	return l.enrollWith(token, keyA).Code == http.StatusOK
}

// cutBeside runs cut beside the request that is under way, and waits until
// its cancel of the Join command for mac is in. done closes when the cut has
// finished.
func cutBeside(t *testing.T, l *signInLab, cut func(), mac string) (done chan struct{}) {
	done = make(chan struct{})
	go func() {
		defer close(done)
		cut()
	}()
	for deadline := time.Now().Add(10 * time.Second); l.count(`SELECT count(*) FROM tokens WHERE name = ?`, mac) != 0; {
		if time.Now().After(deadline) {
			t.Errorf("the cut never cancelled the saved Join command")
			return done
		}
		time.Sleep(5 * time.Millisecond)
	}
	return done
}

func finished(t *testing.T, done chan struct{}) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("the cut never finished")
	}
}

// A Join command cancelled after its approval is saved and before the Mac is
// told is never told to the Mac: the Mac is told lending was cancelled, the
// Volunteer's browser says so, and no Mac enrolls.
func TestAJoinCommandCancelledBeforeTheMacIsToldIsNeverTold(t *testing.T) {
	for name, cut := range lendCuts {
		t.Run(name, func(t *testing.T) {
			l, grace, by, start, _ := lendingVolunteer(t)
			var done chan struct{}
			afterLendTokenSaved = func() {
				afterLendTokenSaved = nil
				done = cutBeside(t, l, func() { cut(l, by, "race-mac") }, "race-mac")
			}
			t.Cleanup(func() { afterLendTokenSaved = nil })
			w := grace.post("/lend/confirm/approve", "code", start.Code, "name", "race-mac", "accept_terms", termsSum())
			if done == nil {
				t.Fatalf("the approval saved no Join command: %d %s", w.Code, refusalIn(w.Body.String()))
			}
			finished(t, done)
			body := w.Body.String()
			if strings.Contains(body, `id="lend-done"`) || strings.Contains(body, "Confirmed for race-mac") {
				t.Errorf("the Volunteer is told lending was confirmed for a Join command that was cancelled: %d", w.Code)
			}
			if w.Code != http.StatusConflict || !strings.Contains(body, lendCancelledSentence) {
				t.Errorf("the Volunteer is not told lending was cancelled: %d", w.Code)
			}
			code, st := l.macSees(start.ID)
			if code != http.StatusOK || st.State != api.LendStateRefused || st.Token != "" || st.Message != lendCancelledForTheMac {
				t.Errorf("the Mac sees %d %s %q (a token: %t), want it told lending was cancelled", code, st.State, st.Message, st.Token != "")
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
			l, grace, by, start, proof := lendingVolunteer(t)
			w := grace.post("/lend/confirm/approve", "code", start.Code, "name", "told-mac", "accept_terms", termsSum())
			if !strings.Contains(w.Body.String(), `id="lend-done"`) {
				t.Fatalf("the approval: %d %s", w.Code, refusalIn(w.Body.String()))
			}
			told := l.pollLend(start.ID)
			if told.State != api.LendStateApproved || told.Token == "" {
				t.Fatalf("the Mac was told %s", told.State)
			}
			cut(l, by, "told-mac")
			if code, st := l.macSees(start.ID); code != http.StatusNotFound {
				t.Errorf("after the cut the Mac sees %d %s, want no lend session", code, st.State)
			}
			if l.enrolls(told.Token, proof) {
				t.Errorf("the Join command the Mac was told enrolls it after the cut")
			}
		})
	}
}

// The line a Mac is told enrolls it, with its Machine key's proof: the
// enrollments above are refused for the cut, not for a missing proof.
func TestTheLineAMacIsToldEnrollsItWithNoCut(t *testing.T) {
	l, grace, _, start, proof := lendingVolunteer(t)
	if w := grace.post("/lend/confirm/approve", "code", start.Code, "name", "kept-mac", "accept_terms", termsSum()); !strings.Contains(w.Body.String(), `id="lend-done"`) {
		t.Fatalf("the approval: %d %s", w.Code, refusalIn(w.Body.String()))
	}
	if told := l.pollLend(start.ID); !l.enrolls(told.Token, proof) {
		t.Errorf("the line the Mac was told does not enroll it")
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
			l, grace, by, start, _ := lendingVolunteer(t)
			var done chan struct{}
			beforeLendTold = func() {
				beforeLendTold = nil
				done = cutBeside(t, l, func() { cut(l, by, "racing-mac") }, "racing-mac")
				// The cut's drop of the lend session, if it does not wait for
				// the telling; this wait can only hide a drop that comes too
				// early, never fail a cut that waits.
				select {
				case <-done:
				case <-time.After(time.Second):
				}
			}
			t.Cleanup(func() { beforeLendTold = nil })
			w := grace.post("/lend/confirm/approve", "code", start.Code, "name", "racing-mac", "accept_terms", termsSum())
			if done == nil {
				t.Fatalf("the approval never came to tell the Mac: %d %s", w.Code, refusalIn(w.Body.String()))
			}
			if !strings.Contains(w.Body.String(), `id="lend-done"`) {
				t.Errorf("the Volunteer is not told lending was confirmed: %d", w.Code)
			}
			finished(t, done)
			if code, st := l.macSees(start.ID); code != http.StatusNotFound {
				t.Errorf("after the cut the Mac sees %d %s, want no lend session", code, st.State)
			}
			if l.s.dev("racing-mac") != nil {
				t.Errorf("a Mac called racing-mac is in the lab")
			}
		})
	}
}

// Forgetting the person a Mac was signed in as takes back the Join command
// of another Volunteer's lend that replaces that sign-in, and ends its lend
// session: the Mac told Approved finds none at its next poll.
func TestForgettingTheReplacedSignInEndsTheLendSessionThatReplacesIt(t *testing.T) {
	l, _ := lendLab(t)
	owner, ravi := l.signedIn(ownerID), l.signedIn(maintainerID)
	ravi.did("/people/mark", "handle", "edith", "as", "m-team")
	ravi.did("/people/mark", "handle", "grace", "as", "invite")
	edith := l.signedIn(edithID)
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pubStr := sshsig.PublicKey(pub)
	machineID, err := l.s.macSignIns.MachineIDOf(pubStr)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := l.s.macSignIns.SignInMachine(machineID, graceID, "grace"); err != nil {
		t.Fatal(err)
	}
	start, proof := l.startLendWithKey([]string{"apple," + lendModelID}, true, priv, pubStr)
	page := edith.post("/lend/confirm", "code", start.Code).Body.String()
	acct := regexp.MustCompile(`name="replace_account_id" value="([0-9]+)"`).FindStringSubmatch(page)
	at := regexp.MustCompile(`name="replace_signed_at" value="([0-9]+)"`).FindStringSubmatch(page)
	if acct == nil || at == nil {
		t.Fatalf("the confirm page asks for no replacement:\n%s", refusalIn(page))
	}
	if w := edith.post("/lend/confirm/approve", "code", start.Code, "name", "replacing-mac", "accept_terms", termsSum(),
		"replace_signin", "yes", "replace_account_id", acct[1], "replace_signed_at", at[1]); !strings.Contains(w.Body.String(), `id="lend-done"`) {
		t.Fatalf("the approval: %d %s", w.Code, refusalIn(w.Body.String()))
	}
	told := l.pollLend(start.ID)
	if told.State != api.LendStateApproved {
		t.Fatalf("the Mac was told %s", told.State)
	}
	owner.did(personPath(graceID, "forget"), "sure", "yes")
	if code, st := l.macSees(start.ID); code != http.StatusNotFound {
		t.Errorf("after the forgetting the Mac sees %d %s, want no lend session", code, st.State)
	}
	if l.enrolls(told.Token, proof) {
		t.Errorf("the Join command the forgetting took back enrolls the Mac")
	}
}

// A Volunteer's Join command is not saved for the name of a Mac that enrolled
// after the name was checked, and before its first check-in: that check-in
// spends the tokens of its name, which would take the command after its Mac
// was told.
func TestALendIsNotSavedForTheNameOfAMacEnrolledMeanwhile(t *testing.T) {
	l, grace, _, start, _ := lendingVolunteer(t)
	// Enrolled in labd.db, and not yet in labd's own list of Macs.
	if _, err := l.s.store.db.Exec(`INSERT INTO devices(id, name, secret_hash, data) VALUES('d-meanwhile', 'taken-mac', 'x', '{}')`); err != nil {
		t.Fatal(err)
	}
	w := grace.post("/lend/confirm/approve", "code", start.Code, "name", "taken-mac", "accept_terms", termsSum())
	if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "A Mac called taken-mac is in the lab already") {
		t.Errorf("a lend for the name of a Mac enrolled meanwhile: %d %s", w.Code, refusalIn(w.Body.String()))
	}
	if n := l.count(`SELECT count(*) FROM tokens WHERE name = 'taken-mac'`); n != 0 {
		t.Errorf("%d Join commands saved for taken-mac", n)
	}
}
