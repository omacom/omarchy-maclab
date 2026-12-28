package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func fleetAnswer(t *testing.T, l *passLab, viewer int64) macsShown {
	t.Helper()
	w := l.withPass(l.key, viewer, "GET", "/api/macs", "")
	var out macsShown
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil || len(out.Latency.Macs) != 1 || len(out.Timeline.Macs) != 1 {
		t.Fatalf("Fleet: %d %.160s", w.Code, w.Body.String())
	}
	return out
}

func fleetJobs(t *testing.T, l *passLab, n int) {
	t.Helper()
	l.lrMac("desk", "j314s", nil)
	tx, err := l.s.store.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for i := 0; i < n; i++ {
		j := api.Job{
			ID: fmt.Sprintf("boot-%d", i), DeviceID: "d-desk",
			Spec: api.JobSpec{Device: "desk"}, State: api.JobDone,
			Created: l.s.now().Add(-time.Duration(i+1) * 7 * time.Minute),
			Result:  api.JobResult{Booted: true, BootSeconds: 7},
		}
		if i == 1499 {
			j.Result.BootSeconds = 95
		}
		b, err := json.Marshal(j)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec("INSERT INTO jobs(id,device,created,state,data) VALUES(?,?,?,?,?)", j.ID, j.Spec.Device, j.Created.UnixNano(), j.State, string(b)); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

func TestFleetAllBoots(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	fleetJobs(t, l, 1500)
	boots := fleetAnswer(t, l, ownerID).Latency.Macs[0].Samples
	var slowest bootSample
	for _, b := range boots {
		if b.Seconds > slowest.Seconds {
			slowest = b
		}
	}
	if len(boots) != 1500 || slowest.Seconds != 95 || slowest.Job != "boot-1499" {
		t.Fatalf("%d boots, slowest %+v", len(boots), slowest)
	}
}

func TestFleetBootVisibility(t *testing.T) {
	l := newPassLab(t)
	l.lrMember(graceID)
	l.signedIn(ownerID)
	fleetJobs(t, l, 101)
	j, err := l.s.store.job("boot-0")
	if err != nil {
		t.Fatal(err)
	}
	j.Spec.Compare = &api.CompareSpec{}
	if err := l.s.store.saveJob(j); err != nil {
		t.Fatal(err)
	}
	boots := fleetAnswer(t, l, graceID).Latency.Macs[0].Samples
	for _, b := range boots {
		if b.Job == j.ID {
			t.Fatal("unpublished Compare visible")
		}
	}
	if len(boots) != 100 {
		t.Errorf("M team got %d public boots, want 100", len(boots))
	}
	if got := len(fleetAnswer(t, l, ownerID).Latency.Macs[0].Samples); got != 101 {
		t.Errorf("Admin got %d boots", got)
	}
	now := l.s.now()
	j.Result.Compare = &api.CompareResult{Published: &now}
	if err := l.s.store.saveJob(j); err != nil {
		t.Fatal(err)
	}
	if got := fleetAnswer(t, l, graceID).Latency.Macs[0].Samples; len(got) != 101 || got[0].Job != j.ID {
		t.Fatal("published Compare missing")
	}
	if _, err := l.s.store.db.Exec("DELETE FROM jobs WHERE id=?", j.ID); err != nil {
		t.Fatal(err)
	}
	if got := len(fleetAnswer(t, l, graceID).Latency.Macs[0].Samples); got != 100 {
		t.Errorf("after deletion got %d boots", got)
	}
}

func TestFleetUncleanStop(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	v := l.lrMac("desk", "j314s", nil)
	start := l.s.now()
	v.setState(api.StateBusy, "")
	l.clock.Advance(time.Minute)
	// Take only what is on disk, before the orderly stop can flush.
	for until := time.Now().Add(3 * time.Second); ; {
		var end int64
		err := l.s.store.db.QueryRow("SELECT ended FROM fleet_intervals WHERE state='busy'").Scan(&end)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			t.Fatal(err)
		}
		if end == l.s.now().UnixNano() {
			break
		}
		if time.Now().After(until) {
			t.Fatal("no minute checkpoint")
		}
		time.Sleep(time.Millisecond)
	}
	dir := t.TempDir()
	if _, err := l.s.store.db.Exec("VACUUM INTO ?", filepath.Join(dir, "labd.db")); err != nil {
		t.Fatal(err)
	}
	l.clock.Advance(25 * time.Second)
	stopLabd(t, l.s)
	l.clock.Advance(3 * time.Hour)
	l.s.cfg.DataDir = dir
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	spans := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals
	if len(spans) != 1 || spans[0].State != "busy" || !spans[0].Start.Equal(start) || !spans[0].End.Equal(start.Add(time.Minute)) {
		t.Fatalf("before downtime: %+v", spans)
	}
}

func TestFleetNewEnrollment(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	fleetJobs(t, l, 1)
	v := l.s.dev("desk")
	v.setState(api.StateBusy, "")
	l.clock.Advance(time.Second)
	stopLabd(t, l.s)
	checkFleetStored(t, l, 1)
	if err := l.s.store.deleteDevice("d-desk"); err != nil {
		t.Fatal(err)
	}
	l.lrMac("desk", "j314s", func(d *api.Device) { d.ID = "replacement" })
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	out := fleetAnswer(t, l, ownerID)
	if len(out.Timeline.Macs[0].Intervals) != 0 || len(out.Latency.Macs[0].Samples) != 0 {
		t.Fatal("inherited old enrollment")
	}
	checkFleetStored(t, l, 0)
}

func TestFleetPrunesHistory(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	v := l.lrMac("desk", "j314s", nil)
	v.setState(api.StateBusy, "")
	l.clock.Advance(time.Second)
	v.setState(api.StateOffline, "")
	stopLabd(t, l.s)
	checkFleetStored(t, l, 1)
	l.clock.Advance(25 * time.Hour)
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	if len(fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals) != 0 {
		t.Fatal("expired history visible")
	}
	checkFleetStored(t, l, 0)
}

func checkFleetStored(t *testing.T, l *passLab, want int) {
	t.Helper()
	var n int
	if err := l.s.store.db.QueryRow("SELECT count(*) FROM fleet_intervals").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != want {
		t.Fatalf("kept %d intervals, want %d", n, want)
	}
}

func TestFleetStateIsNotAHandle(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	v := l.lrMac("desk", "j314s", nil)
	v.setState(api.StateBusy, "")
	l.clock.Advance(time.Second)
	stopLabd(t, l.s)
	if err := l.s.store.forget(newForgetting(edithID, "busy")); err != nil {
		t.Fatal(err)
	}
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	spans := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals
	if len(spans) != 1 || spans[0].State != "busy" {
		t.Fatalf("lost state when forgetting a person: %+v", spans)
	}
}

func TestFleetSilentRestart(t *testing.T) {
	for _, state := range []api.DeviceState{api.StateReady, api.StateNeedsHands} {
		for _, unseen := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/unseen=%t", state, unseen), func(t *testing.T) {
				l := newPassLab(t)
				l.signedIn(ownerID)
				l.lrMac("desk", "j314s", func(d *api.Device) {
					d.State = state
					if unseen {
						d.LastSeen = time.Time{}
					}
				})
				stopLabd(t, l.s)
				l.s = restartLabd(t, l.s)
				l.h = l.s.Handler()
				l.clock.Advance(l.s.cfg.OfflineAfter + time.Second)
				if state == api.StateReady && !unseen {
					v := l.s.dev("desk")
					ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
					defer cancel()
					if err := v.waitFor(ctx, 0, func() bool { return v.d.State == api.StateOffline }); err != nil {
						t.Fatalf("waiting for the monitor to mark the silent Mac offline: %v", err)
					}
				}
				if spans := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals; len(spans) != 0 {
					t.Errorf("silent Mac: %+v", spans)
				}
				if err := l.s.saveFleetHistory(); err != nil {
					t.Fatal(err)
				}
				checkFleetStored(t, l, 0)
			})
		}
	}
}

