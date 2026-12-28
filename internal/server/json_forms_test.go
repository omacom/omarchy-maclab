package server

import (
	"encoding/json"
	"github.com/omacom/omarchy-maclab/internal/roles"
	"html"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// asJSON asks a JSON route on the web's socket with a fresh pass of
// account's, the body as JSON.
func (pl *passLab) asJSON(account int64, method, target string, body any) passAnswer {
	pl.t.Helper()
	sent := ""
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			pl.t.Fatal(err)
		}
		sent = string(b)
	}
	return pl.as(account, method, target, sent, "Content-Type", "application/json")
}

// answers is what labd said, as a test compares it: the status, and the
// body of a JSON answer or the sentence of a refusal.
func (a passAnswer) said() string {
	return strconv.Itoa(a.status) + " " + strings.TrimSpace(a.body)
}

func wantSaid(t *testing.T, what string, got passAnswer, want string) {
	t.Helper()
	if got.said() != want {
		t.Errorf("%s: %s, want %s", what, got.said(), want)
	}
}

// Each of People's actions is a JSON route that keeps its form's rule:
// who may, its ask-twice step, which changes nothing without confirm, and
// its refusals, each with the form's status and sentence. Only an Admin
// blocks or forgets a Maintainer, and nobody blocks an Admin or themselves.
func TestPeoplesActionsAnswerAsJSONAsTheirFormsDo(t *testing.T) {
	pl := newPassLab(t)
	owner, ravi := pl.signedIn(ownerID), pl.signedIn(maintainerID)
	pl.signedIn(graceID)
	pl.signedIn(edithID)
	linus := pl.signedIn(linusID)
	ravi.did("/people/mark", "handle", "linus", "as", "invite")
	_ = owner
	people := func(id int64, action string) string { return "/api" + personPath(id, action) }

	// Marking by handle, and the M team mark by account.
	wantSaid(t, "M team by handle", pl.asJSON(maintainerID, "POST", "/api/people/mark", markBody{Handle: "grace", As: "m-team"}), `200 {"done":true}`)
	if !pl.who(graceID).MTeam {
		t.Error("grace is not on the M team")
	}
	wantSaid(t, "a mark of no kind", pl.asJSON(maintainerID, "POST", "/api/people/mark", markBody{Handle: "edith"}), "422 Mark as M team, or give an Invite.")
	wantSaid(t, "a body with a field the form has not", pl.as(maintainerID, "POST", "/api/people/mark", `{"handle":"edith","as":"m-team","role":"Admin"}`, "Content-Type", "application/json"),
		`400 The body is not what this takes: json: unknown field "role"`)
	wantSaid(t, "a body with more after it", pl.as(maintainerID, "POST", "/api/people/mark", `{"handle":"edith","as":"m-team"}{"handle":"linus"}`, "Content-Type", "application/json"),
		"400 The body is not what this takes: one JSON object, and nothing after it")
	if pl.who(edithID).MTeam {
		t.Error("a body with more after it marked edith")
	}

	// Maintainer is an Admin's to grant and take away.
	wantSaid(t, "a Maintainer makes a Maintainer", pl.asJSON(maintainerID, "POST", people(graceID, "maintainer"), nil), "403 This is an Admin's to do.")
	if pl.who(graceID).Maintainer {
		t.Fatal("a Maintainer made grace a Maintainer")
	}
	wantSaid(t, "an Admin makes a Maintainer", pl.asJSON(ownerID, "POST", people(edithID, "m-team"), nil), `200 {"done":true}`)
	wantSaid(t, "an Admin makes a Maintainer", pl.asJSON(ownerID, "POST", people(edithID, "maintainer"), nil), `200 {"done":true}`)
	wantSaid(t, "removing a Maintainer, asked once", pl.asJSON(ownerID, "POST", people(edithID, "maintainer/remove"), nil), `200 {"confirm":"Remove: stays on the M team"}`)
	if !pl.who(edithID).Maintainer {
		t.Fatal("asked once, edith is no longer a Maintainer")
	}

	// Block: asked twice, and never of an Admin, oneself, or a Maintainer
	// by a Maintainer.
	wantSaid(t, "blocking an Admin", pl.asJSON(maintainerID, "POST", people(ownerID, "block"), reasonBody{Confirm: true}), "403 An Admin cannot be Blocked.")
	wantSaid(t, "blocking oneself", pl.asJSON(maintainerID, "POST", people(maintainerID, "block"), reasonBody{Confirm: true}), "403 Nobody blocks themselves.")
	wantSaid(t, "a Maintainer blocking a Maintainer", pl.asJSON(maintainerID, "POST", people(edithID, "block"), reasonBody{Confirm: true}), "403 Only an Admin blocks a Maintainer.")
	wantSaid(t, "a Maintainer forgetting a Maintainer", pl.asJSON(maintainerID, "POST", people(edithID, "forget"), confirmBody{Confirm: true}), "403 Only an Admin forgets a Maintainer.")
	asked := pl.asJSON(maintainerID, "POST", people(graceID, "block"), reasonBody{Reason: "spam"})
	if asked.status != http.StatusOK || !strings.HasPrefix(asked.body, `{"confirm":"`) || pl.who(graceID).Blocked {
		t.Fatalf("a Block asked once: %s, and grace Blocked is %v", asked.said(), pl.who(graceID).Blocked)
	}
	var sentence formAsked
	json.Unmarshal([]byte(asked.body), &sentence)
	if want := pl.s.blockEnds(knownPerson{Person: pl.who(graceID)}); sentence.Confirm != want {
		t.Errorf("a Block asks %q, and its form %q", sentence.Confirm, want)
	}
	wantSaid(t, "a Block confirmed", pl.asJSON(maintainerID, "POST", people(graceID, "block"), reasonBody{Reason: "spam", Confirm: true}), `200 {"done":true}`)
	if !pl.who(graceID).Blocked {
		t.Fatal("confirmed, grace is not Blocked")
	}
	wantSaid(t, "an Admin blocking a Maintainer, asked once", pl.asJSON(ownerID, "POST", people(edithID, "block"), nil), `200 {"confirm":"`+pl.s.blockEnds(knownPerson{Person: pl.who(edithID)})+`"}`)

	// What the form answers as not found, and who the route is not for.
	wantSaid(t, "an unknown person", pl.asJSON(maintainerID, "POST", people(424242, "unblock"), nil), "404 Not found.")
	wantSaid(t, "a Volunteer", pl.asJSON(linusID, "POST", people(graceID, "unblock"), nil), "403 @linus is signed in with no role in the lab; this needs a Maintainer")
	token := ravi.makeToken("laptop", "90")
	if w := pl.asToken(token, "POST", people(graceID, "unblock"), "203.0.113.9"); w.Code != http.StatusForbidden || !pl.who(graceID).Blocked {
		t.Errorf("a Maintainer's Lab token unblocks: %d %s", w.Code, w.Body)
	}
	wantSaid(t, "an Unblock", pl.asJSON(maintainerID, "POST", people(graceID, "unblock"), nil), `200 {"done":true}`)
	_ = linus
}

