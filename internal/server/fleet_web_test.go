package server

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestFleetWeb(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(maintainerID)
	l.signedIn(ownerID)
	v := l.lrMac("m1-pro", "j316s", nil)
	v.heartbeat(api.Checkin{BootID: "first", Kernel: lrKnownGood})
	l.macJob("m1-pro", "j-log", "ravi", l.s.now())
	j, err := l.s.store.job("j-log")
	if err != nil {
		t.Fatal(err)
	}
	j.Result.Booted, j.Result.BootSeconds = true, 7
	for i := 0; i < 600; i++ {
		j.Events = append(j.Events, api.JobEvent{Msg: "<b>same</b>\nsecond"})
	}
	j.Events[256].Msg = "after"
	j.Events[0].Msg = "staged aurora as boot"
	j.AccountID = maintainerID
	j.Spec.Holder = "private-label"
	j.Result.BootCmdline = "private-args"
	if err := l.s.store.saveJob(j); err != nil {
		t.Fatal(err)
	}
	get := func(id int64, path string) string {
		w := l.withPass(l.key, id, "GET", path, "")
		if w.Code != 200 {
			t.Errorf("%s: %d", path, w.Code)
			return ""
		}
		return w.Body.String()
	}
	for _, c := range []struct {
		id   int64
		want string
	}{{maintainerID, "lab lease m1-pro"}, {ownerID, `"run":""`}} {
		if !strings.Contains(get(c.id, "/api/macs/m1-pro"), c.want) {
			t.Errorf("missing action %q", c.want)
		}
	}
	get(ownerID, "/api/macs")
	for _, state := range []api.DeviceState{api.StateBusy, api.StateRecovering, api.StateNeedsHands, api.StateReady} {
		l.clock.Advance(time.Second)
		v.setState(state, "")
	}
	charts := get(ownerID, "/api/macs")
	for _, want := range []string{`"seconds":7`, `"state":"busy"`, `"state":"recovering"`, `"state":"needs_hands"`, `"state":"idle"`} {
		if !strings.Contains(charts, want) {
			t.Errorf("missing chart value %s", want)
		}
	}
	if strings.Contains(get(ownerID, "/api/job-list"), "same") {
		t.Error("list carries log")
	}
	for _, path := range []string{"/api/job-list", "/api/jobs/j-log/view"} {
		raw := get(ownerID, path)
		if !strings.Contains(raw, "Boot aurora") {
			t.Errorf("missing kernel on %s", path)
		}
		for _, bad := range []string{"device_id", "account_id", "private-label", "private-args"} {
			if strings.Contains(raw, bad) {
				t.Errorf("%s leaked %s", path, bad)
			}
		}
	}
	if !strings.Contains(get(ownerID, "/api/jobs/j-log/view"), `"start":344`) {
		t.Error("no earlier count")
	}
	if !strings.Contains(get(ownerID, "/api/jobs/j-log/view?offset=0"), "staged aurora") {
		t.Error("missing start")
	}
	if w := l.withPass(l.key, ownerID, "GET", "/api/jobs/j-log/log", ""); w.Code != 200 || strings.Count(w.Body.String(), "same") != 598 {
		t.Error("missing full log")
	}
	var page struct {
		Next int
		Job  api.Job
	}
	if json.Unmarshal([]byte(get(ownerID, "/api/jobs/j-log/view?offset=256")), &page) != nil || page.Next != 512 || len(page.Job.Events) != 256 || page.Job.Events[0].Msg != "after" {
		t.Error("job did not resume at the supplied offset")
	}
	if w := l.withPass(l.key, maintainerID, "GET", "/api/devices/m1-pro/screens/latest", ""); w.Code != 409 {
		t.Errorf("live screen without Lease: %d", w.Code)
	}
	if w := l.withPass(l.key, ownerID, "POST", "/api/jobs/j-log/cancel?queued=true", ""); w.Code != 409 {
		t.Errorf("undo after dispatch: %d", w.Code)
	}
}