func TestFleetSilentProvingReset(t *testing.T) {
	mini := newFakeMini(t)
	mini.plug(portLeft, nil, "", productM2Max)
	l := newPassLab(t)
	l.signedIn(ownerID)
	l.lrMac("desk", "j414c", nil)
	stopLabd(t, l.s)
	l.s.cfg.OOB = mini.client
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	v := l.s.dev("desk")
	stopped := errors.New("reset stopped")
	_, err := l.s.prove(v, portLeft, "owner", func() error {
		l.clock.Advance(time.Second)
		return stopped
	}, nil)
	if err != stopped || v.snapshot().State != api.StateReady {
		t.Fatalf("Proving reset: %v, state %s", err, v.snapshot().State)
	}
	end := l.s.now()
	l.clock.Advance(time.Second)
	spans := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals
	if len(spans) != 1 || spans[0].State != "recovering" || !spans[0].End.Equal(end) {
		t.Fatalf("silent after Proving reset: %+v", spans)
	}
}

// Hold the only writer until the checkpoint has copied the Mac.
func blockedFleetSave(t *testing.T, l *passLab, v *dev) (*sql.Tx, chan error) {
	t.Helper()
	tx, err := l.s.store.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { tx.Rollback() })
	done := make(chan error, 2)
	go func() { done <- l.s.saveFleetHistory() }()
	waitUntil(t, 3*time.Second, func() bool {
		v.mu.Lock()
		defer v.mu.Unlock()
		return v.historySince.Equal(l.s.now())
	})
	return tx, done
}