func TestPeopleControlsMatchTheWrites(t *testing.T) {
	for _, viewer := range []int64{maintainerID, ownerID} {
		pl := newPassLab(t)
		pl.signedIn(ownerID)
		pl.signedIn(maintainerID)
		pl.signedIn(edithID)
		pl.signedIn(graceID)
		wantSaid(t, "Block grace", pl.asJSON(ownerID, "POST", "/api"+personPath(graceID, "block"), reasonBody{Reason: "spam", Confirm: true}), `200 {"done":true}`)

		for _, id := range []int64{maintainerID, edithID, graceID} {
			path := "/api/people/" + strconv.FormatInt(id, 10)
			row := pl.asJSON(viewer, "GET", path, nil)
			var fields map[string]json.RawMessage
			if row.status != http.StatusOK || json.Unmarshal([]byte(row.body), &fields) != nil {
				t.Fatalf("viewer %d opening %d: status %d", viewer, id, row.status)
			}
			// Leave Unblock until last so the other writes see the Block.
			for _, act := range []struct {
				flag, route string
				body        any
			}{
				{"may_remove_maintainer", "maintainer/remove", nil},
				{"may_raise_cap", "cap", capBody{Macs: 6}},
				{"may_mark_team", "m-team", nil},
				{"may_unblock", "unblock", nil},
			} {
				write := pl.asJSON(viewer, "POST", path+"/"+act.route, act.body)
				if got := string(fields[act.flag]); got != strconv.FormatBool(write.status == http.StatusOK) {
					t.Errorf("viewer %d opening %d: %s = %q, POST %s: %s", viewer, id, act.flag, got, act.route, write.said())
				}
			}
		}
	}
}