func TestFleetWebExtended(t *testing.T) {
	l := newPassLab(t)
	b := l.signedIn(maintainerID)
	v := l.lrMac("mine", "j314s", func(d *api.Device) { d.State, d.ActiveJob = api.StateBusy, "j-ravi" })
	j := &api.Job{ID: "j-ravi", Spec: api.JobSpec{Device: "mine"}, AccountID: maintainerID, Maintainer: "ravi", State: api.JobTesting, Created: l.s.now(), Updated: l.s.now()}
	if err := l.s.store.saveJob(j); err != nil {
		t.Fatal(err)
	}
	b.mustLease("mine", "bench", 0)
	live := func() macPageData {
		w := l.withPass(l.key, maintainerID, "GET", "/api/macs/mine?tab=live", "")
		var m macPageData
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &m) != nil {
			t.Fatalf("live: %d", w.Code)
		}
		return m
	}
	if m := live(); m.Live == nil || m.Live.Until != "" {
		t.Fatal("timer would cut off the job before its extension")
	}
	l.clock.Advance(4*time.Hour + time.Second)
	l.s.lapse(v)
	if m := live(); m.Live == nil || m.Live.Until != "" || m.Live.NotNow != "" {
		t.Errorf("extended: %+v", m.Live)
	}
	if !l.s.streamsToViewer(actorFor(*l.personOf(maintainerID)), "screen", "mine", true) {
		t.Error("the holder lost screen updates")
	}
	if m := live(); m.Live != nil && !m.Live.ViewOnly {
		t.Error("an extension allowed new captures")
	}
	v.endJobLocked(j.ID)
	l.s.lapse(v)
	if m := live(); m.Live != nil || m.Fence == nil {
		t.Error("still watching after job")
	}
}

func TestFleetWebReset(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	l.lrMac("mine", "j314s", nil)
	press := func(body string) (int, string) {
		w := l.withPass(l.key, ownerID, "POST", "/api/macs/mine/hard-reset", body)
		return w.Code, w.Body.String()
	}
	code, raw := press("{}")
	var ask formAsked
	if code != 200 || json.Unmarshal([]byte(raw), &ask) != nil || ask.Confirm != hardResetSentence("mine") {
		t.Fatalf("first press %d %s", code, raw)
	}
	if code, _ := press(`{"confirm":"another Mac"}`); code != 400 {
		t.Error("wrong sentence")
	}
	body, _ := json.Marshal(ask)
	if code, why := press(string(body)); code != 503 || !strings.Contains(why, "no Out-of-band controller") {
		t.Errorf("expected cable refusal, got %d %s", code, why)
	}
}

func TestFleetWebCompare(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	l.signedIn(linusID)
	v := l.lrMac("m1-pro", "j314s", func(d *api.Device) {
		lrVolunteers(api.AccessFull, time.Time{})(d)
		d.VolunteerID = linusID
		d.ActiveJob = "c-hands"
		d.State = api.StateBusy
	})
	l.pcCompare("c-hands", l.s.now(), api.CompareSpec{Before: "current", After: "set"}, func(j *api.Job) {
		j.DeviceID = v.snapshot().ID
		j.State = api.JobTesting
		j.Result.Compare.Hands = &api.CompareHands{Waiting: true}
	})
	h := l.s.hands()
	h.mu.Lock()
	h.m["c-hands"] = make(chan string, 1)
	h.mu.Unlock()
	for _, c := range []struct {
		id         int64
		path, word string
	}{
		{ownerID, "/api/jobs/c-hands/view", `"done":true`},
		{ownerID, "/api/macs", `"hands_job":"c-hands"`},
		{linusID, "/api/fleet-own", `"hands_job":"c-hands"`},
		{linusID, "/api/my-macs", `"done_compare":"c-hands"`},
		{linusID, "/api/macs/m1-pro", `"Hands":"c-hands"`},
	} {
		w := l.withPass(l.key, c.id, "GET", c.path, "")
		if w.Code != 200 || !strings.Contains(w.Body.String(), c.word) {
			t.Errorf("%s %d missing %s", c.path, w.Code, c.word)
		}
	}
	l.pcCompare("c-end", l.s.now().Add(time.Minute), api.CompareSpec{Before: "current", After: "set"}, func(j *api.Job) { j.DeviceID = v.snapshot().ID })
	for _, path := range []string{"/api/jobs/c-end/view", "/api/macs/m1-pro", "/api/macs"} {
		w := l.withPass(l.key, ownerID, "GET", path, "")
		if !strings.Contains(w.Body.String(), `"publish_compare":"c-end"`) {
			t.Errorf("%s cannot publish", path)
		}
	}
}

