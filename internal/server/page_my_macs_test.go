package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/window"
)

// My Macs (spec, section 5): one card per Mac with everything its Volunteer
// may see and do, and above the cards what is on the way to the lab.

// myMacsLab is a lab that makes Join commands, takes reports and publishes.
func myMacsLab(t *testing.T, mods ...func(*Config)) *signInLab {
	t.Helper()
	return rolesLab(t, func(c *Config) {
		bin := filepath.Join(t.TempDir(), "lab-agent")
		if err := os.WriteFile(bin, fakeArm64AgentELF(true), 0o755); err != nil {
			t.Fatal(err)
		}
		c.AgentBinary = bin
		c.MachineIDKey = testMachineIDKey()
		c.OMT, c.OMTPublish = true, true
		for _, mod := range mods {
			mod(c)
		}
	})
}

// lentMac enrolls a Volunteer's Mac that passed its baseline, lent by this
// account, with a weekly window that is open now until then.
func (l *signInLab) lentMac(name string, volunteer int64, level string, openUntil time.Time) *dev {
	l.t.Helper()
	rule, err := window.ParseRule("mon-fri 19:00-07:00")
	if err != nil {
		l.t.Fatal(err)
	}
	return l.lrMac(name, "j313", func(d *api.Device) {
		lrVolunteers(level, openUntil)(d)
		d.VolunteerID = volunteer
		if d.Window == nil {
			d.Window = &window.Settings{}
		}
		d.Window.Rules, d.Window.Zone = []window.Rule{rule}, "Australia/Brisbane"
	})
}

// countedReaderAt counts the bytes read from it.
type countedReaderAt struct {
	r    *bytes.Reader
	read int64
}

func (c *countedReaderAt) ReadAt(p []byte, off int64) (int, error) {
	n, err := c.r.ReadAt(p, off)
	c.read += int64(n)
	return n, err
}

// A card shows a few lines of the Mac's Audit log, which root on the Mac can
// make long: they come from a bounded tail of labd's copy, not the whole.
func TestACardReadsABoundedTailOfTheAuditCopy(t *testing.T) {
	var long bytes.Buffer
	for i := 0; long.Len() < 16<<20; i++ {
		b, _ := json.Marshal(api.AuditEntry{Time: time.Unix(int64(i), 0), Action: fmt.Sprintf("boot %d", i), End: int64(i)})
		long.Write(append(b, '\n'))
	}
	r := &countedReaderAt{r: bytes.NewReader(long.Bytes())}
	es, err := auditTail(r, int64(long.Len()), 5)
	if err != nil || len(es) != 5 || es[4].Action != fmt.Sprintf("boot %d", es[4].End) || es[0].End != es[4].End-4 {
		t.Fatalf("the tail: %v %+v", err, es)
	}
	if r.read > auditTailMax {
		t.Errorf("read %d bytes for five lines of a %d byte copy", r.read, long.Len())
	}

	// A copy that starts with a line longer than any read still shows its
	// newest lines.
	l := myMacsLab(t)
	l.lentMac("vol-air", linusID, api.AccessFull, l.s.now().Add(6*time.Hour))
	path := l.s.auditPath("vol-air")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	last, _ := json.Marshal(api.AuditEntry{Time: l.s.now(), Maintainer: "ravi", Action: "the newest line", End: 1})
	junk := append(bytes.Repeat([]byte("x"), 2<<20), '\n')
	if err := os.WriteFile(path, append(junk, append(last, '\n')...), 0o600); err != nil {
		t.Fatal(err)
	}
	if card := l.signedIn(linusID).page("/my-macs"); !strings.Contains(card, "the newest line") || !strings.Contains(card, "ravi") {
		t.Errorf("the card's Audit log: %q", card)
	}
}