// People as JSON is what the page shows a Maintainer: the requests, a row a
// person, the record, and a person's row opened.
func TestPeopleAsJSONIsWhatThePageShows(t *testing.T) {
	pl := newPassLab(t)
	ravi := pl.signedIn(maintainerID)
	pl.signedIn(graceID)
	ravi.did("/people/mark", "handle", "grace", "as", "m-team")
	ravi.makeToken("laptop", "90")

	got := pl.asJSON(maintainerID, "GET", "/api/people", nil)
	var people peopleShown
	if err := json.Unmarshal([]byte(got.body), &people); got.status != http.StatusOK || err != nil {
		t.Fatalf("GET /api/people: %s %v", got.said(), err)
	}
	var rows []string
	for _, p := range people.People {
		rows = append(rows, p.Handle+" "+p.Kind)
	}
	if want := []string{"ada Maintainer", "grace M team", "ravi Maintainer"}; !slices.Equal(rows, want) {
		t.Errorf("People's rows are %q, want %q", rows, want)
	}
	if len(people.Record) != 2 || people.Record[1].Line != "@ravi marked as M team @grace" {
		t.Errorf("the record is %v", people.Record)
	}

	got = pl.asJSON(maintainerID, "GET", "/api/people/"+strconv.Itoa(maintainerID), nil)
	var opened personOpened
	if err := json.Unmarshal([]byte(got.body), &opened); got.status != http.StatusOK || err != nil {
		t.Fatalf("GET /api/people/%d: %s %v", maintainerID, got.said(), err)
	}
	if !opened.You || len(opened.Tokens) != 1 || opened.Tokens[0].Name != "laptop" || opened.MayBlock || opened.LeavesTeam != "" {
		t.Errorf("ravi's row opened for ravi: %s", got.body)
	}
	got = pl.asJSON(maintainerID, "GET", "/api/people/"+strconv.Itoa(graceID), nil)
	if err := json.Unmarshal([]byte(got.body), &opened); err != nil || opened.LeavesTeam == "" {
		t.Errorf("grace's row opened has no Remove from M team: %s", got.body)
	}

	pl.signedIn(ownerID)
	for _, tc := range []struct {
		viewer int
		want   string
	}{{maintainerID, "false"}, {ownerID, "true"}} {
		row := pl.asJSON(int64(tc.viewer), "GET", "/api/people/"+strconv.Itoa(graceID), nil)
		if !strings.Contains(row.body, `"may_make_maintainer":`+tc.want) {
			t.Errorf("missing role control for %d", tc.viewer)
		}
	}

	// Of an expired token, the row says only when it expired; a Blocked
	// person's row lists no token, as the page.
	token := pl.signedIn(graceID).makeToken("old", "30")
	if w := pl.asToken(token, "GET", "/api/devices", "198.51.100.7"); w.Code != http.StatusOK {
		t.Fatalf("grace's token: %d", w.Code)
	}
	pl.clock.Advance(31 * 24 * time.Hour)
	got = pl.asJSON(maintainerID, "GET", "/api/people/"+strconv.Itoa(graceID), nil)
	if err := json.Unmarshal([]byte(got.body), &opened); err != nil || len(opened.Tokens) != 1 || !opened.Tokens[0].Expired || opened.Tokens[0].Expires == "" ||
		opened.Tokens[0].LastUsed != "" || opened.Tokens[0].Address != "" || strings.Contains(got.body, "198.51.100.7") {
		t.Errorf("grace's expired token: %s", got.body)
	}
	pl.signedIn(edithID).makeToken("laptop", "90")
	wantSaid(t, "Block", pl.asJSON(maintainerID, "POST", "/api/people/"+strconv.Itoa(edithID)+"/block", reasonBody{Reason: "spam", Confirm: true}), `200 {"done":true}`)
	got = pl.asJSON(maintainerID, "GET", "/api/people/"+strconv.Itoa(edithID), nil)
	if err := json.Unmarshal([]byte(got.body), &opened); err != nil || len(opened.Tokens) != 0 || opened.Kind != "Blocked" {
		t.Errorf("a Blocked person's row: %s", got.body)
	}
	wantSaid(t, "an unknown person", pl.asJSON(maintainerID, "GET", "/api/people/424242", nil), "404 The lab knows no such person.")
	wantSaid(t, "an M team member", pl.asJSON(graceID, "GET", "/api/people", nil), "403 @grace is an M team member; this needs a Maintainer")
}