func TestFleetWebKept(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(linusID)
	l.lrMac("air", "j314s", func(d *api.Device) { lrVolunteers(api.AccessFull, time.Time{})(d); d.VolunteerID = linusID })
	dir := l.s.screenDir("air")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "123.jpg"), []byte("kept"), 0600); err != nil {
		t.Fatal(err)
	}
	w := l.withPass(l.key, linusID, "GET", "/api/macs/air?tab=live", "")
	var m macPageData
	if json.Unmarshal(w.Body.Bytes(), &m) != nil || m.Live == nil || m.Live.NotNow == "" || !strings.Contains(m.Live.Screen, "123.jpg") {
		t.Errorf("no kept capture %d %+v", w.Code, m.Live)
	}
	if w := l.withPass(l.key, linusID, "GET", "/api/devices/air/screens/123.jpg", ""); w.Code != 200 {
		t.Errorf("kept: %d", w.Code)
	}
}

func TestFleetWebRestart(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	v := l.lrMac("mine", "j314s", nil)
	v.heartbeat(api.Checkin{BootID: "first", Kernel: lrKnownGood})
	v.setState(api.StateRecovering, "")
	l.clock.Advance(time.Second)
	v.setState(api.StateReady, "")
	before := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals
	if len(before) != 1 || before[0].State != "recovering" || before[0].End.Sub(before[0].Start) != time.Second {
		t.Fatalf("before restart: %+v", before)
	}
	l.clock.Advance(time.Second)
	stopped := l.s.now()
	stopLabd(t, l.s)
	l.clock.Advance(time.Minute)
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	l.clock.Advance(time.Second)
	checkedIn := l.s.now()
	l.s.dev("mine").heartbeat(api.Checkin{BootID: "fresh", Kernel: lrKnownGood})
	l.clock.Advance(time.Second)
	after := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals
	if len(after) != 3 || after[0] != before[0] || after[1].State != "idle" || !after[1].End.Equal(stopped) || after[2].State != "idle" || !after[2].Start.Equal(checkedIn) {
		t.Fatalf("after restart: %+v", after)
	}
}

func TestFleetWebJournalCut(t *testing.T) {
	for _, reason := range []string{"Lease", "role"} {
		t.Run(reason, func(t *testing.T) {
			l := newPassLab(t)
			b := l.signedIn(maintainerID)
			v := l.lrMac("mine", "j314s", nil)
			b.mustLease("mine", "bench", 0)
			ended := make(chan int, 1)
			go func() {
				ended <- l.withPass(l.key, maintainerID, "GET", "/api/devices/mine/logs?source=journal&lines=500", "").Code
			}()
			for end := time.Now().Add(2 * time.Second); pendingOf(v, api.CmdLogs) == 0; time.Sleep(time.Millisecond) {
				if time.Now().After(end) {
					t.Fatal("journal never reached the Mac")
				}
			}
			if reason == "Lease" {
				if err := l.s.releaseLease(v, *l.personOf(maintainerID), "bench", false, ""); err != nil {
					t.Fatal(err)
				}
			} else if err := l.s.setMaintainer(maintainerID, false); err != nil {
				t.Fatal(err)
			}
			select {
			case status := <-ended:
				if status == 200 {
					t.Error("returned a journal after access ended")
				}
			case <-time.After(time.Second):
				l.clock.Advance(time.Minute)
				t.Error("journal stayed open")
			}
		})
	}
}

type cutOnScreen struct {
	*httptest.ResponseRecorder
	cut func()
}

func (w *cutOnScreen) Write(p []byte) (int, error) {
	n, err := w.ResponseRecorder.Write(p)
	if w.cut != nil {
		w.cut()
		w.cut = nil
	}
	return n, err
}

