package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// Lending a Mac and changed terms as JSON, for the lab's web (ticket 138):
// the pages' rules, who has leave to lend, the cap of five, and the
// acceptance recorded as the forms record it, under a Web pass alone.

func decoded[T any](t *testing.T, what string, a passAnswer) T {
	t.Helper()
	var v T
	if a.status != http.StatusOK || json.Unmarshal([]byte(a.body), &v) != nil {
		t.Fatalf("%s: %d %s", what, a.status, noSecrets(a.body))
	}
	return v
}

// A person without leave sends a Request to lend, withdraws it and sends it
// again; their code from `lab lend` opens that request; a Maintainer
// approves it; their next code opens the Mac, which they lend under a name,
// accepting the terms by their sha256; and the Mac joins with the Join
// command the waiting `lab lend` got. Another code is cancelled. No page is
// asked on the way.
func TestARequestToLendAndItsConfirmationWorkEndToEndAsJSON(t *testing.T) {
	wl := newWebLending(t)
	petra := wl.fw.signedInAtWeb(petraID, petraHandle)

	terms := decoded[termsShown](t, "the terms, signed out", wl.web("GET", "/api/terms", "", ""))
	if terms.SHA256 != termsSum() || terms.Body == "" || !strings.Contains(terms.Body, terms.Line) || terms.Date == "" {
		t.Errorf("the terms: %+v", terms)
	}
	out := decoded[lendPage](t, "Lend a Mac, signed out", wl.web("GET", "/api/lend", "", ""))
	if out.SignedIn || out.Leave || out.Terms != terms || !strings.HasSuffix(out.InstallURL, "/install/lab") || out.Models == nil || len(out.Models) != 0 {
		t.Errorf("Lend a Mac, signed out: %+v", out)
	}
	page := decoded[lendPage](t, "Lend a Mac", wl.fw.json(petra, "GET", "/api/lend", ""))
	if !page.SignedIn || page.Leave || page.Waiting != nil || page.Declined != nil || len(page.Models) == 0 {
		t.Errorf("Lend a Mac without leave: %+v", page)
	}

	request := `{"model":"` + lendModelID + `","note":"a Mac on the desk"}`
	wantSaid(t, "a Request to lend of no model", wl.fw.json(petra, "POST", "/api/lend/request", `{"model":"nope"}`), "422 Choose the Mac's model from the list.")
	wantSaid(t, "a Request to lend", wl.fw.json(petra, "POST", "/api/lend/request", request), `200 {"done":true}`)
	wantSaid(t, "a second Request to lend", wl.fw.json(petra, "POST", "/api/lend/request", request), "409 Your Request to lend is waiting already.")
	if page := decoded[lendPage](t, "Lend a Mac", wl.fw.json(petra, "GET", "/api/lend", "")); page.Waiting == nil || page.Waiting.Model == "" {
		t.Errorf("the waiting request: %+v", page.Waiting)
	}
	wantSaid(t, "Withdraw, asked", wl.fw.json(petra, "POST", "/api/lend/request/withdraw", "{}"), `200 {"confirm":"Withdraw: your Request to lend is taken back"}`)
	wantSaid(t, "Withdraw, confirmed", wl.fw.json(petra, "POST", "/api/lend/request/withdraw", `{"confirm":true}`), `200 {"done":true}`)
	if page := decoded[lendPage](t, "Lend a Mac", wl.fw.json(petra, "GET", "/api/lend", "")); page.Waiting != nil {
		t.Errorf("a withdrawn request still waits: %+v", page.Waiting)
	}
	wantSaid(t, "Withdraw with none waiting", wl.fw.json(petra, "POST", "/api/lend/request/withdraw", `{"confirm":true}`), "409 No Request to lend of yours is waiting.")
	wantSaid(t, "a Request to lend again", wl.fw.json(petra, "POST", "/api/lend/request", request), `200 {"done":true}`)

	// A code without leave opens the request, and the terminal is told.
	opened := decoded[lendConfirmOpened](t, "the confirmation", wl.fw.json(petra, "GET", "/api/lend/confirm", ""))
	if opened.Terms != terms || opened.Preview || opened.Handle != petraHandle || opened.Address != out.Address || opened.Address == "" {
		t.Errorf("the confirmation before a code: %+v", opened)
	}
	start, _ := wl.startLend([]string{"apple," + lendModelID}, true)
	first := decoded[lendAskFirst](t, "a code without leave", wl.fw.json(petra, "POST", "/api/lend/confirm", `{"code":"`+start.Code+`"}`))
	if first.Request.ModelID != lendModelID || first.Request.Waiting == nil || first.Request.Declined != nil {
		t.Errorf("a code without leave: %+v", first)
	}
	if st := wl.pollLend(start.ID); st.State != api.LendStateRequestNeeded {
		t.Errorf("the terminal, without leave: %+v", st)
	}

	// With leave, a code opens the Mac.
	wantSaid(t, "the approval", wl.fw.json(wl.ravi, "POST", fmt.Sprintf("/api/people/%d/request/approve", petraID), ""), `200 {"done":true}`)
	if page := decoded[lendPage](t, "Lend a Mac", wl.fw.json(petra, "GET", "/api/lend", "")); !page.Leave || page.Lends != 0 || page.Cap != lendCap || page.AtCap {
		t.Errorf("Lend a Mac with leave: %+v", page)
	}
	start, proof := wl.startLend([]string{"apple," + lendModelID}, true)
	code := `"code":"` + start.Code + `"`
	toLend := decoded[lendToConfirm](t, "a code with leave", wl.fw.json(petra, "POST", "/api/lend/confirm", "{"+code+"}"))
	if toLend.Lend.ModelID != lendModelID || toLend.Lend.Name == "" || toLend.Lend.Code == "" || toLend.Lend.ReplacingHandle != "" {
		t.Errorf("a code with leave: %+v", toLend)
	}
	wantSaid(t, "an approval without the terms", wl.fw.json(petra, "POST", "/api/lend/confirm/approve", "{"+code+`,"name":"petra-air","accept_terms":"nope"}`),
		"422 Confirm that this is a Test machine and accept the terms first.")
	wantSaid(t, "the approval", wl.fw.json(petra, "POST", "/api/lend/confirm/approve", "{"+code+`,"name":"petra-air","accept_terms":"`+termsSum()+`"}`),
		`200 {"done":"Confirmed for petra-air. Return to your terminal to enter your sudo password and finish setup.","my_macs":true}`)
	st := wl.pollLend(start.ID)
	if st.State != api.LendStateApproved || st.Token == "" || st.Name != "petra-air" || st.TermsSHA256 != termsSum() || st.Handle != petraHandle {
		t.Fatalf("the terminal, approved: %+v", st)
	}
	if wl.lendProofs == nil {
		wl.lendProofs = map[string]*api.SignInProof{}
	}
	wl.lendProofs[st.Token] = proof
	if w := wl.enrollWith(st.Token, keyA); w.Code != http.StatusOK {
		t.Fatalf("the Mac joins: %d %s", w.Code, w.Body)
	}
	if v := wl.s.dev("petra-air"); v == nil || v.snapshot().VolunteerID != petraID || v.snapshot().TermsSHA256 != termsSum() {
		t.Fatalf("the Mac that joined: %+v", v)
	}
	if page := decoded[lendPage](t, "Lend a Mac", wl.fw.json(petra, "GET", "/api/lend", "")); page.Lends != 1 {
		t.Errorf("Lend a Mac once lent: %+v", page)
	}

	// Leave lost between a code and its approval refuses the approval.
	start, _ = wl.startLend([]string{"apple," + lendModelID}, true)
	decoded[lendToConfirm](t, "a code with leave", wl.fw.json(petra, "POST", "/api/lend/confirm", `{"code":"`+start.Code+`"}`))
	if err := wl.s.store.setMark(petraID, "leave_to_lend", false); err != nil {
		t.Fatal(err)
	}
	wantSaid(t, "an approval once leave was lost", wl.fw.json(petra, "POST", "/api/lend/confirm/approve", `{"code":"`+start.Code+`","name":"petra-two","accept_terms":"`+termsSum()+`"}`),
		"403 Lending a Mac needs leave from a Maintainer first: send a Request to lend.")
	if wl.unusedJoinCommands("petra-two") != 0 {
		t.Error("a Join command was stored once leave was lost")
	}
	if err := wl.s.store.setMark(petraID, "leave_to_lend", true); err != nil {
		t.Fatal(err)
	}

	// Another code is cancelled, and a code no session has is refused.
	start, _ = wl.startLend([]string{"apple," + lendModelID}, true)
	wantSaid(t, "the cancelling", wl.fw.json(petra, "POST", "/api/lend/confirm/cancel", `{"code":"`+start.Code+`"}`),
		`200 {"done":"Cancelled. Nothing was changed on the Mac.","my_macs":false}`)
	if st := wl.pollLend(start.ID); st.State != api.LendStateRefused || st.Token != "" {
		t.Errorf("the terminal, cancelled: %+v", st)
	}
	wantSaid(t, "a code no session has", wl.fw.json(petra, "POST", "/api/lend/confirm", `{"code":"ZZZZ-9999"}`), "422 That code is unknown, expired or already used. Run lab lend again.")

	// A Lab token reaches none of it.
	_, secret := wl.madeToken(petra, "laptop", "90")
	for _, call := range [][2]string{{"GET", "/api/lend/confirm"}, {"POST", "/api/lend/request"}, {"POST", "/api/lend/confirm"}, {"POST", "/api/lend/confirm/approve"}, {"POST", "/api/my-macs/accept-terms"}} {
		if a := wl.withLabToken(secret, call[0], call[1]); a.status != http.StatusForbidden {
			t.Errorf("%s %s with a Lab token: %d %s", call[0], call[1], a.status, a.body)
		}
	}
}