// Done is pressed through JSON by whoever may press it on the Compare's
// page: a Maintainer, or the Volunteer who lends the Mac. To anyone else
// the Compare is not found.
func TestTheLendingVolunteerPressesDoneThroughJSON(t *testing.T) {
	pl := newPassLab(t)
	ravi := pl.signedIn(maintainerID)
	pl.signedIn(linusID)
	pl.signedIn(edithID)
	pl.signedIn(graceID)
	ravi.did("/people/mark", "handle", "grace", "as", "m-team")
	v := pl.lrMac("m1-pro", "j314s", func(d *api.Device) {
		lrVolunteers(api.AccessFull, time.Time{})(d)
		d.VolunteerID = linusID
	})
	_, after := pl.pcSets()
	pl.pcCompare("c-hands", pl.s.now(), api.CompareSpec{Before: "7.2", After: after.Name, Tier: api.TierExtended}, func(j *api.Job) {
		j.DeviceID = v.snapshot().ID
	})
	waits := func() chan string {
		ch := make(chan string, 1)
		hands := pl.s.hands()
		hands.mu.Lock()
		hands.m["c-hands"] = ch
		hands.mu.Unlock()
		return ch
	}
	ch := waits()
	v.mu.Lock()
	v.d.ActiveJob = "c-hands"
	v.mu.Unlock()
	if card := pl.asJSON(linusID, "GET", "/api/my-macs", nil); !strings.Contains(card.body, `"done_compare":"c-hands"`) {
		t.Errorf("no Done on the lending Volunteer's card")
	}
	v.mu.Lock()
	v.d.ActiveJob = ""
	v.mu.Unlock()
	wantSaid(t, "another person", pl.asJSON(edithID, "POST", "/api/compares/c-hands/done", nil), "403 @edith is signed in with no role in the lab, which shows the public site only")
	wantSaid(t, "the lending Volunteer", pl.asJSON(linusID, "POST", "/api/compares/c-hands/done", nil), `200 {"hands":"done","job":"c-hands"}`)
	if got := <-ch; got != "linus" {
		t.Errorf("Done was pressed by %q", got)
	}
	hands := pl.s.hands()
	hands.mu.Lock()
	delete(hands.m, "c-hands")
	hands.mu.Unlock()
	wantSaid(t, "a Maintainer, on no job", pl.asJSON(maintainerID, "POST", "/api/compares/c-none/done", nil), "404 no job c-none")
	pl.pjJob("j-plain", "m1-pro", linusID, "linus", pl.s.now(), func(j *api.Job) { j.DeviceID = v.snapshot().ID })
	wantSaid(t, "the lending Volunteer, on a job that is no Compare", pl.asJSON(linusID, "POST", "/api/compares/j-plain/done", nil), "404 no job j-plain")
	wantSaid(t, "a Maintainer, on a job that is no Compare", pl.asJSON(maintainerID, "POST", "/api/compares/j-plain/done", nil), "404 no job j-plain")
	// Nothing waits now: the unpublished Compare is a Maintainer's alone,
	// and not found to the Volunteer, as an unknown job is.
	wantSaid(t, "the lending Volunteer, nothing waiting", pl.asJSON(linusID, "POST", "/api/compares/c-hands/done", nil), "404 no job c-hands")
	wantSaid(t, "a Maintainer, nothing waiting", pl.asJSON(maintainerID, "POST", "/api/compares/c-hands/done", nil), "409 job c-hands is not waiting for a person")
	var mine myMacs
	if got := pl.asJSON(linusID, "GET", "/api/my-macs", nil); got.status != http.StatusOK || json.Unmarshal([]byte(got.body), &mine) != nil || len(mine.Cards) != 1 || len(mine.Cards[0].Jobs) != 1 || mine.Cards[0].Jobs[0].ID != "j-plain" {
		t.Errorf("the card lists an unpublished Compare: %s", got.said())
	}
	wantSaid(t, "an M team member", pl.asJSON(graceID, "POST", "/api/compares/c-hands/done", nil), "404 no job c-hands")
}

