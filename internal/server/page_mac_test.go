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
	if a := live(member, "m1-pro"); a.Live != nil || a.Fence == nil {
		t.Error("Live without the member's Lease")
	}
	if a := live(volunteer, "vol-air"); a.Live == nil || !a.Live.ViewOnly || a.Live.Reset != nil {
		t.Error("the Volunteer's Live must be view only")
	}
	member.mustLease("m1-pro", "grace", 0)
	if a := live(member, "m1-pro"); a.Live == nil || a.Fence != nil {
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
	if len(slots) != 3 || slots[0].Chip != "M2" || slots[1].Chip != "M2 Pro" || slots[2].Chip != "M2 Max" || len(slots[2].Macs) != 1 || slots[2].Macs[0].Name != "max" {
		t.Fatalf("M2 slots: %+v", slots)
	}
	l.lrMac("studio", "j475d", nil)
	p = fleetFor(t, grace, "")
	if len(p.Rows[1].Slots) != 4 || p.Rows[1].Slots[3].Chip != "M2 Ultra" {
		t.Fatal("missing Ultra")
	}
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
	rows := func(b *browser) map[string]macRow {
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
	a := rows(owner)
	if a["m1-pro"].Cable != api.CableSighted || a["m2-max"].Cable != api.CableNotSighted || a["vol-air"].Cable != "" || a["vol-air"].Menu.Reset || a["m2-max"].Menu.ResetWhy == "" {
		t.Error("wrong cable or reset on Fleet")
	}
	if !a["m1-pro"].Menu.Reset || rows(ravi)["m1-pro"].Menu.Reset || rows(grace)["m1-pro"].Menu.Reset {
		t.Error("only Admin can reset a free Mac")
	}
	grace.mustLease("m1-pro", "grace", 0)
	menu := rows(grace)["m1-pro"].Menu
	if !menu.Reset || menu.ResetSentence != hardResetSentence("m1-pro") || rows(owner)["m1-pro"].Menu.Reset {
		t.Error("only the holder can reset a leased Mac")
	}
	live := decodeInto[macPageData](t, grace.macPage("m1-pro", "live")).Live
	if live == nil || live.Reset == nil || live.Reset.Sentence != menu.ResetSentence {
		t.Error("missing Live reset")
	}
	mini.unplug(portLeft)
	l.s.sight(context.Background())
	if rows(owner)["m2-max"].Cable != api.CableNone {
		t.Error("unplugged cable")
	}
	mini.stop(true)
	l.s.sight(context.Background())
	if r := rows(grace)["m1-pro"]; r.Cable != api.CableSighted || r.NoHardReset == "" || r.Menu.ResetWhy == "" {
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
