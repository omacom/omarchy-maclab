package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/agent"
	"github.com/omacom/omarchy-maclab/internal/api"
)

// waiting starts a GET as ada and gives its answer when it comes.
func waiting(s *Server, target string) <-chan *httptest.ResponseRecorder {
	got := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		req := httptest.NewRequest("GET", target, nil)
		req.RemoteAddr = direct
		req.Host = loopback
		req.Header.Set("Authorization", "Bearer lab_adm_secret")
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		got <- rec
	}()
	return got
}

// advanceUntil moves the clock on in half seconds until an answer comes or
// the clock has moved by limit, and says how far it moved.
func advanceUntil(clock *agent.FakeClock, limit time.Duration, got <-chan *httptest.ResponseRecorder) (time.Duration, *httptest.ResponseRecorder) {
	var moved time.Duration
	for moved < limit {
		clock.Advance(500 * time.Millisecond)
		moved += 500 * time.Millisecond
		select {
		case rec := <-got:
			return moved, rec
		case <-time.After(20 * time.Millisecond):
		}
	}
	return moved, nil
}

// One job wait lasts 50 s at most, whatever the caller asks for.
func TestAJobWaitEndsBy50s(t *testing.T) {
	s, clock := heldServer(t)
	s.store.saveJob(&api.Job{ID: "j-slow", Spec: api.JobSpec{Device: "m1"}, State: api.JobTesting, Created: s.now()})
	for _, timeout := range []string{"3600", "0", ""} {
		got := waiting(s, "/api/jobs/j-slow/wait?timeout="+timeout)
		if moved, rec := advanceUntil(clock, 49*time.Second, got); rec != nil {
			t.Fatalf("timeout=%q: the wait ended after %s: %d %s", timeout, moved, rec.Code, rec.Body)
		}
		moved, rec := advanceUntil(clock, 30*time.Second, got)
		if rec == nil {
			t.Fatalf("timeout=%q: the wait was still held %s after 50 s", timeout, moved-time.Second)
		}
		var j api.Job
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &j) != nil || j.ID != "j-slow" || j.State != api.JobTesting {
			t.Fatalf("timeout=%q: the wait answered %d %s", timeout, rec.Code, rec.Body)
		}
	}

	// A shorter wait is kept.
	got := waiting(s, "/api/jobs/j-slow/wait?timeout=5")
	if moved, rec := advanceUntil(clock, 4*time.Second, got); rec != nil {
		t.Fatalf("timeout=5: the wait ended after %s", moved)
	}
	if _, rec := advanceUntil(clock, 10*time.Second, got); rec == nil {
		t.Fatal("timeout=5: the wait was still held at 14 s")
	}
}

// A wait that names how many events its caller has seen answers as soon as
// the job has more, so lab wait shows them as they happen.
func TestAJobWaitAnswersWhenTheJobSaysMore(t *testing.T) {
	s, clock := heldServer(t)
	j := &api.Job{ID: "j-chatty", Spec: api.JobSpec{Device: "m1"}, State: api.JobTesting, Created: s.now(), Events: []api.JobEvent{{Msg: "queued"}}}
	s.store.saveJob(j)

	select {
	case rec := <-waiting(s, "/api/jobs/j-chatty/wait?events=0"):
		if !strings.Contains(rec.Body.String(), "queued") {
			t.Fatalf("an event the caller has not seen: %d %s", rec.Code, rec.Body)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the wait held back an event its caller has not seen")
	}

	got := waiting(s, "/api/jobs/j-chatty/wait?events=1")
	if moved, rec := advanceUntil(clock, 5*time.Second, got); rec != nil {
		t.Fatalf("nothing new, yet the wait ended after %s: %s", moved, rec.Body)
	}
	j.Events = append(j.Events, api.JobEvent{Msg: "booted"})
	s.store.saveJob(j)
	if _, rec := advanceUntil(clock, 5*time.Second, got); rec == nil || !strings.Contains(rec.Body.String(), "booted") {
		t.Fatalf("the wait did not answer with the new event: %v", rec)
	}
}

// Cutting a waiter does nothing to its job.
func TestCuttingAWaiterLeavesItsJobUntouched(t *testing.T) {
	wallClock(t)
	held := make(chan struct{}, 1)
	l := newLabWith(t, labConfig{wrap: func(h http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasSuffix(r.URL.Path, "/wait") {
				held <- struct{}{}
			}
			h.ServeHTTP(w, r)
		})
	}})
	l.waitDevice(func(d api.Device) bool { return d.BootID != "" })
	l.sim.RebootDelay = 2 * time.Second // the job outlives its waiter
	j, _, err := l.s.Submit(api.JobSpec{Device: l.name, Baseline: true})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cut := make(chan error, 1)
	go func() {
		req, _ := http.NewRequestWithContext(ctx, "GET", l.url+"/api/jobs/"+j.ID+"/wait?timeout=50", nil)
		req.Header.Set("Authorization", "Bearer "+harnessToken)
		resp, err := http.DefaultClient.Do(req)
		if err == nil {
			resp.Body.Close()
		}
		cut <- err
	}()
	<-held
	time.Sleep(300 * time.Millisecond) // labd is holding the wait
	cancel()
	if err := <-cut; err == nil {
		t.Fatal("the job ended before its waiter could be cut")
	}
	time.Sleep(300 * time.Millisecond) // labd has seen the cut
	if now, _ := l.s.store.job(j.ID); now.State == api.JobDone {
		t.Fatalf("the job ended with its waiter: %s: %s", now.Outcome, now.Summary)
	}
	done := l.wait(j.ID, 60*time.Second)
	if done.Outcome != api.OutcomePass || done.Canceled {
		t.Fatalf("the job after its waiter was cut: %s canceled=%v: %s", done.Outcome, done.Canceled, done.Summary)
	}
}