// jsonLab is the lab of My Macs whose web asks with passes of key.
func jsonLab(t *testing.T) (*signInLab, func(account int64, method, target string, body any) string) {
	t.Helper()
	key, keys := newKey(t), filepath.Join(t.TempDir(), "web-pass.pub")
	writeKeys(t, keys, key)
	l := myMacsLab(t, func(c *Config) { c.WebPassKeys = keys })
	return l, func(account int64, method, target string, body any) string {
		t.Helper()
		sent := ""
		if body != nil {
			b, err := json.Marshal(body)
			if err != nil {
				t.Fatal(err)
			}
			sent = string(b)
		}
		w := l.withPass(key, account, method, target, sent)
		return strconv.Itoa(w.Code) + " " + strings.TrimSpace(w.Body.String())
	}
}

func TestMacOSSetupLineIsNotStored(t *testing.T) {
	l := myMacsLab(t)
	l.signedIn(linusID)
	l.lentMac("vol-air", linusID, api.AccessFull, l.s.now().Add(2*time.Hour))
	r := httptest.NewRequest("POST", "/api/my-macs/vol-air/macos", nil)
	r.SetPathValue("name", "vol-air")
	r = r.WithContext(withPerson(r.Context(), &signedIn{Person: l.who(linusID)}))
	w := httptest.NewRecorder()
	// Check the form's own answer before the edge sets its default policy.
	l.s.formAsJSON(roles.SignedIn, nil, (*Server).pSetUpMacOS)(w, r)
	if got := w.Result().Header.Get("Cache-Control"); w.Code != http.StatusOK || got != "no-store" {
		t.Errorf("Set up macOS: status %d, Cache-Control %q", w.Code, got)
	}
}