func TestTheVolunteerDeletesALabPublishedReportFromMyMacs(t *testing.T) {
	l := myMacsLab(t)
	v := l.lentMac("vol-air", linusID, api.AccessQualification, l.s.now().Add(2*time.Hour))
	l.lentMac("other-air", edithID, api.AccessQualification, l.s.now().Add(2*time.Hour))
	l.lrMac("m2-max", "j416c", nil)
	for _, name := range []string{"vol-air", "other-air"} {
		m := l.s.dev(name)
		m.mu.Lock()
		m.d.Publish = true
		m.mu.Unlock()
	}
	ravi, linus, edith := l.lrMaintainer(), l.signedIn(linusID), l.signedIn(edithID)
	l.ran("j-one", "vol-air", 0, nil, nil)
	l.ran("j-two", "vol-air", 0, nil, nil)
	l.ran("j-others", "other-air", 0, nil, nil)
	l.ran("j-labs", "m2-max", 0, nil, nil)
	one, two, others, labs := ravi.published("j-one"), ravi.published("j-two"), ravi.published("j-others"), ravi.published("j-labs")
	ownID := l.storedReport(l.macUpload("vol-air", "m2-max-converged")).PublicID
	// The Mac's name was another person's Mac before: what the lab published then is not this Mac's.
	l.ran("j-earlier", "vol-air", 0, nil, func(j *api.Job) {
		j.DeviceID, j.Result.OMT.ReportID, j.Result.OMT.Published = "d-earlier", labs, labAddress+"/reports/"+labs
	})

	rows := func() []cardReport {
		t.Helper()
		var mine myMacs
		if err := json.Unmarshal([]byte(linus.page("/api/my-macs")), &mine); err != nil || len(mine.Cards) != 1 {
			t.Fatalf("My Macs: %v, %d cards", err, len(mine.Cards))
		}
		return mine.Cards[0].Reports
	}
	if r := rows(); len(r) != 2 || r[0].ID != two || r[1].ID != one || r[1].Job != "j-one" {
		t.Fatalf("published reports: %+v", r)
	}
	if body := linus.page("/api/my-macs"); strings.Contains(body, "deletion?token=") || strings.Contains(body, ownID) || strings.Contains(body, others) || strings.Contains(body, labs) {
		t.Error("My Macs shows a deletion link, the Mac's own upload, another Mac's report or an earlier enrollment's")
	}

	at := func(mac, id string) string { return "/my-macs/" + mac + "/reports/" + id + "/delete" }
	// Nobody else, and nothing else: another Volunteer, a Maintainer who
	// lends no such Mac, another Mac's report, one the lab published when
	// the name was another enrollment's, the Mac's own upload, a report that
	// is not there.
	for why, c := range map[string]struct {
		b      *browser
		target string
	}{
		"another Volunteer":                   {edith, at("vol-air", one)},
		"a Maintainer, from My Macs":          {ravi, at("vol-air", one)},
		"another Mac's report":                {linus, at("vol-air", others)},
		"a report under another's Mac's name": {linus, at("other-air", others)},
		"an earlier enrollment's report":      {linus, at("vol-air", labs)},
		"the Mac's own upload":                {linus, at("vol-air", ownID)},
		"no such report":                      {linus, at("vol-air", "nope")},
	} {
		if w := c.b.post(c.target, "sure", "yes"); w.Code != http.StatusNotFound {
			t.Errorf("%s: %d, want 404", why, w.Code)
		}
	}
	if n := len(l.everyReport()); n != 5 {
		t.Fatalf("%d reports are left of 5 after the refused deletions", n)
	}

	// It asks twice.
	asked := linus.post(at("vol-air", one))
	if asked.Code != http.StatusOK || !strings.Contains(asked.Body.String(), "Delete this report and its evidence for good") || len(l.everyReport()) != 5 {
		t.Fatalf("the first Delete: %d, %d reports", asked.Code, len(l.everyReport()))
	}
	l.clock.Advance(time.Minute)
	if w := linus.post(at("vol-air", one), "sure", "yes"); w.Code != http.StatusOK {
		t.Fatalf("Delete, sure: %d to %q %s", w.Code, w.Header().Get("Location"), refusalIn(w.Body.String()))
	}
	if w := l.browser().do("GET", "/api/results/reports/"+one, ""); w.Code != http.StatusNotFound {
		t.Errorf("the deleted report's page: %d", w.Code)
	}
	if w := l.browser().do("GET", "/api/results/reports/"+two, ""); w.Code != http.StatusOK {
		t.Errorf("the other report's page: %d", w.Code)
	}
	said := ravi.jobSaid("j-one").Result.OMT
	if said.ReportState != api.ReportIsDeleted || said.ReportDeleted == nil || said.ReportDeleted.By != "the Mac's Volunteer" ||
		said.ReportDeleted.AccountID != linusID || !said.ReportDeleted.Time.Equal(l.s.now()) {
		t.Errorf("the job of the deleted report says %q, %+v", said.ReportState, said.ReportDeleted)
	}
	if _, err := os.Stat(l.s.deletionLinkPath("j-one")); !os.IsNotExist(err) {
		t.Errorf("the link of the deleted report is still kept: %v", err)
	}
	if got := l.recorded(); !has(got, "@linus", "deleted the report "+one, "vol-air") {
		t.Errorf("the record lacks the deletion:\n%s", strings.Join(got, "\n"))
	}
	if r := rows(); len(r) != 1 || r[0].ID != two {
		t.Errorf("reports after deletion: %+v", r)
	}
	// The lab does not publish that job again.
	ravi.notPublished("j-one", http.StatusConflict, "its report was deleted by the Mac's Volunteer")
	// Again is a report that is not there.
	if w := linus.post(at("vol-air", one), "sure", "yes"); w.Code != http.StatusNotFound {
		t.Errorf("deleting it again: %d", w.Code)
	}

	// A report a Maintainer hid is still the Volunteer's to delete.
	ravi.did("/reports/" + two + "/hide")
	if r := rows(); len(r) != 1 || r[0].ID != two || !r[0].Hidden {
		t.Errorf("hidden report: %+v", r)
	}
	linus.did(at("vol-air", two), "sure", "yes")
	if len(rows()) != 0 {
		t.Error("hidden report remains after deletion")
	}
	// The switch gates publishing only: off, the card still lists what is up.
	l.ran("j-three", "vol-air", 0, nil, nil)
	three := ravi.published("j-three")
	v.mu.Lock()
	v.d.Publish = false
	v.mu.Unlock()
	if r := rows(); len(r) != 1 || r[0].ID != three {
		t.Errorf("reports with publishing off: %+v", r)
	}
}

