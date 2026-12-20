package server

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// WaitWithin waits only so long, and names where the background work still
// going then was started.
func TestWaitWithinNamesTheBackgroundWorkStillGoing(t *testing.T) {
	l := newSignInLab(t, nil)
	release := make(chan struct{})
	defer close(release)
	l.s.startBg(func() { <-release })
	stopping(t, l.s, 1)
	got := make(chan []string, 1)
	due := l.clock.Now().Add(time.Second)
	go func() { got <- l.s.WaitWithin(time.Second) }()
	deadline := time.Now().Add(10 * time.Second)
	for !l.clock.Waits(due) {
		if time.Now().After(deadline) {
			t.Fatal("WaitWithin set no timer")
		}
		time.Sleep(time.Millisecond)
	}
	select {
	case g := <-got:
		t.Fatalf("WaitWithin returned before its time, with work still going: %v", g)
	default:
	}
	l.clock.Advance(time.Second)
	going := within(t, got, "WaitWithin")
	if len(going) != 1 || !strings.HasPrefix(going[0], "stop_test.go:") || !strings.HasSuffix(going[0], " (1)") {
		t.Errorf("the work still going: %v", going)
	}
}

// With nothing going, WaitWithin returns at once and names nothing.
func TestWaitWithinReturnsAtOnceWithNothingGoing(t *testing.T) {
	l := newSignInLab(t, nil)
	stopping(t, l.s, 0)
	got := make(chan []string, 1)
	go func() { got <- l.s.WaitWithin(time.Hour) }()
	if going := within(t, got, "WaitWithin"); going != nil {
		t.Errorf("WaitWithin with nothing going: %v", going)
	}
}

// Work that background work starts while labd's stop waits for it, as a
// job that finishes then starts its Notice, is started and waited for too;
// once nothing is left going, nothing more is started.
func TestWorkStartedDuringTheStopIsWaitedFor(t *testing.T) {
	l := newSignInLab(t, nil)
	release, child := make(chan struct{}), make(chan struct{})
	started := make(chan bool, 1)
	l.s.startBg(func() {
		<-release
		started <- l.s.startBg(func() { <-child })
	})
	stopping(t, l.s, 1)
	waited := make(chan struct{})
	go func() { l.s.Wait(); close(waited) }()
	deadline := time.Now().Add(10 * time.Second)
	for closed := false; !closed; {
		l.s.bgMu.Lock()
		closed = l.s.bgClosed
		l.s.bgMu.Unlock()
		if time.Now().After(deadline) {
			t.Fatal("Wait did not begin")
		}
		time.Sleep(time.Millisecond)
	}
	close(release)
	if !within(t, started, "the work started during the stop") {
		t.Fatal("work started from work the stop waits for was refused")
	}
	select {
	case <-waited:
		t.Fatal("Wait returned with the work started during the stop still going")
	case <-time.After(100 * time.Millisecond):
	}
	close(child)
	within(t, waited, "Wait")
	if l.s.startBg(func() {}) {
		t.Error("work was started after Wait, with nothing left going")
	}
}

// stopping ends labd's context, as a stop does, and waits until n of its
// background goroutines are left going.
func stopping(t *testing.T, s *Server, n int) {
	t.Helper()
	stop, ok := stops.Load(s)
	if !ok {
		t.Fatal("this labd was not made by labServer")
	}
	stop.(context.CancelFunc)()
	deadline := time.Now().Add(10 * time.Second)
	for {
		s.bgMu.Lock()
		left := len(s.bgGoing)
		s.bgMu.Unlock()
		if left == n {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d background goroutines still going after labd's context ended, not %d", left, n)
		}
		time.Sleep(time.Millisecond)
	}
}

// A Builder's poll, waiting for a build, answers "none now" as labd stops:
// it does not hold the stop up for the rest of its wait.
func TestABuildersPollAnswersOnceLabdStops(t *testing.T) {
	b := newBuilderLab(t)
	token := b.addBuilder("mini", api.BuilderKernel)
	got := make(chan int, 1)
	go func() { got <- pollHere(b, token, time.Minute) }()
	time.Sleep(200 * time.Millisecond)
	go b.stop()
	if code := within(t, got, "the Builder's poll, labd stopping"); code != http.StatusNoContent {
		t.Errorf("the Builder's poll, labd stopping: %d", code)
	}
}

// A wait for a job answers the job as it stands as labd stops, as at the
// end of the wait.
func TestAJobWaitAnswersOnceLabdStops(t *testing.T) {
	l := newLab(t, false)
	l.baseline()
	l.leased()
	if w := opsOf(l.s, "POST", "/drain"); w.Code != 200 {
		t.Fatalf("the drain: %d %s", w.Code, w.Body)
	}
	id := l.submitJob(api.JobSpec{Crash: "panic"})
	type answer struct {
		code int
		body string
	}
	got := make(chan answer, 1)
	go func() {
		r, body := l.get("GET", "/api/jobs/"+id+"/wait?timeout=50")
		got <- answer{r.StatusCode, body}
	}()
	time.Sleep(200 * time.Millisecond)
	l.cancel()
	select {
	case a := <-got:
		if a.code != http.StatusOK || !strings.Contains(a.body, `"id":"`+id+`"`) {
			t.Errorf("the wait, labd stopping: %d %s", a.code, a.body)
		}
	case <-time.After(2 * time.Second):
		t.Error("the wait held labd's stop up past 2 s")
	}
}