// A Volunteer's own Mac answers as JSON as its card does: to its
// Volunteer, and to nobody else. What asks twice changes nothing without
// confirm, and the Volunteer deletes only what the lab published from the
// Mac's current enrollment.
func TestAVolunteersOwnMacAnswersAsJSONAsItsCardDoes(t *testing.T) {
	l, as := jsonLab(t)
	l.lentMac("vol-air", linusID, api.AccessFull, l.s.now().Add(2*time.Hour))
	l.lentMac("other-air", edithID, api.AccessFull, l.s.now().Add(2*time.Hour))
	l.s.dev("vol-air").mu.Lock()
	l.s.dev("vol-air").d.Publish = true
	l.s.dev("vol-air").mu.Unlock()
	ravi := l.lrMaintainer()
	l.lrMember(graceID)
	l.signedIn(linusID)
	l.signedIn(edithID)
	card := func(account int64) *macCard {
		t.Helper()
		var mine myMacs
		said := as(account, "GET", "/api/my-macs", nil)
		if !strings.HasPrefix(said, "200 ") || json.Unmarshal([]byte(said[4:]), &mine) != nil {
			t.Fatalf("My Macs as JSON: %s", said)
		}
		for _, c := range mine.Cards {
			if c.Name == "vol-air" {
				return &c
			}
		}
		return nil
	}
	if c := card(linusID); c == nil || c.State == "" || c.Availability == nil {
		t.Fatalf("the Volunteer's card: %+v", c)
	}
	if card(edithID) != nil || card(maintainerID) != nil {
		t.Error("another Volunteer's or a Maintainer's My Macs carries vol-air")
	}

	pause := "/api/my-macs/vol-air/pause"
	for who, c := range map[string]struct {
		account int64
		want    string
	}{
		"another Volunteer": {edithID, `404 no device "vol-air"`},
		"an M team member":  {graceID, "404 Not found."},
		"a Maintainer":      {maintainerID, "404 Not found."},
	} {
		if got := as(c.account, "POST", pause, confirmBody{Confirm: true}); got != c.want {
			t.Errorf("%s pauses: %s, want %s", who, got, c.want)
		}
	}
	if got := as(linusID, "POST", pause, nil); !strings.HasPrefix(got, `200 {"confirm":"`) || card(linusID).PausedHere {
		t.Fatalf("Pause, asked once: %s", got)
	}
	if got := as(linusID, "POST", pause, confirmBody{Confirm: true}); got != `200 {"done":true}` || !card(linusID).PausedHere {
		t.Fatalf("Pause, confirmed: %s", got)
	}
	if got := as(linusID, "POST", "/api/my-macs/vol-air/resume", nil); got != `200 {"done":true}` || card(linusID).PausedHere {
		t.Fatalf("Resume: %s", got)
	}
	if got := as(linusID, "POST", "/api/my-macs/vol-air/window", availabilityBody{Mode: "custom", Day: []string{"sat"}, From: "09:00", To: "17:00"}); got != `200 {"done":true}` || !strings.Contains(card(linusID).Pending, "sat") {
		t.Errorf("the Availability window: %s, pending %q", got, card(linusID).Pending)
	}
	var line macOSLine
	if got := as(linusID, "POST", "/api/my-macs/vol-air/macos", nil); !strings.HasPrefix(got, "200 ") || json.Unmarshal([]byte(got[4:]), &line) != nil || line.Line == "" {
		t.Errorf("Set up macOS: %s", got)
	}

	// Its reports: of this enrollment only.
	// The Mac's name was another person's Mac before: what the lab
	// published then is not this Mac's.
	l.lrMac("m2-max", "j416c", nil)
	l.ran("j-one", "vol-air", 0, nil, nil)
	l.ran("j-labs", "m2-max", 0, nil, nil)
	one, earlier := ravi.published("j-one"), ravi.published("j-labs")
	l.ran("j-earlier", "vol-air", 0, nil, func(j *api.Job) {
		j.DeviceID, j.Result.OMT.ReportID, j.Result.OMT.Published = "d-earlier", earlier, labAddress+"/reports/"+earlier
	})
	at := func(id string) string { return "/api/my-macs/vol-air/reports/" + id + "/delete" }
	if got := as(linusID, "POST", at(earlier), confirmBody{Confirm: true}); got != "404 Not found." {
		t.Errorf("an earlier enrollment's report: %s", got)
	}
	if got := as(edithID, "POST", at(one), confirmBody{Confirm: true}); got != `404 no device "vol-air"` {
		t.Errorf("another Volunteer deletes: %s", got)
	}
	if got := as(linusID, "POST", at(one), nil); !strings.HasPrefix(got, `200 {"confirm":"Delete this report and its evidence for good`) || len(l.everyReport()) != 2 {
		t.Fatalf("Delete, asked once: %s, %d reports", got, len(l.everyReport()))
	}
	if got := as(linusID, "POST", at(one), confirmBody{Confirm: true}); got != `200 {"done":true}` || len(l.everyReport()) != 1 {
		t.Fatalf("Delete, confirmed: %s, %d reports", got, len(l.everyReport()))
	}
	if got := as(linusID, "GET", "/api/reports/"+one, nil); got != "404 No report has that id." {
		t.Errorf("the deleted report: %s", got)
	}

	// Its last Mac gone, the Volunteer has no role, and My Macs is still
	// theirs, as the page is: the Mac that left.
	if got := as(linusID, "POST", "/api/my-macs/vol-air/leave", enrollmentBody{DeviceID: card(linusID).DeviceID, Confirm: true}); got != `200 {"done":true}` {
		t.Fatalf("Leave: %s", got)
	}
	if role := l.who(linusID).Role().String(); role != "Signed in, no role" {
		t.Fatalf("linus is %q", role)
	}
	var mine myMacs
	if got := as(linusID, "GET", "/api/my-macs", nil); !strings.HasPrefix(got, "200 ") || json.Unmarshal([]byte(got[4:]), &mine) != nil || len(mine.Cards) != 0 || len(mine.Left) != 1 || mine.Left[0].Name != "vol-air" {
		t.Errorf("My Macs of a former Volunteer: %s", got)
	}
	token := ravi.makeToken("laptop", "90")
	if w := l.asToken(token, "GET", "/api/my-macs", "203.0.113.9"); w.Code != http.StatusForbidden || strings.TrimSpace(w.Body.String()) != personsOnly {
		t.Errorf("a Lab token: %d %s", w.Code, w.Body)
	}

}