func TestACardOfAMacLentAlwaysSaysAlways(t *testing.T) {
	l := myMacsLab(t)
	v := l.lentMac("vol-air", linusID, api.AccessQualification, time.Time{})
	always, err := window.ParseRule("always")
	if err != nil {
		t.Fatal(err)
	}
	v.mu.Lock()
	v.d.Window.Rules = []window.Rule{always}
	v.mu.Unlock()
	linus := l.signedIn(linusID)

	l.lentMac("other", edithID, api.AccessFull, time.Time{})
	get := func() macCard {
		t.Helper()
		cards := decodeInto[myMacs](t, linus.do("GET", "/api/my-macs", "").Body.String()).Cards
		if len(cards) != 1 || cards[0].Name != "vol-air" {
			t.Fatalf("unexpected Volunteer cards: %d", len(cards))
		}
		return cards[0]
	}
	c := get()
	if !c.HasAlways || c.Zone != "Australia/Brisbane" || c.Schedule != "always" || c.Window != "open always" || c.Hands != nil {
		t.Errorf("always: %q %q %q", c.Schedule, c.Zone, c.Window)
	}
	action := api.HumanAction{Title: "vol-air needs a power cycle", Why: "Test kernel did not return", Steps: []string{"Find vol-air", "Open the lid"}, LastLog: "I/O timeout", Since: l.s.now()}
	v.mu.Lock()
	v.d.State, v.d.StateReason, v.d.Action = api.StateNeedsHands, action.Why, &action
	v.mu.Unlock()
	h := get().Hands
	if h == nil || h.Title != "vol-air needs a power cycle" || h.Why != "Test kernel did not return" || h.LastLog != "I/O timeout" {
		t.Fatalf("Needs hands: %+v", h)
	}
	same(t, "steps", h.Steps, []string{"Find vol-air", "Open the lid"})
}

