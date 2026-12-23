package server

import (
	"crypto/ed25519"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/reports"
)

// `lab sign-in <mac>` approved in the lab's web: the person signed in there
// sees which Mac and which account, and approves once, under their Web pass.

// webSignInLab is publishLab that takes Web passes signed with its key.
func webSignInLab(t *testing.T) (*signInLab, ed25519.PrivateKey) {
	t.Helper()
	key := newKey(t)
	file := filepath.Join(t.TempDir(), "web-pass.pub")
	writeKeys(t, file, key)
	return publishLab(t, func(c *Config) { c.WebPassKeys = file }), key
}

// readSignIn is what the web reads of a sign-in, as account.
func readSignIn(l *signInLab, key ed25519.PrivateKey, account int64, id string) (int, pendingLabSignIn, string) {
	l.t.Helper()
	w := l.withPass(key, account, "GET", "/api/sign-in/mac/"+id, "")
	var got pendingLabSignIn
	json.Unmarshal(w.Body.Bytes(), &got)
	return w.Code, got, w.Body.String()
}

// approveSignIn is the web approving a sign-in, as account.
func approveSignIn(l *signInLab, key ed25519.PrivateKey, account int64, id string) (int, api.MacSignIn, string) {
	l.t.Helper()
	w := l.withPass(key, account, "POST", "/api/sign-in/mac/"+id+"/approve", "")
	var got api.MacSignIn
	json.Unmarshal(w.Body.Bytes(), &got)
	return w.Code, got, w.Body.String()
}

// The person who ran lab sign-in reads which Mac and which account, and
// approves once: the Mac signs the challenge and its handle is set as
// after GitHub's web flow, with the same People record and "Agents" lines.
// The address is no use afterwards, in the web or at labd's old step.
func TestASignedInPersonApprovesALabSignInInTheWeb(t *testing.T) {
	l, key := webSignInLab(t)
	ravi := l.lrMaintainer()
	l.signedIn(ownerID)
	v := l.lrMac("m2-max", "j416c", nil)
	ravi.mustLease("m2-max", "ravi@desk", 0)
	mac := l.answersSignIn(v, "m2-max")
	ravi.labToken()
	agents := l.toldAgents()
	l.s.seedMacHandles()

	ticket := ravi.mustStartSignIn("m2-max", true)
	code, pending, body := readSignIn(l, key, maintainerID, ticket.ID)
	if code != http.StatusOK || pending.Mac != "m2-max" || pending.Account != "ravi" || !pending.Replace || !pending.Expires.Equal(ticket.Expires) {
		t.Fatalf("the web read the sign-in: %d %s", code, body)
	}
	if n := len(mac.commands()); n != 0 {
		t.Errorf("reading the sign-in sent the Mac %d challenges", n)
	}
	code, done, body := approveSignIn(l, key, maintainerID, ticket.ID)
	if code != http.StatusOK || done.State != api.MacSignInDone || done.Handle != "ravi" || !done.Verified || done.Message != "m2-max is signed in as @ravi. Its runs are published as Verified runs." {
		t.Fatalf("the approval: %d %s", code, body)
	}
	if got := ravi.waitSignIn("m2-max", ticket); got.State != api.MacSignInDone || got.Handle != "ravi" {
		t.Errorf("lab sign-in heard %+v", got)
	}
	l.handleIs(v, "ravi", reports.HandleValidated)
	if cmds := mac.commands(); len(cmds) != 1 || cmds[0].Maintainer != "ravi" {
		t.Errorf("the challenges the Mac got: %+v", cmds)
	}
	if got := l.recordLines(1); len(got) != 1 || got[0] != "@ravi signed m2-max in from the lab, replacing its Mac handle @owner" {
		t.Errorf("the People record: %q", got)
	}
	if got := strings.Join(signInLines(agents), "\n"); got != "ravi signed m2-max in from the lab (its handle was owner)." {
		t.Errorf(`"Agents" was told %q`, got)
	}

	// Once approved, the address is no use.
	const stale = "That lab sign-in address is stale or used. Run lab sign-in again."
	if code, _, body := approveSignIn(l, key, maintainerID, ticket.ID); code != http.StatusNotFound || !strings.Contains(body, stale) {
		t.Errorf("a second approval: %d %s", code, body)
	}
	if code, _, body := readSignIn(l, key, maintainerID, ticket.ID); code != http.StatusNotFound || !strings.Contains(body, stale) {
		t.Errorf("reading an approved sign-in: %d %s", code, body)
	}
	if w := l.browser().do("GET", strings.TrimPrefix(ticket.URL, labAddress), ""); w.Code != http.StatusNotFound {
		t.Errorf("labd's own step after the approval: %d %s", w.Code, w.Body)
	}
	if n := len(mac.commands()); n != 1 {
		t.Errorf("the Mac got %d challenges for one sign-in", n)
	}
}

