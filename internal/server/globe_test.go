package server

import (
	"encoding/json"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestFleetGlobe(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	l.lrMember(graceID)
	l.signedIn(maintainerID)
	v := l.lrMac("desk", "j314s", func(d *api.Device) {
		d.Kind = api.KindVolunteer
		d.Volunteer = true
		d.VolunteerID = maintainerID
	})
	ask := func(who int64, method, path, body string, status int) string {
		t.Helper()
		w := l.withPass(l.key, who, method, path, body)
		if w.Code != status {
			t.Fatalf("%s %s: got %d (want %d) %.140s", method, path, w.Code, status, w.Body.String())
		}
		return w.Body.String()
	}
	save := func(who int64, id, city string, avatar bool, status int) {
		t.Helper()
		b, err := json.Marshal(globeBody{id, city, avatar})
		if err != nil {
			t.Fatal(err)
		}
		ask(who, "POST", "/api/macs/desk/globe", string(b), status)
	}
	save(ownerID, "d-desk", "1850147", true, 404)
	save(maintainerID, "d-previous", "1850147", true, 404)
	save(maintainerID, "d-desk", "35.68,139.69", true, 422)
	save(maintainerID, "d-desk", "1850147", true, 200)
	ordinary := ask(graceID, "GET", "/api/macs", "", 200)
	if strings.Contains(ordinary, `"globe"`) {
		t.Fatal("ordinary Fleet returned a globe record")
	}
	read := func() globePlace {
		t.Helper()
		body := ask(graceID, "GET", "/api/macs?globe=1", "", 200)
		var out macsShown
		if err := json.Unmarshal([]byte(body), &out); err != nil {
			t.Fatal(err)
		}
		for _, r := range out.Rows {
			for _, s := range r.Slots {
				for _, m := range s.Macs {
					if m.Name == "desk" && m.Globe != nil {
						return *m.Globe
					}
				}
			}
		}
		t.Fatal("missing globe record")
		return globePlace{}
	}
	if got := read(); !reflect.DeepEqual(got, globePlace{HostKey: pinKey(maintainerID), City: "1850147", AvatarID: maintainerID, Online: v.alive()}) {
		t.Fatalf("team saw %+v", got)
	}
	save(maintainerID, "d-desk", "", false, 200)
	if got := read(); !reflect.DeepEqual(got, globePlace{HostKey: pinKey(maintainerID), Online: v.alive()}) {
		t.Fatalf("after withdrawal %+v", got)
	}
	save(maintainerID, "d-desk", "2174003", true, 200)
	if _, err := l.s.leave(v, "test"); err != nil {
		t.Fatal(err)
	}
	if settings, err := l.s.store.globeSettings("d-desk"); err != nil || settings.City != "" || settings.Avatar {
		t.Fatalf("left: %+v %v", settings, err)
	}
	save(maintainerID, "d-desk", "1850147", true, 404)
}

func TestFleetGlobeLabHost(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	l.lrMaintainer()
	l.lrMember(graceID)
	v := l.lrMac("bench", "j314s", nil)
	admin, _ := l.s.person(ownerID)
	data := l.s.view(v)
	edit := func(account int64, city string, avatar bool) {
		t.Helper()
		body, _ := json.Marshal(globeBody{DeviceID: data.ID, City: city, Avatar: avatar})
		w := l.withPass(l.key, account, "POST", "/api/macs/bench/globe", string(body))
		if w.Code != 200 {
			t.Fatalf("got %d %.120s", w.Code, w.Body.String())
		}
	}
	read := func() *globePlace { return l.s.globeOf(admin, v, data, macRow{Kind: "Lab-owned"}) }
	edit(maintainerID, "1850147", true)
	if got := read(); got.Host == "" || got.AvatarID != maintainerID || !got.OtherHost {
		t.Fatalf("host %+v", got)
	}
	if _, err := l.s.store.db.Exec("UPDATE devices SET globe_basis='handle' WHERE id=?", data.ID); err != nil {
		t.Fatal(err)
	}
	if got := read(); got.Basis != "handle" {
		t.Fatalf("missing basis: %+v", got)
	}
	edit(ownerID, "4831725", false)
	if got := read(); got.Host != "" || got.AvatarID != 0 || got.City != "4831725" || got.Basis != "" {
		t.Fatalf("moved another host: %+v", got)
	}
	edit(maintainerID, "1850147", true)
	if err := l.s.setMaintainer(maintainerID, false); err != nil {
		t.Fatal(err)
	}
	if got := read(); got.AvatarID != 0 || got.City != "" {
		t.Fatalf("after role removal: %+v", got)
	}
	// A previous release may remove the role without clearing the share.
	if _, err := l.s.store.db.Exec("UPDATE devices SET globe_host=?,globe_city='1850147',globe_basis='handle' WHERE id=?", maintainerID, data.ID); err != nil {
		t.Fatal(err)
	}
	if got := read(); got.City != "" || got.Basis != "" || got.AvatarID != 0 || got.HostKey != "" {
		t.Fatalf("stale share: %+v", got)
	}
}

func TestFleetGlobeProfileAndLease(t *testing.T) {
	l := newPassLab(t)
	l.lrMember(graceID)
	l.signedIn(ownerID)
	l.signedIn(linusID)
	ask := func(id int64, method, path, body string) string {
		t.Helper()
		w := l.withPass(l.key, id, method, path, body)
		if w.Code != 200 {
			t.Fatalf("%s: %d %.120s", path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	body := `{"city":"4736286","avatar":true}`
	denied := l.withPass(l.key, linusID, "POST", "/api/me/globe", body)
	if denied.Code == 200 {
		t.Fatal("viewer outside the M team could set a personal pin")
	}
	ask(graceID, "POST", "/api/me/globe", body)
	if strings.Contains(ask(ownerID, "GET", "/api/macs", ""), "globe_people") {
		t.Fatal("ordinary Fleet leaked a profile")
	}
	roster := func() []globePerson {
		var out macsShown
		if err := json.Unmarshal([]byte(ask(ownerID, "GET", "/api/macs?globe=1", "")), &out); err != nil {
			t.Fatal(err)
		}
		return out.GlobePeople
	}
	if people := roster(); len(people) != 1 || people[0].AvatarID != graceID || people[0].City != "4736286" {
		t.Fatalf("without Macs: %+v", people)
	}
	v := l.lrMac("loan", "j314s", nil)
	viewer, _ := l.s.person(ownerID)
	data := l.s.view(v)
	verify := func(lease *api.Lease, want string) {
		t.Helper()
		data.Lease = lease
		data.Facts.MemoryKiB = 15500000
		row := l.s.macRow(v, data, viewer, false)
		got := l.s.globeOf(viewer, v, data, row)
		if got.MemoryKiB != data.Facts.MemoryKiB || got.Online != data.Alive {
			t.Fatal("missing machine details")
		}
		if want != "" && (got.Expires != lease.Expires.UnixMilli() || got.Extended != lease.Extended) || want == "" && (got.Expires != 0 || got.Extended) {
			t.Fatalf("wrong Lease timing: %+v", got)
		}
		if got.Borrower != want || got.City != "" || got.Host != "" {
			t.Fatalf("lease changed placement or used the wrong identity: %+v", got)
		}
	}
	now := l.s.now()
	verify(&api.Lease{AccountID: graceID, Holder: "not-the-account", Expires: now.Add(time.Hour)}, "grace")
	verify(&api.Lease{Holder: "grace", Expires: now.Add(time.Hour)}, "")
	verify(&api.Lease{AccountID: graceID, Expires: now.Add(-time.Minute)}, "")
	verify(&api.Lease{AccountID: graceID, Expires: now.Add(-time.Minute), Extended: true}, "grace")
	verify(nil, "")
	ask(graceID, "POST", "/api/me/globe", `{"city":"","avatar":false}`)
	if len(roster()) != 0 {
		t.Fatal("profile survived withdrawal")
	}
	ask(graceID, "POST", "/api/me/globe", body)
	if err := l.s.store.setMark(graceID, "m_team", false); err != nil {
		t.Fatal(err)
	}
	// The form reached the handler before removal and only now writes.
	req := httptest.NewRequest("POST", "/api/me/globe", strings.NewReader("city=4736286&avatar=yes"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	stale := &signedIn{Person: Person{AccountID: graceID, MTeam: true}}
	out := httptest.NewRecorder()
	l.s.pGlobeProfile(out, req.WithContext(withPerson(req.Context(), stale)))
	if out.Code != 404 {
		t.Fatalf("stale form wrote a pin: %d", out.Code)
	}
	l.lrMark(graceID)
	if len(roster()) != 0 {
		t.Fatal("profile survived removal from team")
	}
}

func TestFleetGlobePlayback(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	l.lrMember(graceID)
	v := l.lrMac("desk", "j314s", nil)
	start := l.s.now().UTC()
	id := v.snapshot().ID
	if err := l.s.store.addMacEvent(id, macEvent{Time: start, Mac: "desk", Event: macJoined}); err != nil {
		t.Fatal(err)
	}
	v.setState(api.StateBusy, "")
	l.clock.Advance(time.Minute)
	lease := &api.Lease{AccountID: graceID, Holder: "private label", Expires: start.Add(time.Hour)}
	l.s.recordLease("desk", id, lease, api.LeaseTaken, Person{}, "private note")
	v.setState(api.StateOffline, "")
	l.clock.Advance(2 * time.Minute)
	l.s.recordLease("desk", id, lease, api.LeaseReleased, Person{}, "")
	l.s.recordLease("desk", "old-desk", lease, api.LeaseTaken, Person{}, "")
	l.clock.Advance(time.Second)
	stopLabd(t, l.s)
	l.clock.Advance(8 * 24 * time.Hour)
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	live := l.withPass(l.key, ownerID, "GET", "/api/macs?globe=live", "")
	if live.Code != 200 || !strings.Contains(live.Body.String(), `"globe":`) || strings.Contains(live.Body.String(), `"history":`) || strings.Contains(live.Body.String(), `"leases":`) {
		t.Fatal("live refresh must include the map but omit playback records")
	}
	w := l.withPass(l.key, ownerID, "GET", "/api/macs?globe=1", "")
	if w.Code != 200 || strings.Contains(w.Body.String(), "private label") || strings.Contains(w.Body.String(), "private note") {
		t.Fatal("map showed private fields or failed")
	}
	var data macsShown
	if err := json.Unmarshal(w.Body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	var g *globePlace
	for _, row := range data.Rows {
		for _, slot := range row.Slots {
			for _, m := range slot.Macs {
				if m.Name == "desk" {
					g = m.Globe
				}
			}
		}
	}
	if g == nil || g.Joined != start.UnixMilli() || len(g.History) != 2 || g.History[0].State != "busy" || g.History[1].State != "offline" || g.History[1].End != start.Add(3*time.Minute+time.Second).UnixMilli() {
		t.Fatalf("map history: %+v", g)
	}
	if len(g.Leases) != 1 || g.Leases[0].Borrower != "grace" || g.Leases[0].Start != start.Add(time.Minute).UnixMilli() || g.Leases[0].End != start.Add(3*time.Minute).UnixMilli() {
		t.Fatalf("lease history: %+v", g.Leases)
	}
	if len(data.Timeline.Macs) != 1 || len(data.Timeline.Macs[0].Intervals) != 0 {
		t.Fatal("table history must remain 24 hours")
	}
	l.clock.Advance(31 * 24 * time.Hour)
	if err := l.s.saveFleetHistory(); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := l.s.store.db.QueryRow("SELECT count(*) FROM globe_intervals WHERE device_id=? AND ended<=?", id, l.s.now().Add(-30*24*time.Hour).UnixNano()).Scan(&count); err != nil || count != 0 {
		t.Fatalf("map history retained %d stale rows, %v", count, err)
	}
}

func TestMapLeaseExtensionAndIdentity(t *testing.T) {
	l := newPassLab(t)
	l.lrMember(graceID)
	start := l.s.now()
	for i, event := range []string{api.LeaseTaken, api.LeaseRenewed, api.LeaseExtended, api.LeaseExpired, api.LeaseTaken} {
		account := int64(graceID)
		if i == 4 {
			account = 0
		}
		until := start.Add(time.Duration(i+1) * time.Hour)
		if event == api.LeaseExtended || event == api.LeaseExpired {
			until = start.Add(2 * time.Hour)
		}
		if err := l.s.store.addLeaseEvent("desk", api.LeaseEvent{Time: start.Add(time.Duration(i) * time.Hour), Event: event, AccountID: account, Holder: "label", Until: until}); err != nil {
			t.Fatal(err)
		}
	}
	var g globePlace
	if err := l.s.store.globeRecords(&g, "desk", start.Add(90*time.Minute), start.Add(6*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if len(g.Leases) != 3 || g.Leases[0].Borrower != "grace" || g.Leases[0].Start != start.Add(90*time.Minute).UnixMilli() || g.Leases[1].End != start.Add(3*time.Hour).UnixMilli() || g.Leases[2].Borrower != "" {
		t.Fatalf("wrong identity or slice %+v", g)
	}
}

func TestMapBlockBeforeRetirement(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	l.signedIn(graceID)
	v := l.lrMac("desk", "j314s", func(d *api.Device) {
		d.Kind, d.Volunteer, d.VolunteerID = api.KindVolunteer, true, graceID
	})
	save := func() {
		t.Helper()
		if _, err := l.s.store.db.Exec("UPDATE devices SET globe_city='1850147', globe_avatar=1, globe_basis='profile' WHERE id='d-desk'"); err != nil {
			t.Fatal(err)
		}
	}
	save()
	if err := l.s.store.block(graceID, ownerID, "", l.s.now()); err != nil {
		t.Fatal(err)
	}
	if p, err := l.s.store.globeSettings("d-desk"); err != nil || p.City != "" || p.Avatar {
		t.Fatalf("Block retained sharing: %+v %v", p, err)
	}
	save() // simulate a previous release with an uncleared enrollment
	admin, _ := l.s.person(ownerID)
	g := l.s.globeOf(admin, v, l.s.view(v), macRow{Volunteer: "grace"})
	if g == nil || g.HostKey != "" || g.City != "" || g.AvatarID != 0 || g.Basis != "" {
		t.Fatalf("blocked Volunteer: %+v", g)
	}
}

func TestMapFirstCheckAndLateExtension(t *testing.T) {
	l := newPassLab(t)
	start := l.s.now()
	v := l.lrMac("desk", "j314s", func(d *api.Device) {
		d.State, d.LastSeen, d.KnownGood = api.StateNew, time.Time{}, ""
	})
	v.mu.Lock()
	state := v.mapStateLocked(start)
	v.mu.Unlock()
	if state != "baseline" {
		t.Fatalf("before the first check: %s", state)
	}
	for i, event := range []string{api.LeaseTaken, api.LeaseExpired, api.LeaseExtended} {
		e := api.LeaseEvent{Time: start.Add(time.Duration(i) * time.Hour), Event: event, AccountID: graceID, Until: start.Add(time.Hour)}
		if err := l.s.store.addLeaseEvent("desk", e); err != nil {
			t.Fatal(err)
		}
	}
	for _, offset := range []int{0, 90, 150} {
		var g globePlace
		if err := l.s.store.globeRecords(&g, "desk", start.Add(time.Duration(offset)*time.Minute), start.Add(4*time.Hour)); err != nil {
			t.Fatal(err)
		}
		if offset == 0 && len(g.Leases) != 1 || offset != 0 && len(g.Leases) != 0 {
			t.Fatalf("late extension reopened a Lease at %d: %+v", offset, g.Leases)
		}
	}
}

func TestFleetPublicMacPortraitIsNotSharing(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	l.lrMember(graceID)
	admin, _ := l.s.person(ownerID)
	v := l.lrMac("bench", "j314s", nil)
	d := l.s.view(v)
	row := macRow{Kind: "Lab-owned", Handle: &api.MacHandle{Handle: "grace"}, handleAccount: graceID}
	g := l.s.globeOf(admin, v, d, row)
	if g.HandleKey != pinKey(graceID) || g.HandleAvatarID != graceID || g.Host != "" || g.HostKey != "" || g.AvatarID != 0 || g.City != "" {
		t.Fatalf("Mac handle must supply only the public portrait: %+v", g)
	}
	d.Kind, d.Volunteer, d.VolunteerID = api.KindVolunteer, true, graceID
	if g := l.s.globeOf(admin, v, d, row); g.HandleAvatarID != 0 || g.AvatarID != 0 {
		t.Fatal("used the Mac handle for a Volunteer")
	}
	if _, err := l.s.store.db.Exec("UPDATE people SET forget_asked=1 WHERE account_id=?", graceID); err != nil {
		t.Fatal(err)
	}
	if g := l.s.globeOf(admin, v, l.s.view(v), row); g.HandleAvatarID != 0 || g.HandleKey != "" {
		t.Fatal("showed a handle after a request to be forgotten")
	}
}
