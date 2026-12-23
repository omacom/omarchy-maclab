package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// macPage is the Mac JSON returned for this viewer.
func (b *browser) macPage(mac, tab string) string {
	b.l.t.Helper()
	target := "/api/macs/" + mac
	if tab != "" {
		target += "?tab=" + tab
	}
	w := b.do("GET", target, "")
	if w.Code != http.StatusOK {
		b.l.t.Fatalf("GET %s: %d", target, w.Code)
	}
	return w.Body.String()
}

// macJob leaves a job the Mac ran, asked for by this handle.
func (l *signInLab) macJob(mac, id, by string, at time.Time) {
	l.t.Helper()
	j := &api.Job{ID: id, Spec: api.JobSpec{Device: mac, Kernel: strings.Repeat("ab", 32)}, DeviceID: l.s.dev(mac).snapshot().ID,
		State: api.JobDone, Outcome: api.OutcomePass, Created: at, Updated: at, Maintainer: by}
	if err := l.s.store.saveJob(j); err != nil {
		l.t.Fatal(err)
	}
}

func TestMacLiveRightsAndRecords(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", func(d *api.Device) { d.OOB = &api.OOBConfig{Driver: "fake"} })
	l.lrMac("vol-air", "j313", lrVolunteers(api.AccessFull, l.s.now().Add(2*time.Hour)))
	l.lrLend("vol-air", lrLinus)
	member, volunteer := l.lrMember(lrGrace), l.signedIn(lrLinus)
	live := func(b *browser, mac string) macPageData {
		t.Helper()
		var answer macPageData
		if err := json.Unmarshal([]byte(b.macPage(mac, "live")), &answer); err != nil {
			t.Fatal(err)
		}
		return answer
	}
	if a := live(member, "m1-pro"); a.Tab != "live" || a.Stream != "/api/stream?device=m1-pro" || a.Live != nil ||
		a.Fence == nil || !a.Fence.CanLease || a.Fence.Why != "" {
		t.Error("Live without the member's Lease")
	}
	if a := live(volunteer, "vol-air"); a.Live == nil || !a.Live.ViewOnly || a.Live.Reset != nil ||
		a.Live.NotNow != "vol-air is a Volunteer's Mac: at any Access level its screen and live journal are shown only while a job or lease holds it inside its Availability window" {
		t.Error("the Volunteer's Live must be view only")
	}
	member.mustLease("vol-air", "grace", 0)
	if a := live(volunteer, "vol-air"); a.Live == nil || !a.Live.ViewOnly || a.Live.NotNow != "" {
		t.Errorf("Volunteer under a Lease: %+v", a.Live)
	}
	member.mustLease("m1-pro", "grace", 0)
	l.gh.AddUser(edithID, "edith")
	if a := live(l.lrMember(edithID), "m1-pro"); a.Live != nil || a.Fence == nil || a.Fence.CanLease || a.Fence.Holder != "grace" ||
		a.Fence.Until != "Sun 02:00 AEST" {
		t.Errorf("another member: %+v", a.Fence)
	}
	if a := live(member, "m1-pro"); a.Live == nil || a.Fence != nil || a.Live.API != "/api/devices/m1-pro" ||
		a.Live.ViewOnly || a.Live.Until != "2026-11-14T16:00:00Z" {
		t.Error("no Live under the member's own Lease")
	}
	for _, b := range []*browser{l.lrMaintainer(), l.signedIn(ownerID)} {
		for _, tab := range []string{"", "live", "records"} {
			answer := strings.ToLower(b.macPage("m1-pro", tab))
			for _, word := range []string{"serial", "console", "shell", "xterm"} {
				if strings.Contains(answer, word) {
					t.Errorf("tab %q exposes %q", tab, word)
				}
			}
		}
	}
}