// Only the account the command's Lab token belongs to approves, and only
// with a Web pass: someone else is refused and told why, and the sign-in
// still waits for its own person; a Lab token or labd's own browser session
// approves nothing.
func TestOnlyTheTokensOwnAccountApprovesALabSignIn(t *testing.T) {
	l, key := webSignInLab(t)
	ravi := l.lrMaintainer()
	grace := l.signedIn(graceID)
	l.lrMember(edithID)
	v := l.lrMac("m2-max", "j416c", nil)
	ravi.mustLease("m2-max", "ravi@desk", 0)
	mac := l.answersSignIn(v, "m2-max")
	ticket := ravi.mustStartSignIn("m2-max", false)

	const other = "You are signed in as @edith, but lab sign-in was run as @ravi. Sign in as @ravi to approve it."
	if code, _, body := readSignIn(l, key, edithID, ticket.ID); code != http.StatusForbidden || !strings.Contains(body, other) {
		t.Errorf("another person read the sign-in: %d %s", code, body)
	}
	if code, _, body := approveSignIn(l, key, edithID, ticket.ID); code != http.StatusForbidden || !strings.Contains(body, other) {
		t.Errorf("another person approved the sign-in: %d %s", code, body)
	}
	const inTheWeb = "A lab sign-in is approved in the lab's web, signed in as the account that ran it: open the address lab sign-in gave."
	if w := ravi.asLab("POST", "/api/sign-in/mac/"+ticket.ID+"/approve", ""); w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), inTheWeb) {
		t.Errorf("a Lab token approved the sign-in: %d %s", w.Code, w.Body)
	}
	if w := grace.write("POST", "/api/sign-in/mac/"+ticket.ID+"/approve", ""); w.Code < 400 {
		t.Errorf("labd's own browser session approved the sign-in: %d %s", w.Code, w.Body)
	}
	if len(mac.commands()) != 0 || len(l.macSignIns(edithID)) != 0 || len(l.macSignIns(maintainerID)) != 0 {
		t.Fatal("a refused approval reached the Mac")
	}
	if code, got, body := approveSignIn(l, key, maintainerID, ticket.ID); code != http.StatusOK || got.State != api.MacSignInDone {
		t.Errorf("the approval of the account that ran it, after the refusals: %d %s", code, body)
	}
}

// An approval is refused once the sign-in no longer counts: past its ten
// minutes, its Lab token revoked, or its person's role changed since the
// command began. A Volunteer's Mac asks no Lease of its Volunteer.
func TestALabSignInApprovalIsRefusedOnceTheSignInNoLongerCounts(t *testing.T) {
	l, key := webSignInLab(t)
	ravi := l.lrMaintainer()
	grace := l.signedIn(graceID)
	v := l.lrMac("m2-max", "j416c", nil)
	lent := l.lrMac("vol-air", "j313", func(d *api.Device) {
		lrVolunteers(api.AccessQualification, time.Time{})(d)
		d.VolunteerID = graceID
	})
	mac := l.answersSignIn(v, "m2-max")
	lentMac := l.answersSignIn(lent, "vol-air")
	ravi.mustLease("m2-max", "ravi@desk", 0)

	ticket := ravi.mustStartSignIn("m2-max", true)
	l.clock.Advance(stateTTL + time.Second)
	if code, _, body := approveSignIn(l, key, maintainerID, ticket.ID); code != http.StatusNotFound || !strings.Contains(body, "stale or used") {
		t.Errorf("an expired sign-in: %d %s", code, body)
	}
	// The Macs check in again on the clock moved on.
	for _, d := range []*dev{v, lent} {
		l.backOnline(d)
	}
	ravi.mustLease("m2-max", "ravi@desk", 0)

	ticket = ravi.mustStartSignIn("m2-max", true)
	if w := ravi.form(fmt.Sprintf("/me/tokens/%d/revoke", l.tokenID(maintainerID, "laptop")), "sure", "yes"); w.Code != http.StatusOK {
		t.Fatalf("revoke: %d %s", w.Code, w.Body)
	}
	if code, _, body := approveSignIn(l, key, maintainerID, ticket.ID); code != http.StatusConflict || !strings.Contains(body, "the Lab token that asked was revoked while its request was on the way, and what it sent was not done. Nothing was changed.") {
		t.Errorf("a sign-in whose Lab token was revoked: %d %s", code, body)
	}
	if len(mac.commands()) != 0 {
		t.Error("a sign-in whose Lab token was revoked reached the Mac")
	}

	ticket = grace.mustStartSignIn("vol-air", false)
	ravi.did("/people/mark", "handle", "grace", "as", "m-team")
	if code, _, body := approveSignIn(l, key, graceID, ticket.ID); code != http.StatusConflict || !strings.Contains(body, "@grace's role in the lab changed while the request was on the way, and what it sent was not done. Nothing was changed.") {
		t.Errorf("a sign-in whose person's role changed: %d %s", code, body)
	}
	if len(lentMac.commands()) != 0 {
		t.Error("a sign-in whose person's role changed reached the Mac")
	}

	delete(labTokens, grace)
	ticket = grace.mustStartSignIn("vol-air", false)
	if code, got, body := approveSignIn(l, key, graceID, ticket.ID); code != http.StatusOK || got.State != api.MacSignInDone || got.Handle != "grace" {
		t.Errorf("the Volunteer's approval, with no Lease: %d %s", code, body)
	}
	// grace is on the M team now: her Mac's challenge still says only that
	// its Volunteer asked.
	if cmds := lentMac.commands(); len(cmds) != 1 || cmds[0].VolunteerLogin != "grace" || cmds[0].Maintainer != "" {
		t.Errorf("the challenge the Volunteer's Mac got: %+v", cmds)
	}
}

