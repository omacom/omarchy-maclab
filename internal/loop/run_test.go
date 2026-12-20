package loop

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// flakyLab is a fakeLab whose Wait can fail: wait, when set, runs first and
// either returns an error or hands over to the fakeLab.
type flakyLab struct {
	*fakeLab
	waits int
	wait  func(ctx context.Context, n int) error
}

func (f *flakyLab) Wait(ctx context.Context, id string, timeout time.Duration) (*api.Job, error) {
	f.waits++
	if f.wait != nil {
		if err := f.wait(ctx, f.waits); err != nil {
			return nil, err
		}
	}
	return f.fakeLab.Wait(ctx, id, timeout)
}

type countJudge struct{ calls int }

func (j *countJudge) Judge(context.Context, string, string) (*Verdict, error) {
	j.calls++
	return &Verdict{Fault: None}, nil
}

func TestAWaitThatErrorsThenSucceedsGivesANormalEntry(t *testing.T) {
	lab := &flakyLab{fakeLab: &fakeLab{outcome: asPredicted}, wait: func(_ context.Context, n int) error {
		if n <= 2 {
			return errors.New("connection reset")
		}
		return nil
	}}
	n, path := night(t, lab.fakeLab, map[Mode]int{None: 1})
	n.Lab = lab
	j := &countJudge{}
	n.Judge = j
	if err := n.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	es := readLedger(t, path)
	if len(es) != 1 || es[0].Outcome != api.OutcomePass || es[0].Error != "" || es[0].Score == nil {
		t.Fatalf("entries %+v", es)
	}
	if lab.waits != 3 || j.calls != 1 {
		t.Errorf("%d waits, %d judge calls", lab.waits, j.calls)
	}
}

func TestAJobThatNeverFinishesStopsTheNight(t *testing.T) {
	lab := &flakyLab{fakeLab: &fakeLab{outcome: asPredicted}, wait: func(context.Context, int) error {
		return errors.New("connection refused")
	}}
	n, path := night(t, lab.fakeLab, map[Mode]int{None: 3})
	n.Lab, n.JobTimeout = lab, 50*time.Millisecond
	j := &countJudge{}
	n.Judge = j
	err := n.Run(context.Background())
	if !IsStop(err) || !strings.Contains(err.Error(), "never finished") {
		t.Fatalf("got %v", err)
	}
	es := readLedger(t, path)
	if len(es) != 1 || es[0].Outcome != api.OutcomeInfra || !strings.Contains(es[0].Error, "connection refused") {
		t.Fatalf("entries %+v", es)
	}
	if lab.waits < 2 || j.calls != 0 {
		t.Errorf("%d waits, %d judge calls", lab.waits, j.calls)
	}
}

func TestCancelingMidWaitAppendsNothing(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	lab := &flakyLab{fakeLab: &fakeLab{outcome: asPredicted}, wait: func(ctx context.Context, n int) error {
		if n == 2 {
			cancel()
			return ctx.Err()
		}
		return nil
	}}
	n, path := night(t, lab.fakeLab, map[Mode]int{None: 3})
	n.Lab = lab
	j := &countJudge{}
	n.Judge = j
	if err := n.Run(ctx); !errors.Is(err, context.Canceled) || IsStop(err) {
		t.Fatalf("got %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
	if es := readLedger(t, path); len(es) != 1 || j.calls != 1 {
		t.Errorf("%d entries, %d judge calls, want the first boot only", len(es), j.calls)
	}
}

// labd has a job done before it frees the Mac, Busy or Recovering, with
// no active job by then: the boot is scored on the Mac once it is freed,
// ready or needing hands, not on the Mac of that moment.
func TestABootIsScoredOnTheMacOnceTheJobFreesIt(t *testing.T) {
	for _, c := range []struct {
		name  string
		lab   *fakeLab
		hands bool
	}{
		{"busy, then ready", &fakeLab{outcome: asPredicted, busyAfter: 3}, false},
		{"recovering, then ready", &fakeLab{outcome: asPredicted, busyAfter: 3, busyState: api.StateRecovering}, false},
		{"busy, then needing hands", &fakeLab{outcome: asPredicted, busyAfter: 3, handsAfter: None}, true},
		{"needing hands at once", &fakeLab{outcome: asPredicted, handsAfter: None}, true},
	} {
		n, path := night(t, c.lab, map[Mode]int{None: 1})
		err := n.Run(context.Background())
		if c.hands != (IsStop(err) && strings.Contains(err.Error(), "needs hands")) || !c.hands && err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		es := readLedger(t, path)
		want := api.StateReady
		if c.hands {
			want = api.StateNeedsHands
		}
		if len(es) != 1 || es[0].DeviceState != string(want) || es[0].NeedsHands != c.hands || es[0].Lab == nil || es[0].Lab.NoHands == c.hands {
			t.Errorf("%s: %+v", c.name, es)
		}
	}
}

// A Mac labd never frees is scored as it is once ReadyTimeout ends.
func TestABootOnAMacNeverFreedIsScoredBusy(t *testing.T) {
	lab := &fakeLab{outcome: asPredicted, busyAfter: 1 << 30}
	n, path := night(t, lab, map[Mode]int{None: 1})
	n.ReadyTimeout = 50 * time.Millisecond
	if err := n.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	if es := readLedger(t, path); len(es) != 1 || es[0].DeviceState != string(api.StateBusy) || es[0].Lab.NoHands {
		t.Fatalf("entries %+v", es)
	}
}

// Canceled while it waits for labd to free the Mac, the night keeps no
// entry for the boot.
func TestCancelingWhileTheMacIsFreedAppendsNothing(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	lab := &fakeLab{outcome: asPredicted, busyAfter: 1 << 30}
	lab.looked = func() {
		if lab.busy > 0 && lab.busy < 1<<30-2 {
			cancel()
		}
	}
	n, path := night(t, lab, map[Mode]int{None: 1})
	n.ReadyTimeout = time.Minute
	if err := n.Run(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("got %v", err)
	}
	if _, err := os.Stat(path); err == nil {
		if es := readLedger(t, path); len(es) != 0 {
			t.Fatalf("entries %+v", es)
		}
	}
}

// Canceled on the look that finds the Mac freed, the night still keeps no
// entry for the boot.
func TestCancelingOnTheLookThatFindsTheMacFreedAppendsNothing(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	lab := &fakeLab{outcome: asPredicted, busyAfter: 1}
	after := 0
	lab.looked = func() {
		if len(lab.jobs) == 1 {
			if after++; after == 2 {
				cancel()
			}
		}
	}
	n, path := night(t, lab, map[Mode]int{None: 1})
	if err := n.Run(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("got %v", err)
	}
	if _, err := os.Stat(path); err == nil {
		if es := readLedger(t, path); len(es) != 0 {
			t.Fatalf("entries %+v", es)
		}
	}
}

// With no answer about the Mac after the job, the entry says so and the
// judge's verdict is not scored on whether hands were needed.
func TestABootWithNoLookAtTheMacIsNotScoredOnHands(t *testing.T) {
	lab := &fakeLab{outcome: asPredicted, unanswered: true}
	n, path := night(t, lab, map[Mode]int{None: 1})
	n.ReadyTimeout = 50 * time.Millisecond
	j := &countJudge{}
	n.Judge = j
	if err := n.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	es := readLedger(t, path)
	if len(es) != 1 || !strings.Contains(es[0].Error, "no answer about m1") || es[0].DeviceState != "" || es[0].Score != nil || es[0].Agent == nil || j.calls != 1 {
		t.Fatalf("entries %+v, %d judge calls", es, j.calls)
	}
}