// resetLab is a lab of people and pages beside the mini's controller: the
// Lab-owned m1-pro shows its name on the right port, the Lab-owned m2-max
// is on the left and shows none, and vol-air is linus's.
func resetLab(t *testing.T) (*signInLab, *fakeMini) {
	t.Helper()
	mini := newFakeMini(t)
	l := pagesLab(t, func(c *Config) { c.OOB, c.SightEvery = mini.client, time.Hour })
	l.gh.AddUser(lrGrace, "grace")
	l.gh.AddUser(lrLinus, "linus")
	l.lrMac("m1-pro", "j316s", nil)
	l.lrMac("m2-max", "j414c", nil)
	l.lrMac("vol-air", "j313", lrVolunteers(api.AccessFull, l.s.now().Add(2*time.Hour)))
	l.lrLend("vol-air", lrLinus)
	mini.plug(portRight, nil, "m1-pro", productM1Pro)
	mini.plug(portLeft, nil, "", productM2Max)
	l.s.sight(context.Background())
	return l, mini
}

func fleetFor(t *testing.T, b *browser, query string) macsShown {
	t.Helper()
	w := b.do("GET", "/api/macs"+query, "")
	if w.Code != 200 {
		t.Fatalf("fleet: %d", w.Code)
	}
	return decodeInto[macsShown](t, w.Body.String())
}

func TestFleetGroupsPicturesAndLeases(t *testing.T) {
	l := leaseLab(t)
	for name, board := range map[string]string{"pro-14": "j314s", "other": "j314c", "max": "j414c", "neo": "j700", "odd": "j999", "blank": ""} {
		l.lrMac(name, board, nil)
	}
	grace, ravi := l.lrMember(lrGrace), l.lrMaintainer()
	p := fleetFor(t, grace, "")
	admin := fleetFor(t, ravi, "")
	if !p.Lend || p.Enroll || admin.Lend || !admin.Enroll {
		t.Error("wrong Lend or Enroll rights")
	}
	var groups []string
	for _, r := range p.Rows {
		groups = append(groups, r.Row)
	}
	same(t, "Chip rows", groups, []string{"M1", "M2", "Neo (A18 Pro)", "Board unknown"})
	if len(p.Rows) != 4 {
		return
	}
	slots := p.Rows[1].Slots
	if len(slots) != 3 || !slots[0].Made || !slots[1].Made || len(slots[0].Macs) != 0 || len(slots[1].Macs) != 0 ||
		slots[0].Chip != "M2" || slots[1].Chip != "M2 Pro" || slots[2].Chip != "M2 Max" || len(slots[2].Macs) != 1 ||
		slots[2].Macs[0].Name != "max" {
		t.Fatalf("M2 slots: %+v", slots)
	}
	var unknown []string
	for _, slot := range p.Rows[3].Slots {
		for _, m := range slot.Macs {
			unknown = append(unknown, m.Name)
		}
	}
	same(t, "unknown boards", unknown, []string{"blank", "odd"})
	l.lrMac("m4", "j773g", nil)
	l.lrMac("studio", "j475d", nil)
	p = fleetFor(t, grace, "")
	if len(p.Rows[1].Slots) != 4 || p.Rows[1].Slots[3].Chip != "M2 Ultra" {
		t.Fatal("missing Ultra")
	}
	var chips []string
	for _, row := range p.Rows {
		if row.Row == "M4" {
			for _, slot := range row.Slots {
				chips = append(chips, slot.Chip)
				if !slot.Made {
					t.Errorf("no board for %s", slot.Chip)
				}
			}
		}
	}
	same(t, "M4 slots", chips, []string{"M4", "M4 Pro", "M4 Max"})
	pics := map[string]string{}
	for _, r := range p.Rows {
		for _, s := range r.Slots {
			for _, m := range s.Macs {
				pics[m.Name] = m.Picture
			}
		}
	}
	if pics["pro-14"] != "pro-14" || pics["other"] != "pro-14" || pics["studio"] != "studio" {
		t.Errorf("pictures: %v", pics)
	}
	grace.mustLease("max", "grace@laptop", 0)
	ravi.mustLease("neo", "ravi", 0)
	leased := fleetFor(t, grace, "?show=leased").Rows
	if len(leased) != 1 || len(leased[0].Slots) != 1 || leased[0].Slots[0].Chip != "M2 Max" || len(leased[0].Slots[0].Macs) != 1 {
		t.Fatalf("leased rows: %+v", leased)
	}
	m := leased[0].Slots[0].Macs[0]
	if !m.Mine || m.CanLease || !m.Menu.Live || m.Name != "max" {
		t.Errorf("holder's row: %+v", m)
	}
}

