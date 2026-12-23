package server

import (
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