func TestFleetClockBackDuringSave(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	v := l.lrMac("desk", "j314s", nil)
	v.setState(api.StateBusy, "")
	l.clock.Advance(10 * time.Second)
	v.setState(api.StateReady, "")
	l.clock.Advance(5 * time.Second)
	tx, done := blockedFleetSave(t, l, v)
	l.clock.Advance(-10 * time.Second)
	tx.Rollback()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if _, err := l.s.store.db.Exec("VACUUM INTO ?", filepath.Join(dir, "labd.db")); err != nil {
		t.Fatal(err)
	}
	stopLabd(t, l.s)
	l.s.cfg.DataDir = dir
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	if spans := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals; len(spans) != 0 {
		t.Fatalf("stale checkpoint: %+v", spans)
	}
}

func TestFleetConcurrentSaves(t *testing.T) {
	l := newPassLab(t)
	v := l.lrMac("desk", "j314s", nil)
	v.setState(api.StateBusy, "")
	l.clock.Advance(time.Second)
	first := l.s.now()
	tx, done := blockedFleetSave(t, l, v)
	l.clock.Advance(time.Second)
	go func() { done <- l.s.saveFleetHistory() }()
	time.Sleep(50 * time.Millisecond)
	v.mu.Lock()
	since := v.historySince
	v.mu.Unlock()
	tx.Rollback()
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if !since.Equal(first) {
		t.Fatalf("second checkpoint advanced the cut by %s while the first was writing", since.Sub(first))
	}
	var end int64
	if err := l.s.store.db.QueryRow("SELECT ended FROM fleet_intervals").Scan(&end); err != nil || end != l.s.now().UnixNano() {
		t.Fatalf("last end %d: %v", end, err)
	}
}

func TestFleetSharedStartOrder(t *testing.T) {
	l := newPassLab(t)
	v := l.lrMac("desk", "j314s", nil)
	start := l.s.now()
	l.clock.Advance(time.Second)
	v.mu.Lock()
	v.history = []fleetInterval{{start, l.s.now(), "busy"}, {start, l.s.now(), "recovering"}}
	v.mu.Unlock()
	if err := l.s.saveFleetHistory(); err != nil {
		t.Fatal(err)
	}
	var state string
	if err := l.s.store.db.QueryRow("SELECT state FROM fleet_intervals").Scan(&state); err != nil || state != "recovering" {
		t.Fatalf("shared start kept %q: %v", state, err)
	}
}

