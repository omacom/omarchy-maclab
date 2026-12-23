package server

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/reports"
	"github.com/omacom/omarchy-maclab/internal/sshsig"
)

// The first check-in of a Mac that left before it ever checked in, let in
// before it left and arriving after, spends no Join command of the Mac that
// took its name since: that Volunteer's Mac still enrolls with the line it
// was told.
func TestALateFirstCheckInOfAMacThatLeftSpendsNoLendOfItsName(t *testing.T) {
	l, _ := lendLab(t)
	l.t = t
	ravi := l.signedIn(maintainerID)
	ravi.did("/people/mark", "handle", "grace", "as", "invite")
	ravi.did("/people/mark", "handle", "edith", "as", "m-team")
	grace, edith := l.signedIn(graceID), l.signedIn(edithID)
	old, _ := grace.lent("shelf-mac")
	if w := grace.post("/my-macs/shelf-mac/leave", "device_id", old.snapshot().ID, "sure", "yes"); w.Code != http.StatusOK || l.s.dev("shelf-mac") != nil {
		t.Fatalf("Leave: %d %s", w.Code, refusalIn(w.Body.String()))
	}
	start, proof := l.startLend([]string{"apple," + lendModelID}, true)
	if w := edith.post("/lend/confirm/approve", "code", start.Code, "name", "shelf-mac", "accept_terms", termsSum()); !strings.Contains(w.Body.String(), `"done":"Confirmed`) {
		t.Fatalf("lending a Mac under the freed name: %d %s", w.Code, refusalIn(w.Body.String()))
	}
	told := l.pollLend(start.ID)
	if told.State != api.LendStateApproved || told.Token == "" {
		t.Fatalf("the new Mac was told %s", told.State)
	}
	// The old Mac's first check-in, let in before it left, comes now.
	if old.heartbeat(api.Checkin{BootID: "late-boot"}) {
		t.Errorf("the late check-in of the Mac that left was taken")
	}
	if got := old.snapshot().BootID; got != "" {
		t.Errorf("the late check-in of the Mac that left was taken: its boot is %q", got)
	}
	if n := l.count(`SELECT count(*) FROM tokens WHERE name = 'shelf-mac'`); n != 1 {
		t.Errorf("the old Mac's late check-in spent the new Mac's Join command: %d left", n)
	}
	if code, st := l.macSees(start.ID); code != http.StatusOK || st.State != api.LendStateApproved {
		t.Errorf("the new Mac sees %d %s", code, st.State)
	}
	if !l.enrolls(told.Token, proof) {
		t.Errorf("the new Mac does not enroll with the line it was told")
	}
}

// enrollingVolunteer is a lab where grace has approved a lend of a Mac
// called mac whose Machine key the test knows, and the Mac was told.
func enrollingVolunteer(t *testing.T, mac string) (l *signInLab, grace *browser, by cutters, told api.LendStatus, proof *api.SignInProof, machineID string, sessionID string) {
	l, _ = lendLab(t)
	l.t = t
	ravi := l.signedIn(maintainerID)
	ravi.did("/people/mark", "handle", "grace", "as", "invite")
	grace = l.signedIn(graceID)
	by = cutters{ravi: ravi, graceElsewhere: l.signedIn(graceID)}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pubStr := sshsig.PublicKey(pub)
	if machineID, err = l.s.macSignIns.MachineIDOf(pubStr); err != nil {
		t.Fatal(err)
	}
	start, proof := l.startLendWithKey([]string{"apple," + lendModelID}, true, priv, pubStr)
	if w := grace.post("/lend/confirm/approve", "code", start.Code, "name", mac, "accept_terms", termsSum()); !strings.Contains(w.Body.String(), `"done":"Confirmed`) {
		t.Fatalf("the approval: %d %s", w.Code, refusalIn(w.Body.String()))
	}
	told = l.pollLend(start.ID)
	if told.State != api.LendStateApproved || told.Token == "" {
		t.Fatalf("the Mac was told %s", told.State)
	}
	return l, grace, by, told, proof, machineID, start.ID
}