func TestACardShowsEverythingItsVolunteerMaySeeAndDo(t *testing.T) {
	l := myMacsLab(t, func(c *Config) { c.LabAgent = "0.13.0" })
	windowEnd := l.s.now().Add(6 * time.Hour)
	v := l.lentMac("vol-air", linusID, api.AccessFull, windowEnd)
	v.mu.Lock()
	v.d.Publish, v.d.SnapshotEligible, v.d.JobNotices = true, true, true
	v.d.NtfyOwnURL, v.d.Facts.AgentVersion = "https://ntfy.example/linus-own-topic", "0.2.0"
	id := v.d.ID
	v.mu.Unlock()
	linus := l.signedIn(linusID)
	grace := l.lrMember(graceID)
	at := l.s.now().Add(-time.Hour)
	l.macJob("vol-air", "j-air", "ravi", at)
	failed := &api.Job{ID: "j-first", Spec: api.JobSpec{Device: "vol-air", Baseline: true}, DeviceID: id,
		State: api.JobDone, Outcome: api.OutcomeTestsFailed, Created: at.Add(-time.Hour), Updated: at}
	earlier := &api.Job{ID: "j-earlier", Spec: api.JobSpec{Device: "vol-air", Baseline: true}, DeviceID: "d-another-enrollment",
		State: api.JobDone, Outcome: api.OutcomePass, Created: at.Add(-48 * time.Hour), Updated: at, Maintainer: "edith"}
	for _, j := range []*api.Job{failed, earlier} {
		if err := l.s.store.saveJob(j); err != nil {
			t.Fatal(err)
		}
	}
	v.copyAudit([]api.AuditEntry{{Time: at, Maintainer: "ravi", Job: "j-air", Action: "boot linux-aurora 7.2", End: 10}})
	if _, err := l.s.store.addExec(id, api.ExecEvent{Time: at, Mac: "vol-air", AccountID: graceID, Handle: "grace", Command: "uname -a", State: api.ExecRefused, Why: "no Lease"}); err != nil {
		t.Fatal(err)
	}
	l.s.macSaid("vol-air", id, macJoined, "Joined as a Volunteer's Mac, at Qualification with publishing off")
	grace.mustLease("vol-air", "grace@desk", 0)

	card := func() macCard {
		t.Helper()
		cards := decodeInto[myMacs](t, linus.page("/api/my-macs")).Cards
		if len(cards) != 1 || cards[0].Name != "vol-air" {
			t.Fatalf("expected only vol-air, got %d cards", len(cards))
		}
		return cards[0]
	}
	c := card()
	if c.Configuration != "j313, core counts unknown" || c.State != "Leased" || c.AccessLevel != "Full" || !c.Publishing ||
		!c.Eligible || !c.JobNotices || c.Topic != "https://ntfy.example/linus-own-topic" {
		t.Errorf("card: %s %s %s publishing %t eligible %t notices %t %q", c.Configuration, c.State, c.AccessLevel, c.Publishing, c.Eligible, c.JobNotices, c.Topic)
	}
	if c.Zone != "Australia/Brisbane" || c.Schedule != "mon-fri 19:00-07:00" ||
		c.Window != "open until Sun 15 Nov 04:00 AEST" || c.Holder != "grace" || c.HolderKind != "M team" ||
		c.Until != "Sun 02:00 AEST" {
		t.Errorf("window and Lease: %q %q %q %q %q %q", c.Zone, c.Schedule, c.Window, c.Holder, c.HolderKind, c.Until)
	}
	if c.Agent != "0.2.0" || c.LabAgent != "0.13.0" || c.UpdateLine != "sudo lab-agent update" {
		t.Errorf("agent: %s %s %s", c.Agent, c.LabAgent, c.UpdateLine)
	}
	if len(c.Jobs) != 2 || c.Jobs[0].ID != "j-air" || c.Jobs[0].By != "ravi" || c.Jobs[0].State != "Passed" ||
		c.Jobs[1].ID != "j-first" || c.Jobs[1].What != "Baseline" || c.Jobs[1].By != "" || c.Jobs[1].State != "Tests failed" {
		t.Errorf("jobs of this enrollment: %+v", c.Jobs)
	}
	if len(c.Record) == 0 ||
		!strings.Contains(c.Record[0].Line, "Joined as a Volunteer's Mac, at Qualification with publishing off") ||
		len(c.Audit) != 1 || c.Audit[0].Line != "@ravi · job j-air · boot linux-aurora 7.2" || len(c.Exec) != 1 ||
		c.Exec[0].Line != "@grace on vol-air: uname -a (refused: no Lease)" {
		t.Errorf("records: %+v %+v %+v", c.Record, c.Audit, c.Exec)
	}
	if c.LeaveSentence != "Leave: vol-air leaves the lab now, any job on it stops, and the lab is removed from it when it next reaches the lab" {
		t.Errorf("Leave: %q", c.LeaveSentence)
	}
	var commands []string
	for _, cmd := range c.Commands {
		commands = append(commands, cmd.Line)
	}
	same(t, "at the Mac", commands, []string{
		"sudo lab-agent window add mon-fri 19:00-07:00",
		"sudo lab-agent open --until 23:00",
		"sudo lab-agent access full",
		"sudo lab-agent publish on",
		"sudo lab-agent performance on",
		"sudo lab-agent notify --topic https://ntfy.sh/a-topic-of-yours",
		"sudo lab-agent notify --jobs on",
		"sudo lab-agent notify --reboot-warning off",
		"sudo lab-agent update",
		"sudo lab-agent leave",
	})
	linus.did("/my-macs/vol-air/pause", "sure", "yes")
	linus.did("/my-macs/vol-air/limit", "sure", "yes")
	paused := card()
	if paused.Window != "Paused here until you Resume" || paused.State != "Paused" || !paused.PausedHere ||
		!paused.Limited || paused.Holder != "" || paused.AccessLevel != "Qualification here, by your Limit; Full on the Mac" {
		t.Errorf("after Pause and Limit: %s %t %t %q %q", paused.State, paused.PausedHere, paused.Limited, paused.Holder, paused.AccessLevel)
	}
	linus.did("/my-macs/vol-air/resume")
	v.mu.Lock()
	v.d.AccessLevel, v.d.Publish, v.d.SnapshotEligible, v.d.JobNotices, v.d.NtfyOwnURL = api.AccessQualification, false, false, false, ""
	v.d.Window = nil
	v.d.Facts.AgentVersion = "0.13.0"
	v.mu.Unlock()
	linus.did("/my-macs/vol-air/remove-limit")
	off := card()
	if off.Limited || off.PausedHere || off.Schedule != "" || off.Window != "The Mac takes nothing until it has one." ||
		off.AccessLevel != "Qualification" || off.Publishing || off.Eligible || off.JobNotices || off.Agent != "0.13.0" ||
		off.LabAgent != "" || off.UpdateLine != "" {
		t.Errorf("after Resume and Remove limit: %q %q %q %q %q", off.Window, off.AccessLevel, off.Agent, off.LabAgent, off.UpdateLine)
	}
}