func TestFleetClockBack(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	v := l.lrMac("desk", "j314s", nil)
	v.heartbeat(api.Checkin{BootID: "fresh", Kernel: lrKnownGood})
	start := l.s.now()
	v.setState(api.StateBusy, "")
	l.clock.Advance(10 * time.Second)
	v.setState(api.StateReady, "")
	l.clock.Advance(5 * time.Second)
	if err := l.s.saveFleetHistory(); err != nil {
		t.Fatal(err)
	}
	l.clock.Advance(-10 * time.Second)
	cut := l.s.now()
	fleetAnswer(t, l, ownerID)
	l.clock.Advance(time.Second)
	check := func() {
		t.Helper()
		spans := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals
		if len(spans) != 2 || spans[0].State != "busy" || !spans[0].Start.Equal(start) || !spans[0].End.Equal(cut) || spans[1].State != "idle" || !spans[1].Start.Equal(cut) || !spans[1].End.Equal(l.s.now()) {
			t.Errorf("after step: %+v", spans)
		}
	}
	check()
	stopLabd(t, l.s)
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	check()
}

func TestFleetSameStart(t *testing.T) {
	l := newPassLab(t)
	l.signedIn(ownerID)
	v := l.lrMac("desk", "j314s", nil)
	v.heartbeat(api.Checkin{BootID: "fresh", Kernel: lrKnownGood})
	start := l.s.now()
	v.setState(api.StateBusy, "")
	l.clock.Advance(time.Second)
	if err := l.s.saveFleetHistory(); err != nil {
		t.Fatal(err)
	}
	l.clock.Advance(-time.Second)
	v.setState(api.StateReady, "")
	l.clock.Advance(2 * time.Second)
	check := func() {
		t.Helper()
		spans := fleetAnswer(t, l, ownerID).Timeline.Macs[0].Intervals
		if len(spans) != 1 || spans[0].State != "idle" || !spans[0].Start.Equal(start) || !spans[0].End.Equal(l.s.now()) {
			t.Errorf("same start: %+v", spans)
		}
	}
	check()
	stopLabd(t, l.s)
	checkFleetStored(t, l, 1)
	l.s = restartLabd(t, l.s)
	l.h = l.s.Handler()
	check()
}

func TestFleetStuckClock(t *testing.T) {
	l := newPassLab(t)
	v := l.lrMac("desk", "j314s", nil)
	v.heartbeat(api.Checkin{BootID: "fresh", Kernel: lrKnownGood})
	for range 20 {
		v.setState(api.StateBusy, "")
		v.setState(api.StateReady, "")
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if len(v.history) != 1 || v.history[0].State != "idle" {
		t.Fatalf("kept %d intervals at one instant", len(v.history))
	}
}

func TestFleetUnreadablePublication(t *testing.T) {
	l := newPassLab(t)
	l.lrMember(graceID)
	l.signedIn(ownerID)
	fleetJobs(t, l, 2)
	if _, err := l.s.store.db.Exec(`UPDATE jobs SET data=json_set(data,'$.spec.compare',json('{}'),'$.result.compare.published','invalid') WHERE id='boot-0'`); err != nil {
		t.Fatal(err)
	}
	if got := fleetAnswer(t, l, graceID).Latency.Macs[0].Samples; len(got) != 1 || got[0].Job != "boot-1" {
		t.Fatalf("M team got %+v", got)
	}
	if got := fleetAnswer(t, l, ownerID).Latency.Macs[0].Samples; len(got) != 2 || got[0].Job != "boot-0" {
		t.Fatalf("Admin got %+v", got)
	}
}