// The cap of five holds as on the page: a person who lends five Macs is
// refused another, and the waiting `lab lend` is told, until a Maintainer
// raises their cap.
func TestTheCapOfFiveHoldsForLendingAsJSON(t *testing.T) {
	wl := newWebLending(t)
	for i := range lendCap {
		wl.lrMac(fmt.Sprintf("lena-%d", i), lendModelID, func(d *api.Device) {
			lrVolunteers(api.AccessFull, wl.s.now().Add(24*time.Hour))(d)
			d.VolunteerID = webLenderID
		})
	}
	if page := decoded[lendPage](t, "Lend a Mac", wl.fw.json(wl.lena, "GET", "/api/lend", "")); page.Lends != lendCap || page.Cap != lendCap || !page.AtCap {
		t.Errorf("Lend a Mac at the cap: %+v", page)
	}
	start, _ := wl.startLend([]string{"apple," + lendModelID}, true)
	wantSaid(t, "a code at the cap", wl.fw.json(wl.lena, "POST", "/api/lend/confirm", `{"code":"`+start.Code+`"}`),
		"409 You lend 5 Macs, which is your cap. One has to Leave first, or a Maintainer raises your cap.")
	if st := wl.pollLend(start.ID); st.State != api.LendStateRefused {
		t.Errorf("the terminal at the cap: %+v", st)
	}
	wantSaid(t, "the cap raised", wl.fw.json(wl.ravi, "POST", fmt.Sprintf("/api/people/%d/cap", webLenderID), `{"macs":6}`), `200 {"done":true}`)
	start, _ = wl.startLend([]string{"apple," + lendModelID}, true)
	decoded[lendToConfirm](t, "a code under the raised cap", wl.fw.json(wl.lena, "POST", "/api/lend/confirm", `{"code":"`+start.Code+`"}`))
}