// labd has a job done before the step that frees its Mac. A wait answers a
// done job once its run has ended, that step included, so whoever waited
// can lease or read the Mac at once; at its end it answers anyway. A Mac
// busy with something else holds no wait for a job that never ran on it.
func TestAJobWaitAnswersADoneJobOnceItsRunHasEnded(t *testing.T) {
	s, clock := heldServer(t)
	s.mu.Lock()
	s.devs["m1"] = newDev(s, api.Device{Name: "m1", ID: "d1", State: api.StateRecovering}, "h")
	s.mu.Unlock()
	running := func(id string, on bool) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if on {
			s.cancels[id] = func() {}
		} else {
			delete(s.cancels, id)
		}
	}
	s.store.saveJob(&api.Job{ID: "j-done", Spec: api.JobSpec{Device: "m1"}, State: api.JobDone, Outcome: api.OutcomePass, Created: s.now(),
		Events: []api.JobEvent{{Msg: "queued"}, {Msg: "done: pass"}}})
	for _, target := range []string{"/api/jobs/j-done/wait?timeout=50", "/api/jobs/j-done/wait?events=1"} {
		running("j-done", true)
		got := waiting(s, target)
		if moved, rec := advanceUntil(clock, 5*time.Second, got); rec != nil {
			t.Fatalf("%s: answered after %s, while the job's run was still freeing the Mac: %s", target, moved, rec.Body)
		}
		running("j-done", false)
		if _, rec := advanceUntil(clock, 5*time.Second, got); rec == nil || !strings.Contains(rec.Body.String(), `"state":"done"`) {
			t.Fatalf("%s: no answer once the job's run ended: %v", target, rec)
		}
	}

	s.store.saveJob(&api.Job{ID: "j-never", Spec: api.JobSpec{Device: "m1"}, State: api.JobDone, Outcome: api.OutcomeCanceled, Created: s.now()})
	select {
	case rec := <-waiting(s, "/api/jobs/j-never/wait?timeout=50"):
		if !strings.Contains(rec.Body.String(), `"state":"done"`) {
			t.Fatalf("a job that never ran: %s", rec.Body)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a wait held a job that never ran while its Mac recovered from something else")
	}

	running("j-done", true)
	got := waiting(s, "/api/jobs/j-done/wait?timeout=10")
	if moved, rec := advanceUntil(clock, 8*time.Second, got); rec != nil {
		t.Fatalf("answered after %s with the job's run still going", moved)
	}
	if _, rec := advanceUntil(clock, 10*time.Second, got); rec == nil || !strings.Contains(rec.Body.String(), `"state":"done"`) {
		t.Fatal("a wait whose time passed did not answer with the done job")
	}
	running("j-done", false)
}