// Hide, Show and Delete are a Maintainer's, as their forms are; only Delete
// asks twice. A Hidden report is not found to anyone but a Maintainer, with
// nothing to tell it from a report the lab never had.
func TestReportsHideShowAndDeleteAsJSON(t *testing.T) {
	l, as := jsonLab(t)
	l.lrMac("m2-max", "j416c", nil)
	ravi := l.lrMaintainer()
	l.lrMember(graceID)
	l.ran("j-labs", "m2-max", 0, nil, nil)
	id := ravi.published("j-labs")
	path := "/api/reports/" + id

	if got := as(graceID, "POST", path+"/hide", nil); got != "403 @grace is an M team member; this needs a Maintainer" {
		t.Errorf("the M team hides: %s", got)
	}
	if got := as(maintainerID, "POST", path+"/hide", nil); got != `200 {"done":true}` {
		t.Fatalf("Hide: %s", got)
	}
	unknown := func(who string, got string) {
		t.Helper()
		if want := "404 No report has that id."; got != want {
			t.Errorf("%s, a Hidden report: %s, want %s", who, got, want)
		}
	}
	unknown("an M team member", as(graceID, "GET", path, nil))
	w := l.browser().do("GET", path, "")
	unknown("signed out", strconv.Itoa(w.Code)+" "+strings.TrimSpace(w.Body.String()))
	w = l.browser().do("GET", "/api/reports/run-never-was", "")
	unknown("signed out, an unknown id", strconv.Itoa(w.Code)+" "+strings.TrimSpace(w.Body.String()))
	var shown struct {
		Hidden bool `json:"hidden"`
		ByLab  bool `json:"by_lab"`
	}
	if got := as(maintainerID, "GET", path, nil); !strings.HasPrefix(got, "200 ") || json.Unmarshal([]byte(got[4:]), &shown) != nil || !shown.Hidden || !shown.ByLab {
		t.Errorf("a Maintainer, a Hidden report: %s", got)
	}
	var listed []reportListed
	if got := as(maintainerID, "GET", "/api/reports", nil); !strings.HasPrefix(got, "200 ") || json.Unmarshal([]byte(got[4:]), &listed) != nil || len(listed) != 1 || listed[0].ID != id || !listed[0].Hidden {
		t.Errorf("every report: %s", got)
	}
	if got := as(maintainerID, "POST", path+"/show", nil); got != `200 {"done":true}` {
		t.Fatalf("Show: %s", got)
	}
	if got := as(graceID, "GET", path, nil); !strings.HasPrefix(got, "200 ") {
		t.Errorf("shown again: %s", got)
	}
	if got := as(maintainerID, "POST", path+"/delete", nil); !strings.HasPrefix(got, `200 {"confirm":"`) || len(l.everyReport()) != 1 {
		t.Fatalf("Delete, asked once: %s", got)
	}
	if got := as(maintainerID, "POST", path+"/delete", confirmBody{Confirm: true}); got != `200 {"done":true}` || len(l.everyReport()) != 0 {
		t.Fatalf("Delete, confirmed: %s", got)
	}
	if got := as(maintainerID, "POST", "/api/reports/run-never-was/hide", nil); got != "404 Not found." {
		t.Errorf("hiding no report: %s", got)
	}
}

// Status as JSON is the page's: each part, its state and its words.
func TestStatusAsJSONIsWhatThePageShows(t *testing.T) {
	l, as := jsonLab(t)
	page := l.browser().page("/status")
	var st Status
	got := as(maintainerID, "GET", "/api/status", nil)
	if !strings.HasPrefix(got, "200 ") || json.Unmarshal([]byte(got[4:]), &st) != nil || len(st.Parts) < 2 {
		t.Fatalf("status: %s", got)
	}
	for _, part := range st.Parts {
		if !strings.Contains(page, part.Name) || !strings.Contains(page, html.EscapeString(part.Text)) {
			t.Errorf("the page lacks %+v", part)
		}
	}
	if w := l.browser().do("GET", "/api/status", ""); w.Code != http.StatusOK {
		t.Errorf("signed out: %d", w.Code)
	}
}