func TestFleetCableAndResetRights(t *testing.T) {
	l, mini := resetLab(t)
	grace, ravi, owner := l.lrMember(lrGrace), l.lrMaintainer(), l.signedIn(ownerID)
	a := fleetMacs(t, owner)
	if a["m1-pro"].Cable != api.CableSighted || a["m2-max"].Cable != api.CableNotSighted || a["vol-air"].Cable != "" || a["vol-air"].Menu.Reset || a["m2-max"].Menu.ResetWhy == "" {
		t.Error("wrong cable or reset on Fleet")
	}
	if !a["m1-pro"].Menu.Reset || fleetMacs(t, ravi)["m1-pro"].Menu.Reset || fleetMacs(t, grace)["m1-pro"].Menu.Reset {
		t.Error("only Admin can reset a free Mac")
	}
	grace.mustLease("m1-pro", "grace", 0)
	menu := fleetMacs(t, grace)["m1-pro"].Menu
	if !menu.Reset || menu.ResetSentence != hardResetSentence("m1-pro") || fleetMacs(t, owner)["m1-pro"].Menu.Reset {
		t.Error("only the holder can reset a leased Mac")
	}
	live := decodeInto[macPageData](t, grace.macPage("m1-pro", "live")).Live
	if live == nil || live.Reset == nil || live.Reset.Sentence != menu.ResetSentence {
		t.Error("missing Live reset")
	}
	mini.unplug(portLeft)
	l.s.sight(context.Background())
	if fleetMacs(t, owner)["m2-max"].Cable != api.CableNone {
		t.Error("unplugged cable")
	}
	mini.stop(true)
	l.s.sight(context.Background())
	if r := fleetMacs(t, grace)["m1-pro"]; r.Cable != api.CableSighted || r.NoHardReset == "" || r.Menu.ResetWhy == "" {
		t.Error("lost controller")
	}
}

func TestRecordsHoldsTheLeaseRecordTheMacsRecordTheAuditLogAndTheExecRecord(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("vol-air", "j313", lrVolunteers(api.AccessFull, l.s.now().Add(6*time.Hour)))
	l.lrLend("vol-air", lrGrace)
	grace, linus, ravi := l.lrMember(lrGrace), l.lrMember(lrLinus), l.lrMaintainer()
	linus.mustLease("vol-air", "linus@desk", 0)
	l.clock.Advance(time.Minute)
	if code, body := ravi.release("vol-air", "?force=1&why=needed+for+the+release"); code >= 300 {
		t.Fatalf("ending the Lease: %d %s", code, body)
	}
	at := l.s.now()
	entries := []api.AuditEntry{
		{Time: at, Maintainer: "ravi", Job: "j-77", Action: "boot linux-aurora 7.2", End: 10},
		{Time: at.Add(time.Second), Maintainer: "linus", Action: "lab exec: uname -a", Refused: "the Access level is Qualification", End: 20},
	}
	l.s.dev("vol-air").copyAudit(entries)

	for b, allowed := range map[*browser]bool{ravi: true, grace: true, linus: false} {
		raw := b.macPage("vol-air", "records")
		page := decodeInto[macPageData](t, raw)
		if len(page.Leases) < 2 || page.Leases[0].When != whenDay(at) || !strings.Contains(page.Leases[0].Line, "@linus's Lease on vol-air was ended by @ravi: needed for the release") || !strings.Contains(page.Leases[1].Line, "@linus took a Lease on vol-air") {
			t.Errorf("Lease record: %+v", page.Leases)
		}
		if page.ShowAudit != allowed || strings.Contains(raw, "uname -a") != allowed || !allowed && len(page.Audit) != 0 {
			t.Error("wrong Audit log access")
		}
		if allowed && (len(page.Audit) != 2 || !strings.Contains(page.Audit[0].Line, "REFUSED lab exec: uname -a (the Access level is Qualification)") || !strings.Contains(page.Audit[1].Line, "boot linux-aurora 7.2") || !strings.Contains(page.Audit[1].Line, "job j-77")) {
			t.Errorf("Audit log: %+v", page.Audit)
		}
	}
}