// A Join command whose enrollment fails after it was activated, as its Mac
// was being signed in, is spent: what happened to the Volunteer's Join
// commands meanwhile stands. A cut meanwhile leaves no Join command working
// again, and a lend approved meanwhile is the Volunteer's one unused Join
// command.
func TestAJoinCommandWhoseEnrollmentFailsAfterActivationIsSpent(t *testing.T) {
	for _, name := range []string{"End all access by a Maintainer", "another lend approved"} {
		t.Run(name, func(t *testing.T) {
			l, grace, by, told, proof, machineID, sessionID := enrollingVolunteer(t, "failing-mac")
			// The second lend is asked for before, so that nothing beside the
			// enrollment can stop the test.
			second, secondProof := l.startLend([]string{"apple," + lendModelID}, true)
			answers := make(chan *httptest.ResponseRecorder, 1)
			afterLendActivated = func() {
				afterLendActivated = nil
				// The Mac's sign-in changes, so signing it in fails.
				if _, _, err := l.s.macSignIns.SignInMachine(machineID, linusID, "linus"); err != nil {
					t.Error(err)
				}
				// Neither waits on the enrollment's locks, so it finishes here.
				if name == "End all access by a Maintainer" {
					lendCuts[name](l, by, "")
				} else {
					answers <- grace.post("/lend/confirm/approve", "code", second.Code, "name", "second-mac", "accept_terms", termsSum())
				}
			}
			t.Cleanup(func() { afterLendActivated = nil })
			b, _ := json.Marshal(api.EnrollRequest{Token: told.Token, ActivationKey: keyA, TermsSHA256: termsSum(), SignIn: proof})
			if w := l.asMac("POST", "/api/agent/enroll", "", string(b)); w.Code != http.StatusConflict {
				t.Fatalf("the enrollment whose sign-in changed: %d %s", w.Code, w.Body)
			}
			if n := l.count(`SELECT count(*) FROM tokens WHERE name = 'failing-mac'`); n != 0 {
				t.Errorf("the Join command whose enrollment failed is kept, %d", n)
			}
			if code, st := l.macSees(sessionID); code != http.StatusNotFound {
				t.Errorf("the Mac whose enrollment failed sees %d %s, want no lend session", code, st.State)
			}
			unused := l.count(`SELECT count(*) FROM tokens t JOIN join_commands j ON j.token_hash = t.token_hash WHERE j.volunteer_id = ? AND t.activated_by = ''`, graceID)
			if name == "End all access by a Maintainer" {
				if unused != 0 {
					t.Errorf("after End all access grace has %d unused Join commands", unused)
				}
				return
			}
			select {
			case w := <-answers:
				if !strings.Contains(w.Body.String(), `"done":"Confirmed`) {
					t.Fatalf("the second approval: %d %s", w.Code, refusalIn(w.Body.String()))
				}
			default:
				t.Fatal("the second lend was never approved")
			}
			if unused != 1 {
				t.Errorf("grace has %d unused Join commands, want the second lend's", unused)
			}
			if told2 := l.pollLend(second.ID); told2.State != api.LendStateApproved || !l.enrolls(told2.Token, secondProof) {
				t.Errorf("the second lend's Mac does not enroll: %s", told2.State)
			}
		})
	}
}

// A lend enrollment that labd had not finished when it stopped is undone at
// its start the same way: its Join command is spent, so a cut that came
// between its activation and the stop stands.
func TestALendEnrollmentUndoneAtStartupSpendsItsJoinCommand(t *testing.T) {
	l, _, by, told, _, _, _ := enrollingVolunteer(t, "crashed-mac")
	hash := hashSecret(told.Token)
	ts, err := l.s.store.tokenState(hash, l.clock.Now())
	if err != nil {
		t.Fatal(err)
	}
	d := api.Device{ID: "d-crashed", Name: "crashed-mac", Model: api.ModelLaptop, DeviceKey: reports.NewDeviceKey(),
		Enrollment: api.Enrollment{Kind: api.KindVolunteer, VolunteerID: graceID}, Volunteer: true}
	if ok, err := l.s.store.activateAndSave(hash, hashSecret(keyA), l.clock.Now(), &d, hashSecret("secret"), ts, l.s.cfg.Admins); err != nil || !ok {
		t.Fatalf("activateAndSave: %v %v", ok, err)
	}
	lendCuts["End all access by a Maintainer"](l, by, "")
	if err := l.s.reconcilePendingLends(); err != nil {
		t.Fatal(err)
	}
	if n := l.count(`SELECT count(*) FROM tokens WHERE name = 'crashed-mac'`); n != 0 {
		t.Errorf("the Join command cut while its enrollment was pending works again after the restart: %d", n)
	}
	if n := l.count(`SELECT count(*) FROM devices WHERE id = 'd-crashed'`); n != 0 {
		t.Errorf("the pending device is kept")
	}
}

func TestCheckinRetriesAfterFailedRetirement(t *testing.T) {
	l, grace, _, _, _ := lendingVolunteer(t)
	mac, secret := grace.lent("shelf-mac")
	check := func(ending bool, want int, boot string) {
		t.Helper()
		mac.mu.Lock()
		mac.forgotten = ending
		mac.mu.Unlock()
		w := l.asMac("POST", "/api/agent/checkin", secret, `{"boot_id":"retry-boot"}`)
		if w.Code != want || mac.snapshot().BootID != boot {
			t.Errorf("check-in while ending=%t returned %d, boot %q, want %d, %q", ending, w.Code, mac.snapshot().BootID, want, boot)
		}
	}
	check(true, http.StatusServiceUnavailable, "")
	check(false, http.StatusOK, "retry-boot")
}