// backOnline waits until v counts as alive on labd's clock: its agent
// checks in every few milliseconds.
func (l *signInLab) backOnline(v *dev) {
	l.t.Helper()
	for give := time.Now().Add(5 * time.Second); ; time.Sleep(2 * time.Millisecond) {
		v.mu.Lock()
		alive := v.aliveLocked()
		v.mu.Unlock()
		if alive {
			return
		}
		if time.Now().After(give) {
			l.t.Fatalf("%s did not check in again", v.snapshot().Name)
		}
	}
}

// An approval that fails says so in the form the web can act on: a person
// Blocked, or a session cut, while the Mac answered is the Web pass's
// refusal; a Mac that does not answer is labd not reaching it.
func TestAFailedApprovalAnswersAsTheWebCanActOnIt(t *testing.T) {
	old := labSignInWait
	labSignInWait = 300 * time.Millisecond
	t.Cleanup(func() { labSignInWait = old })
	l, key := webSignInLab(t)
	ravi := l.lrMaintainer()
	owner := l.signedIn(ownerID)
	v := l.lrMac("m2-max", "j416c", nil)
	mac := l.answersSignIn(v, "m2-max")
	ravi.mustLease("m2-max", "ravi@desk", 0)

	mac.mu.Lock()
	mac.quiet = true
	mac.mu.Unlock()
	ticket := ravi.mustStartSignIn("m2-max", true)
	if code, _, body := approveSignIn(l, key, maintainerID, ticket.ID); code != http.StatusServiceUnavailable || !strings.Contains(body, "m2-max did not answer within 300ms") {
		t.Errorf("an approval the Mac never answered: %d %s", code, body)
	}

	labSignInWait = old
	mac.mu.Lock()
	mac.quiet, mac.first = false, func() { owner.did(personPath(maintainerID, "block"), "reason", "", "sure", "yes") }
	mac.mu.Unlock()
	ticket = ravi.mustStartSignIn("m2-max", true)
	w := l.withPass(key, maintainerID, "POST", "/api/sign-in/mac/"+ticket.ID+"/approve", "")
	if w.Code != http.StatusForbidden || w.Header().Get(passRefusedHeader) != string(passBlocked) || w.Body.String() != blockedSentence+"\n" {
		t.Errorf("an approval whose person was Blocked meanwhile: %d %q %s", w.Code, w.Header().Get(passRefusedHeader), w.Body)
	}
	if len(l.macSignIns(maintainerID)) != 0 {
		t.Error("a person Blocked meanwhile signed the Mac in")
	}
}

func TestOnlyThePersonWhoStartedALabSignInCanReadItsResult(t *testing.T) {
	l, key := webSignInLab(t)
	ravi := l.lrMaintainer()
	owner := l.signedIn(ownerID)
	v := l.lrMac("m2-max", "j416c", nil)
	ravi.mustLease("m2-max", "ravi", 0)
	l.answersSignIn(v, "m2-max")
	ticket := ravi.mustStartSignIn("m2-max", true)
	if code, result, _ := approveSignIn(l, key, maintainerID, ticket.ID); code != http.StatusOK || result.State != api.MacSignInDone {
		t.Fatalf("approval status %d", code)
	}
	if got := ravi.waitSignIn("m2-max", ticket); got.State != api.MacSignInDone {
		t.Fatal("caller did not receive the result")
	}
	if w := owner.asLab("GET", "/api/devices/m2-max/sign-in/"+ticket.ID+"?wait=1", ""); w.Code != http.StatusNotFound || strings.Contains(w.Body.String(), "ravi") {
		t.Errorf("another account reading the result: %d", w.Code)
	}
}