func TestMyMacsSaysWhoEndedAnEnrollment(t *testing.T) {
	l := myMacsLab(t)
	ravi := l.signedIn(maintainerID)
	ravi.did("/people/mark", "handle", "grace", "as", "invite")
	ravi.did("/people/mark", "handle", "edith", "as", "invite")
	grace, edith := l.signedIn(graceID), l.signedIn(edithID)
	grace.lent("shelf-mac")
	grace.lent("desk-mac")
	edith.lent("ediths-mac")

	mine := func() myMacs { return decodeInto[myMacs](t, grace.page("/api/my-macs")) }
	if m := mine(); m.Lends != 2 || m.Cap != 5 || m.AtCap || !m.Leave || m.Terms != nil || len(m.Cards) != 2 {
		t.Errorf("lending %d of %d, %d cards", m.Lends, m.Cap, len(m.Cards))
	}
	grace.did("/my-macs/desk-mac/leave", "device_id", l.s.dev("desk-mac").snapshot().ID, "sure", "yes")
	l.clock.Advance(time.Hour)
	ravi.did(personPath(graceID, "enrollments/shelf-mac/end"), "device_id", l.s.dev("shelf-mac").snapshot().ID, "sure", "yes")
	ravi.did(personPath(edithID, "enrollments/ediths-mac/end"), "device_id", l.s.dev("ediths-mac").snapshot().ID, "sure", "yes")

	m := mine()
	if len(m.Cards) != 0 || m.Lends != 0 {
		t.Error("ended enrollments still have cards")
	}
	same(t, "ended enrollments", m.Left, []leftMac{
		{Name: "shelf-mac", When: "2026-11-14 23:00 AEST", Who: "a Maintainer ended its enrollment"},
		{Name: "desk-mac", When: "2026-11-14 22:00 AEST", Who: "you left with it"},
	})
}