func TestMacOverview(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("m1-pro", "j316s", func(d *api.Device) { d.Facts.AgentVersion = "0.2.0" })
	windowEnd := l.s.now().Add(2 * time.Hour)
	l.lrMac("vol-air", "j313", lrVolunteers(api.AccessQualification, windowEnd))
	l.lrLend("vol-air", lrLinus)
	grace := l.lrMember(lrGrace)
	linus := l.signedIn(lrLinus)
	l.macJob("m1-pro", "j-older", "ravi", l.s.now().Add(-2*time.Hour))
	l.macJob("m1-pro", "j-newer", "grace", l.s.now().Add(-time.Hour))
	l.macJob("vol-air", "j-air", "ravi", l.s.now().Add(-time.Hour))
	l.pjJob("j-earlier", "vol-air", maintainerID, "ravi", l.s.now().Add(-2*time.Hour), func(j *api.Job) { j.DeviceID = "d-earlier" })
	if jobs := decodeInto[macPageData](t, grace.macPage("vol-air", "")).Jobs; len(jobs) != 2 ||
		jobs[1].ID != "j-earlier" {
		t.Errorf("member's history: %+v", jobs)
	}

	p := decodeInto[macPageData](t, grace.macPage("m1-pro", ""))
	m, f := p.Mac, p.Facts
	if p.Back != "/macs" || p.BackLabel != "Macs" || p.Tab != "overview" || !p.Team ||
		m.Configuration != "j316s, 10 CPU and 16 GPU cores" || m.Kind != "Lab-owned" || m.State != "Free" || !m.CanLease ||
		m.Holder != "" || f.AccessLevel != "Full" || f.KnownGood != "7.1.12-known-good" || f.Kernel != "7.1.12-known-good" ||
		f.Agent != "0.2.0" {
		t.Errorf("overview: %+v %+v", m, f)
	}
	if len(p.Jobs) != 2 || p.Jobs[0].ID != "j-newer" || p.Jobs[0].By != "grace" || p.Jobs[0].State != "Passed" ||
		p.Jobs[0].What != "Boot kernel abababababab" || p.Jobs[1].ID != "j-older" || p.Jobs[1].By != "ravi" {
		t.Errorf("jobs: %+v", p.Jobs)
	}
	grace.mustLease("m1-pro", "grace", 0)
	held := decodeInto[macPageData](t, grace.macPage("m1-pro", "")).Mac
	if !held.Mine || held.CanLease || held.State != "Leased" || held.Holder != "grace" || held.HolderKind != "M team" ||
		held.Until != "Sun 02:00 AEST" {
		t.Errorf("held: %+v", held)
	}
	air := decodeInto[macPageData](t, linus.macPage("vol-air", ""))
	if air.Back != "/my-macs" || air.BackLabel != "My Macs" || air.Team || air.Mac.CanLease ||
		air.Mac.Kind != "Volunteer's" || air.Mac.Volunteer != "linus" || air.Facts.AccessLevel != "Qualification" ||
		air.Facts.Window != "open until Sun 00:00 AEST" || len(air.Jobs) != 1 || air.Jobs[0].ID != "j-air" {
		t.Errorf("Volunteer: %+v %+v %+v", air.Mac, air.Facts, air.Jobs)
	}
}

func fleetMacs(t *testing.T, b *browser) map[string]macRow {
	t.Helper()
	out := map[string]macRow{}
	for _, r := range fleetFor(t, b, "").Rows {
		for _, s := range r.Slots {
			for _, m := range s.Macs {
				out[m.Name] = m
			}
		}
	}
	return out
}