func TestFleetWebScreenCut(t *testing.T) {
	for _, reason := range []string{"Lease", "role"} {
		t.Run(reason, func(t *testing.T) {
			l := newPassLab(t)
			b := l.signedIn(maintainerID)
			v := l.lrMac("mine", "j314s", nil)
			b.mustLease("mine", "bench", 0)
			dir := l.s.screenDir("mine")
			if err := os.MkdirAll(dir, 0755); err != nil {
				t.Fatal(err)
			}
			data := make([]byte, 256<<10)
			if err := os.WriteFile(filepath.Join(dir, "123.jpg"), data, 0600); err != nil {
				t.Fatal(err)
			}
			const path = "/api/devices/mine/screens/latest"
			r := l.webAsk("GET", path, nil, l.pass(maintainerID, "GET", path))
			w := &cutOnScreen{httptest.NewRecorder(), func() {
				if reason == "Lease" {
					if err := l.s.releaseLease(v, *l.personOf(maintainerID), "bench", false, ""); err != nil {
						t.Fatal(err)
					}
				} else if err := l.s.setMaintainer(maintainerID, false); err != nil {
					t.Fatal(err)
				}
			}}
			l.h.ServeHTTP(w, r)
			if w.Code != 200 || w.Body.Len() == 0 || w.Body.Len() == len(data) {
				t.Errorf("response %d, sent %d of %d", w.Code, w.Body.Len(), len(data))
			}
		})
	}
}

func TestFleetWebViewersShareCapture(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	v := l.lrMac("mine", "j314s", nil)
	responses := make(chan *httptest.ResponseRecorder, 3)
	for range cap(responses) {
		go func() {
			responses <- l.withPass(l.key, ownerID, "POST", "/api/devices/mine/screenshot", "")
		}()
	}
	timeout := time.After(3 * time.Second)
	shots := 0
	for received := 0; received < cap(responses); {
		select {
		case r := <-responses:
			if r.Code != 200 || !strings.Contains(r.Body.String(), ".jpg") {
				t.Fatalf("capture: %d %s", r.Code, r.Body)
			}
			received++
		case <-timeout:
			l.clock.Advance(time.Minute)
			t.Fatal("capture did not finish")
		case <-time.After(time.Millisecond):
			for _, c := range v.deliver("").Commands {
				if c.Kind != api.CmdScreen {
					t.Fatalf("unexpected command %s", c.Kind)
				}
				shots++
				req := httptest.NewRequest("POST", "/", strings.NewReader("image"))
				l.s.hAgentScreen(httptest.NewRecorder(), req.WithContext(context.WithValue(req.Context(), ctxKey{}, v)))
				v.report(api.Report{Results: []api.CommandResult{{ID: c.ID, OK: true, Output: json.RawMessage(`{}`)}}})
			}
		}
	}
	if shots != 1 {
		t.Fatalf("three viewers sent %d captures", shots)
	}
}

func TestFleetWebReplaceAndRefresh(t *testing.T) {
	key := newKey(t)
	keys := filepath.Join(t.TempDir(), "web-pass.pub")
	writeKeys(t, keys, key)
	l := publishLab(t, func(c *Config) { c.WebPassKeys = keys })
	l.signedIn(graceID)
	v := l.lrMac("m2-max", "j416c", nil)
	j := l.ran("j-base", "m2-max", 0, nil, func(j *api.Job) {
		j.Spec.Baseline, j.DeviceID = true, "d-m2-max"
	})
	if _, err := l.s.omtPublish(j, Person{}); err != nil {
		t.Fatal(err)
	}
	l.mustMacSignIn("m2-max", graceID)
	patch := func(body string) *httptest.ResponseRecorder {
		return l.withPass(key, maintainerID, "PATCH", "/api/devices/m2-max", body)
	}
	conflict := "m2-max is signed in as @grace from the Mac. Replace overwrites that: the Mac is signed out, and @edith is its handle, not validated."
	if w := patch(`{"handle":"edith","replace":false}`); w.Code != 409 || strings.TrimSpace(w.Body.String()) != conflict {
		t.Fatalf("conflict: %d %s", w.Code, w.Body)
	}
	if w := patch(`{"handle":"edith","replace":true}`); w.Code != 200 || len(l.macSignIns(graceID)) != 0 {
		t.Fatalf("replace: %d %s", w.Code, w.Body)
	}
	l.gh.AddUser(edithID, "renamed")
	if w := patch(`{"refresh":true}`); w.Code != 200 {
		t.Fatalf("refresh: %d %s", w.Code, w.Body)
	}
	if h := l.s.viewFor(caller{}, v).MacHandle; h == nil || h.Handle != "renamed" {
		t.Fatalf("after refresh: %+v", h)
	}
}