// Accepting changed terms as JSON lifts the hold on all the Volunteer's
// Macs, and records it as the form on My Macs does: on each Mac's row the
// sha256 of the text and the time, the Mac's Volunteer being the person,
// and the same line of the Mac's record.
func TestAcceptingChangedTermsAsJSONLiftsTheHoldAsTheFormDoes(t *testing.T) {
	key := newKey(t)
	keyFile := filepath.Join(shortDir(t), "web-pass.pub")
	writeKeys(t, keyFile, key)
	l := myMacsLab(t, func(c *Config) { c.WebPassKeys = keyFile })
	l.lrMember(graceID)
	grace, edith := l.signedIn(graceID), l.signedIn(edithID)
	l.signedIn(linusID)
	for _, m := range []struct {
		name string
		by   int64
	}{{"vol-air", linusID}, {"vol-pro", linusID}, {"edith-air", edithID}} {
		v := l.lentMac(m.name, m.by, api.AccessQualification, l.s.now().Add(6*time.Hour))
		v.mu.Lock()
		v.d.TermsSHA256, v.d.TermsAccepted = termsSum(), l.s.now().Add(-24*time.Hour)
		v.saveLocked()
		v.mu.Unlock()
	}
	deploy(l)
	asLinus := func(method, target string) passAnswer {
		w := l.withPass(key, linusID, method, target, "")
		return passAnswer{status: w.Code, header: w.Header(), body: w.Body.String()}
	}
	account := decoded[mePage](t, "Linus's account", asLinus("GET", "/api/me/account"))
	if account.Terms == nil || account.Terms.Date != newTerms.Date || account.Terms.SHA256 != newTerms.SHA256 {
		t.Fatalf("the account's changed terms: %+v", account.Terms)
	}
	line := termsWaitingLine("vol-air") + "\n"
	if code, _, body := grace.lease("vol-air", "grace@desk", time.Hour); code != http.StatusConflict || body != line {
		t.Fatalf("a Lease on a Mac waiting for the terms: %d %q", code, body)
	}

	send := func(body string) passAnswer {
		w := l.withPass(key, linusID, "POST", "/api/my-macs/accept-terms", body)
		return passAnswer{status: w.Code, header: w.Header(), body: w.Body.String()}
	}
	accept := func(sum string) passAnswer { return send(`{"accept_terms":"` + sum + `"}`) }
	for _, body := range []string{"", "{}", "null", `{"accept_terms":null}`} {
		wantSaid(t, "Accept without a sha256", send(body), "400 The body is not what this takes: accept_terms must name the sha256 shown")
	}
	wantSaid(t, "Accept an earlier text", accept(termsSum()), "409 The lab's terms changed again, so read the new terms before accepting.")
	wantSaid(t, "Accept an empty sha256", accept(""), "400 The body is not what this takes: accept_terms must name the sha256 shown")
	for _, name := range []string{"vol-air", "vol-pro"} {
		if storedDevice(t, l.s, name).TermsSHA256 != termsSum() || !l.s.view(l.s.dev(name)).TermsWaiting {
			t.Fatalf("%s no longer waits after a stale acceptance", name)
		}
	}
	before := l.s.now()
	wantSaid(t, "Accept the text shown", accept(account.Terms.SHA256), `200 {"done":true}`)
	if w := edith.post("/my-macs/accept-terms", "accept_terms", account.Terms.SHA256); w.Code != http.StatusOK {
		t.Fatalf("Accept on My Macs: %d %s", w.Code, w.Body)
	}
	lines := map[string]string{}
	for _, m := range []struct {
		name string
		by   int64
	}{{"vol-air", linusID}, {"vol-pro", linusID}, {"edith-air", edithID}} {
		v := l.s.dev(m.name)
		row := storedDevice(t, l.s, m.name)
		if row.TermsSHA256 != newTerms.SHA256 || row.TermsAccepted.Before(before) || row.TermsAccepted.After(l.s.now()) || row.VolunteerID != m.by || l.s.view(v).TermsWaiting {
			t.Errorf("%s after Accept: sha %s at %s by %d, waiting %v", m.name, row.TermsSHA256, row.TermsAccepted, row.VolunteerID, l.s.view(v).TermsWaiting)
		}
		for _, said := range macRecordOf(t, l.s, row.ID) {
			if strings.Contains(said, "accepted the terms") {
				lines[m.name] = said[strings.Index(said, "its Volunteer"):]
			}
		}
	}
	want := "its Volunteer accepted the terms of " + newTerms.Date + " on My Macs (sha256 " + newTerms.SHA256 + ")"
	for _, mac := range []string{"vol-air", "vol-pro", "edith-air"} {
		if !strings.HasPrefix(lines[mac], want) || lines[mac] != lines["edith-air"] {
			t.Errorf("%s's record says %q; the form's says %q", mac, lines[mac], lines["edith-air"])
		}
	}
	if code, _, body := grace.lease("vol-air", "grace@desk", time.Hour); code != http.StatusOK {
		t.Errorf("a Lease after Accept: %d %s", code, body)
	}
	if account := decoded[mePage](t, "Linus's account", asLinus("GET", "/api/me/account")); account.Terms != nil {
		t.Errorf("the account's changed terms after Accept: %+v", account.Terms)
	}
	wantSaid(t, "Accept with none waiting", accept(account.Terms.SHA256), "409 None of your Macs is waiting for the lab's terms.")
}