func TestFleetLeaseReasons(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("busy", "j316s", func(d *api.Device) { d.State, d.ActiveJob = api.StateBusy, "j-busy" })
	l.pjJob("j-busy", "busy", lrGrace, "grace", l.s.now(), func(j *api.Job) { j.State, j.Outcome = api.JobTesting, "" })
	l.lrMac("new-mac", "j274", func(d *api.Device) { d.KnownGood = "" })
	l.lrMac("vol-closed", "j293", lrVolunteers(api.AccessQualification, time.Time{}))
	l.lrMac("pro-a", "j316s", nil)
	l.lrMac("pro-b", "j316s", nil)
	l.lrMac("max-a", "j414c", nil)
	l.lrMac("max-b", "j414c", nil)
	l.lrMac("free", "j473", nil)
	grace, linus, ravi := l.lrMember(lrGrace), l.lrMember(lrLinus), l.lrMaintainer()
	grace.mustLease("pro-a", "grace@laptop", 0)
	grace.mustLease("max-a", "grace@laptop", 0)

	linus.mustLease("free", "linus@desk", 0)
	const busy = "running a job; it takes a Lease once the job ends"
	held := l.s.dev("pro-a")
	held.mu.Lock()
	held.d.State, held.d.ActiveJob = api.StateBusy, "j-held"
	held.mu.Unlock()
	rows := fleetMacs(t, grace)
	if m := rows["pro-a"]; !m.Mine || m.CanLease || !m.Menu.Live {
		t.Errorf("busy holder: %+v", m)
	}
	for name, why := range map[string]string{
		"busy":       busy,
		"new-mac":    "has not passed its baseline",
		"vol-closed": "outside its Availability window",
		"pro-b":      "you hold pro-a, the same Configuration",
		"max-b":      "you hold max-a, and its core counts are unknown: the two count as the same Configuration until the lab reads them",
		"free":       "leased by @linus until Sun 02:00 AEST",
	} {
		if m := rows[name]; m.CanLease || m.Why != why {
			t.Errorf("%s: CanLease %t, why %q", name, m.CanLease, m.Why)
		}
	}
	ravi.mustLease("pro-b", "ravi@mini", 0)
	l.lrMac("pro-c", "j316s", nil)
	admin := fleetMacs(t, ravi)
	if m := admin["pro-c"]; !m.CanLease || m.Warning != "you hold pro-b, the same Configuration: an M team member would be refused" {
		t.Errorf("Maintainer: %+v", m)
	}
	for name, why := range map[string]string{"new-mac": "has not passed its baseline", "busy": busy} {
		if m := admin[name]; m.CanLease || m.Why != why {
			t.Errorf("Maintainer: %+v", m)
		}
	}
	for _, b := range []*browser{grace, ravi} {
		if m := decodeInto[macPageData](t, b.macPage("busy", "")).Mac; m.CanLease || m.Why != busy {
			t.Errorf("busy overview: %+v", m)
		}
	}
	if f := decodeInto[macPageData](t, grace.macPage("busy", "live")).Fence; f == nil || f.CanLease || f.Why != busy {
		t.Errorf("busy Live: %+v", f)
	}
	for _, m := range []macMenu{rows["busy"].Menu, admin["busy"].Menu} {
		if m.CancelJob != "j-busy" ||
			m.CancelSentence != "Cancel: job j-busy on busy stops, and a Mac it booted returns to its Known-good kernel" {
			t.Errorf("cancel: %+v", m)
		}
	}
	if m := fleetMacs(t, linus)["busy"].Menu; m.CancelJob != "" || m.CancelSentence != "" {
		t.Errorf("another member: %+v", m)
	}
}

func TestFleetNeedsHandsFirst(t *testing.T) {
	l := leaseLab(t)
	l.lrMac("a-free", "j473", nil)
	l.lrMac("b-new", "j473", func(d *api.Device) { d.KnownGood = "" })
	l.lrMac("c-stuck", "j473", func(d *api.Device) {
		d.State, d.StateReason = api.StateNeedsHands, "did not come back after a Hard reset"
	})
	l.lrMac("d-recovering", "j473", func(d *api.Device) { d.State = api.StateRecovering })

	p := fleetFor(t, l.lrMaintainer(), "")
	same(t, "Needs hands", p.NeedsHands, []handsRow{{Name: "c-stuck", Why: "did not come back after a Hard reset"}})
	var order []string
	for _, r := range p.Rows {
		for _, s := range r.Slots {
			for _, m := range s.Macs {
				order = append(order, m.Name+" "+m.State)
			}
		}
	}
	same(t, "Macs by state", order, []string{"c-stuck Needs hands", "d-recovering Recovering", "b-new Needs baseline", "a-free Free"})
}