func TestLendApprovalJSONRefusals(t *testing.T) {
	for _, tt := range []struct {
		name   string
		status int
		reason string
	}{
		{"session ended", 401, "session has ended"},
		{"cap", 409, "your cap"},
		{"cancelled", 409, lendCancelledSentence},
	} {
		t.Run(tt.name, func(t *testing.T) {
			l, grace, by, start, _ := lendingVolunteer(t)
			var done chan struct{}
			defer func() { beforeJoinCommandStored, afterLendTokenSaved = nil, nil }()
			switch tt.name {
			case "session ended":
				beforeJoinCommandStored = func() { by.ravi.did(personPath(graceID, "end-all-access"), "sure", "yes") }
			case "cap":
				for i := 1; i <= 4; i++ {
					l.addMac(fmt.Sprintf("grace-%d", i), graceID)
				}
				beforeJoinCommandStored = func() { l.addMac("grace-five", graceID) }
			case "cancelled":
				afterLendTokenSaved = func() {
					done = cutBeside(t, l, func() { lendCuts["a Maintainer revoking it by name"](l, by, "race-mac") }, "race-mac")
				}
			}
			w := grace.write("POST", "/api/lend/confirm/approve", `{"code":"`+start.Code+`","name":"race-mac","accept_terms":"`+termsSum()+`"}`, "Content-Type", "application/json")
			if done != nil {
				finished(t, done)
			}
			if w.Code != tt.status || !strings.Contains(w.Body.String(), tt.reason) {
				t.Errorf("approval returned %d, want %d with %q", w.Code, tt.status, tt.reason)
			}
		})
	}
}
