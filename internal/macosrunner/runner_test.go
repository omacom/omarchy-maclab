package macosrunner

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/agent/tests/bench/sets"
	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestAPersonalBootReportsItsBuildAndNothingElse(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	lab := newFakeLab(t, nil, nil)
	r, rebooted := newRunner(t, lab, h, b)
	if err := r.Boot(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(lab.polls) != 1 {
		t.Fatalf("polled %d times", len(lab.polls))
	}
	q := lab.polls[0]
	if q.Get("version") != "27.2.1" || q.Get("build") != "25C56" {
		t.Errorf("the boot reported %v", q)
	}
	if q.Get("boot") == "" || strings.Contains(q.Encode(), "6A1E1C9B") || q.Get("booted") != itoa(int(h.booted.Unix())) {
		t.Errorf("the boot is not told apart, or its session id is sent as it is: %v", q)
	}
	leftAlone(t, lab, h, b, *rebooted)
}

// leftAlone is a session nothing touched: no file fetched, no tool run, no
// setting changed, nothing uploaded, no reboot.
func leftAlone(t *testing.T, lab *fakeLab, h *fakeHost, b *bench, rebooted int) {
	t.Helper()
	if rebooted != 0 || lab.got != nil || len(lab.fetched) != 0 {
		t.Errorf("rebooted %d, uploaded %v, fetched %d files", rebooted, lab.got != nil, len(lab.fetched))
	}
	if ran := b.ran(); ran != "" {
		t.Errorf("tools ran:\n%s", ran)
	}
	if len(h.lpmSets) != 0 || len(h.brightSets) != 0 {
		t.Errorf("changed Low Power Mode %v, the backlight %v", h.lpmSets, h.brightSets)
	}
}

// A one-shot that never reached macOS leaves a started run behind in labd.
// The next macOS boot is a person's own, and the runner leaves it alone.
func TestAOneShotThatNeverStartedThenAPersonalBoot(t *testing.T) {
	cases := map[string]func(h *fakeHost, run *api.MacOSRun){
		"a boot hours after labd started the run": func(h *fakeHost, run *api.MacOSRun) {
			at := h.booted.Add(-3 * time.Hour)
			run.Started = &at
		},
		"a boot before labd started the run": func(h *fakeHost, run *api.MacOSRun) {
			at := h.booted.Add(10 * time.Minute)
			run.Started = &at
		},
		"a run labd never marked started": func(h *fakeHost, run *api.MacOSRun) {
			run.State, run.Started = api.MacOSQueued, nil
		},
		"a started run with no start time": func(h *fakeHost, run *api.MacOSRun) {
			run.Started = nil
		},
		"a boot that cannot be told apart": func(h *fakeHost, run *api.MacOSRun) {
			h.session = ""
		},
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			b := newBench(t)
			h := newFakeHost()
			run := startedRun(h, "mos-1", api.TierDefault)
			change(h, run)
			lab := newFakeLab(t, run, b.files)
			r, rebooted := newRunner(t, lab, h, b)
			if err := r.Boot(context.Background()); err != nil {
				t.Fatal(err)
			}
			if q := lab.polls[0]; q.Get("version") != "27.2.1" || q.Get("build") != "25C56" {
				t.Errorf("the boot reported %v", q)
			}
			leftAlone(t, lab, h, b, *rebooted)
		})
	}
}

// A run's boot that ended before it uploaded (a crash, the power) leaves the
// run running in labd: a later boot, even within the window, is not its.
func TestARunTakenByAnEarlierBootIsNotMeasuredAgain(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	run := startedRun(h, "mos-1", api.TierDefault)
	lab := newFakeLab(t, run, b.files)
	r, rebooted := newRunner(t, lab, h, b)
	if err := r.take("mos-1", "an earlier boot"); err != nil {
		t.Fatal(err)
	}
	if err := r.Boot(context.Background()); err != nil {
		t.Fatal(err)
	}
	leftAlone(t, lab, h, b, *rebooted)
}

// A run with no performance run has nowhere to upload: its boot measures
// nothing and goes back to Omarchy.
func TestARunWithNoPerformanceRunMeasuresNothingAndReboots(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	run := startedRun(h, "mos-1", api.TierDefault)
	run.PerfRun = 0
	lab := newFakeLab(t, run, b.files)
	r, rebooted := newRunner(t, lab, h, b)
	if err := r.Boot(context.Background()); err != nil {
		t.Fatal(err)
	}
	if *rebooted != 1 || lab.got != nil || len(lab.fetched) != 0 {
		t.Errorf("rebooted %d, uploaded %v, fetched %v", *rebooted, lab.got, lab.fetched)
	}
}

func TestTheRunsOwnBootRunsTheQuickListUploadsAndReboots(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
	r, rebooted := newRunner(t, lab, h, b)
	if err := r.Boot(context.Background()); err != nil {
		t.Fatal(err)
	}
	if *rebooted != 1 || lab.got == nil {
		t.Fatalf("rebooted %d, uploaded %v", *rebooted, lab.got)
	}
	up := lab.got
	if lab.upPath != "/api/macos/runner/performance/1/results" || up.State != Succeeded {
		t.Errorf("upload to %s: %s", lab.upPath, up.State)
	}
	var want []string
	for _, m := range b.set.List(sets.Quick) {
		if m.MacOS != nil {
			want = append(want, m.ID)
		}
	}
	var got []string
	for _, res := range up.Entries {
		got = append(got, res.Metric)
		if res.Set != "bench-1" {
			t.Errorf("%s of set %s", res.Metric, res.Set)
		}
	}
	if !slices.Equal(got, want) {
		t.Errorf("measured %v, want the Quick list's macOS metrics %v", got, want)
	}
	m := byMetric(up.Entries)
	checks := map[string]float64{
		"coremark-single": 10000.5, "motionmark": 950.25, "fio-seq-read": 3000, "stream-triad": 121,
		"speedometer": 400.5, "decode-h264-1080p": 300, "neural-engine-mobilenet-v1": 2500.5, "power-idle": 7.25,
	}
	for id, v := range checks {
		if res := m[id]; val(res) != v || res.Reason != "" {
			t.Errorf("%s: %+v, want %v", id, res, v)
		}
	}
	if s := m["motionmark"]; s.Spread == nil || *s.Spread != 30 || s.Unit != "score" || !s.HigherIsBetter || s.Version != "1.3" || s.Category != "GPU" {
		t.Errorf("motionmark: %+v", s)
	}
	if f := m["fio-seq-read"]; f.Capacity == nil || *f.Capacity != 1001 || f.Fill == nil || *f.Fill != 42.2 {
		t.Errorf("Storage without its SSD's capacity in GB and the disk's fill: %+v", f)
	}
	for _, res := range up.Entries {
		if res.Category != "Storage" && (res.Capacity != nil || res.Fill != nil) {
			t.Errorf("%s carries Storage's capacity or fill", res.Metric)
		}
	}
	if d := m["decode-h264-1080p"]; d.API != "VideoToolbox" {
		t.Errorf("decode: %+v", d)
	}
	if p := m["power-idle"]; p.HigherIsBetter || p.Unit != "W" {
		t.Errorf("power: %+v", p)
	}
	for _, res := range up.Entries {
		if res.CoolDown != 30 {
			t.Errorf("%s: cool-down %v, want 30 s with no sensor", res.Metric, res.CoolDown)
		}
	}
	ran := b.ran()
	for _, w := range []string{"coremark M1 0x0 0x0 0x66 0 7 1 2000\n", "smc-power --seconds 60", "-hwaccel videotoolbox", "MobileNetV1.mlmodelc\n", "stream 50331648\n"} {
		if !strings.Contains(ran, w) {
			t.Errorf("no %q in what ran:\n%s", w, ran)
		}
	}
	for _, not := range []string{"7zz", "clpeak", "llama-bench", "mlx-bench", "--rw=randread", "M12"} {
		if strings.Contains(ran, not) {
			t.Errorf("%q ran in the Quick list", not)
		}
	}
	if _, err := os.Stat(filepath.Join(r.Dir, "fio-scratch")); !os.IsNotExist(err) {
		t.Errorf("Storage's file was left behind: %v", err)
	}
	if c := up.Conditions; !c.OnAC || c.Backlight == nil || *c.Backlight != 50 || c.RefreshHz == nil || *c.RefreshHz != 60 ||
		c.FreePercent == nil || *c.FreePercent != 57.8 || c.CPUBusy != 4 || c.LowPowerMode {
		t.Errorf("conditions %+v", c)
	}
	if h.bright != 0.8 || !slices.Equal(h.brightSets, []float64{0.5, 0.8}) {
		t.Errorf("the backlight went %v", h.brightSets)
	}
	for _, f := range []string{"bench.json", "bench-conditions.json", "bench.log"} {
		if st, err := os.Stat(filepath.Join(r.Dir, f)); err != nil || st.Mode().Perm() != 0o600 {
			t.Errorf("%s: %v %v", f, st, err)
		}
	}
	if log, _ := os.ReadFile(filepath.Join(r.Dir, "bench.log")); !strings.Contains(string(log), "CoreMark 1.0") {
		t.Error("the tools' own output is not in the private log")
	}
}

func TestTheFullListMeasuresEveryMacOSMetric(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
	r, _ := newRunner(t, lab, h, b)
	if err := r.Boot(context.Background()); err != nil {
		t.Fatal(err)
	}
	up := lab.got
	if up.State != Succeeded {
		t.Errorf("upload %s", up.State)
	}
	m := byMetric(up.Entries)
	if _, ok := m["boot-time"]; ok {
		t.Error("an Omarchy only metric ran on macOS")
	}
	want := map[string]float64{
		"coremark-single": 10000.5, "coremark-all": 120000.5, "7zip": 44515, "motionmark": 950.25,
		"clpeak-global-bandwidth": 350, "clpeak-fp32": 13500,
		"fio-seq-read": 3000, "fio-seq-write": 2000, "fio-rand-read-4k": 500, "fio-rand-write-4k": 300,
		"stream-triad": 121, "stream-copy": 110.001, "speedometer": 400.5, "jetstream": 260.75,
		"decode-h264-1080p": 300, "neural-engine-mobilenet-v1": 2500.5,
		"llama-prompt-gpu": 900.5, "llama-gen-gpu": 80.5, "llama-gen-cpu": 30.25, "mlx-matmul-fp16": 13.5,
		"power-idle": 7.25,
	}
	for id, v := range want {
		if res := m[id]; val(res) != v || res.Reason != "" {
			t.Errorf("%s: %+v, want %v", id, res, v)
		}
	}
	if j := m["jetstream"]; j.Spread != nil {
		t.Errorf("jetstream has a spread it does not give: %v", *j.Spread)
	}
	if l := m["llama-gen-gpu"]; l.Spread == nil || *l.Spread != 0.5 || l.API != "Metal" {
		t.Errorf("llama: %+v", l)
	}
	for _, id := range []string{"power-playback-1080p", "power-all-core"} {
		if p := m[id]; p.Value == nil || *p.Value <= 0 || p.Unit != "J" || p.Reason != "" {
			t.Errorf("%s: %+v", id, p)
		}
	}
	if hevc := m["decode-hevc-4k"]; hevc.Value != nil || hevc.Reason != PlaceholderFile {
		t.Errorf("a metric with a placeholder file: %+v", hevc)
	}
	ran := b.ran()
	for _, w := range []string{
		"coremark M12 0x0 0x0 0x66 0 7 1 2000\n", "coremark M12 0x0 0x0 0x66 333334 7 1 2000\n", "7zz b", "clpeak --opencl --global-memory-bandwidth --single-precision-compute",
		"--size=8g --rw=write --bs=1m --direct=1 --ioengine=psync --thread --iodepth=1 --refill_buffers --end_fsync=1",
		"--direct=1 --ioengine=psync --thread --output-format=json --rw=randread --bs=4k --numjobs=32 --iodepth=1 --size=256m --offset_increment=256m --time_based --runtime=30 --norandommap --randrepeat=0 --group_reporting",
		"-p 512 -n 128 -ngl 999", "-p 0 -n 128 -ngl 0", "-re -hwaccel videotoolbox",
	} {
		if !strings.Contains(ran, w) {
			t.Errorf("no %q in what ran:\n%s", w, ran)
		}
	}
	if n := strings.Count(ran, "--name=fill"); n != 1 {
		t.Errorf("Storage's file was filled %d times", n)
	}
}

func TestARunThatNamesMetricsMeasuresThemAlone(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	run := startedRun(h, "mos-3", api.TierExtended)
	run.Metrics = []string{"clpeak-fp32", "7zip"}
	lab := newFakeLab(t, run, b.files)
	r, _ := newRunner(t, lab, h, b)
	if err := r.Boot(context.Background()); err != nil {
		t.Fatal(err)
	}
	m := byMetric(lab.got.Entries)
	if len(lab.got.Entries) != 2 || val(m["clpeak-fp32"]) != 13500 || val(m["7zip"]) != 44515 {
		t.Errorf("uploaded %+v", lab.got.Entries)
	}
	if ran := b.ran(); strings.Contains(ran, "coremark") || strings.Contains(ran, "--rw=") {
		t.Errorf("ran more than was asked:\n%s", ran)
	}
}

func TestBrowsersRunHeadlessOnTheGPUInAFreshProfile(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
	r, _ := newRunner(t, lab, h, b)
	if err := r.Boot(context.Background()); err != nil {
		t.Fatal(err)
	}
	args, err := os.ReadFile(b.log + ".chrome-args")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"--headless", "--enable-gpu", "--window-size=1920,1080", "--screen-info={0,0 3840x2160 devicePixelRatio=2}", "--remote-debugging-port=0"} {
		if !strings.Contains(string(args), f+"\n") {
			t.Errorf("chrome ran without %s: %s", f, args)
		}
	}
	if !strings.Contains(string(args), "--user-data-dir="+r.ShareDir) {
		t.Errorf("the profile is not a fresh one: %s", args)
	}
	if !strings.Contains(string(args), "about:blank\n") {
		t.Errorf("chrome did not open about:blank first: %s", args)
	}
	if strings.Contains(string(args), "http://") {
		t.Errorf("chrome launched directly with benchmark URL instead of about:blank: %s", args)
	}
	nav := strings.Join(b.dt.navigatedURLs(), "\n")
	if !strings.Contains(nav, "/?startAutomatically&iterationCount=10") {
		t.Errorf("speedometer's page was not navigated via CDP: %q", nav)
	}
	pages := strings.Join(b.dt.servedPages(), "\n")
	if !strings.Contains(pages, "MotionMark 1.3") || !strings.Contains(pages, "Speedometer 3.1") {
		t.Errorf("the pages served: %q", pages)
	}
	if left, _ := os.ReadDir(r.ShareDir); len(left) != 0 {
		t.Errorf("the share folder was left behind: %v", left)
	}
}

func TestABrowserNotDrawnOnTheGPUAt60HzDoesNotCount(t *testing.T) {
	for _, c := range []struct {
		renderer string
		hz       float64
		want     Reason
	}{
		{"Google SwiftShader", 60, SoftwareRenderer},
		{"", 60, SoftwareRenderer},
		{"ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Max)", 30, FellBack},
		{"ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Max)", 120, FellBack},
	} {
		b := newBench(t)
		b.dt.renderer, b.dt.hz = c.renderer, c.hz
		h := newFakeHost()
		lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		for _, id := range []string{"motionmark", "speedometer"} {
			if res := m[id]; res.Value != nil || res.Reason != c.want {
				t.Errorf("%q at %v Hz: %s %+v, want %s", c.renderer, c.hz, id, res, c.want)
			}
		}
		want := Succeeded
		if c.want == SoftwareRenderer {
			want = Failed
		}
		if lab.got.State != want {
			t.Errorf("%q at %v Hz: the run %s, want %s", c.renderer, c.hz, lab.got.State, want)
		}
		if len(b.dt.navigatedURLs()) != 0 {
			t.Errorf("%q at %v Hz: navigated before probe passed: %v", c.renderer, c.hz, b.dt.navigatedURLs())
		}
	}
}

func TestBrowserNavigationErrorFailsImmediately(t *testing.T) {
	b := newBench(t)
	b.dt.navErr = "net::ERR_CONNECTION_REFUSED"
	h := newFakeHost()
	lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
	r, _ := newRunner(t, lab, h, b)
	r.Boot(context.Background())
	m := byMetric(lab.got.Entries)
	for _, id := range []string{"motionmark", "speedometer"} {
		if res := m[id]; res.Value != nil || res.Reason != Error {
			t.Errorf("%s: got %+v, want error", id, res)
		}
	}
	if lab.got.State != Failed {
		t.Errorf("run state = %s, want failed", lab.got.State)
	}
	for _, e := range b.dt.evaluated() {
		for id, app := range webApps {
			if e == app.ready || e == app.start || e == app.done || e == app.result {
				t.Errorf("%s: the page was polled after Page.navigate failed: %q", id, e)
			}
		}
	}
}

// MotionMark starts only once its controller's start button is enabled:
// not while the controller is absent or calibrating, though the page's
// DOM button is there and enabled all along.
func TestMotionMarkStartsOnlyAfterCalibration(t *testing.T) {
	b := newBench(t)
	b.dt.mmStates = []string{"absent", "disabled", "enabled"}
	h := newFakeHost()
	lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
	r, _ := newRunner(t, lab, h, b)
	r.Boot(context.Background())
	if res := byMetric(lab.got.Entries)["motionmark"]; res.Value == nil {
		t.Fatalf("motionmark: got %+v, want a score", res)
	}
	mm := webApps["motionmark"]
	checks := 0
	for _, e := range b.dt.evaluated() {
		switch e {
		case mm.ready:
			checks++
		case mm.start:
			if checks != 3 {
				t.Errorf("startBenchmark() after %d readiness checks, want 3 (absent, disabled, enabled)", checks)
			}
			return
		}
	}
	t.Error("startBenchmark() was never sent")
}

func TestFromBench4MotionMarkAndSpeedometerCountTheDrawProbesFrameRate(t *testing.T) {
	for _, c := range []struct {
		drawHz float64
		want   Reason
	}{{2.3, FellBack}, {60, ""}} {
		b := newBench(t)
		for i, m := range b.set.Metrics {
			if m.ID == "motionmark" || m.ID == "speedometer" {
				s := map[string]any{"refresh_measured_on": "draw_probe"}
				for k, v := range m.Settings {
					s[k] = v
				}
				b.set.Metrics[i].Settings = s
			}
		}
		b.dt.drawHz = c.drawHz
		h := newFakeHost()
		lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		for _, id := range []string{"motionmark", "speedometer"} {
			if res := m[id]; (c.want == "") != (res.Value != nil) || res.Reason != c.want {
				t.Errorf("draw probe at %v Hz: %s %+v, want %q", c.drawHz, id, res, c.want)
			}
		}
	}
}

func TestTheDrawProbeIsOmarchys(t *testing.T) {
	py, err := os.ReadFile("../agent/tests/bench/bench.py")
	if err != nil {
		t.Fatal(err)
	}
	blk := string(py)
	i := strings.Index(blk, "DRAW_RATE = (")
	if i < 0 {
		t.Fatal("bench.py has no DRAW_RATE")
	}
	blk = blk[i:]
	blk = blk[:strings.Index(blk, ")\n\n")]
	var js strings.Builder
	for _, m := range regexp.MustCompile(`"([^"]*)"`).FindAllStringSubmatch(blk, -1) {
		js.WriteString(m[1])
	}
	if js.String() != drawRate {
		t.Errorf("drawRate is not bench.py's DRAW_RATE:\n%s\n%s", drawRate, js.String())
	}
}

func TestWorkThatDidNotRunWhereItSaysFellBack(t *testing.T) {
	for env, ids := range map[string][]string{
		"FAKE_CL_DEVICE=Apple CPU": {"clpeak-global-bandwidth", "clpeak-fp32"},
		"FAKE_FFMPEG_SW=1":         {"decode-h264-1080p", "power-playback-1080p"},
		"FAKE_ANE_PLACEMENT=cpu":   {"neural-engine-mobilenet-v1"},
		"FAKE_LLAMA_OFFLOADED=20":  {"llama-prompt-gpu", "llama-gen-gpu"},
		"FAKE_MLX_NOGPU=1":         {"mlx-matmul-fp16"},
		"FAKE_FIO_DIRECT=0":        {"fio-seq-read", "fio-seq-write", "fio-rand-read-4k", "fio-rand-write-4k"},
	} {
		t.Run(env, func(t *testing.T) {
			k, v, _ := strings.Cut(env, "=")
			t.Setenv(k, v)
			b := newBench(t)
			h := newFakeHost()
			lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
			r, _ := newRunner(t, lab, h, b)
			r.Boot(context.Background())
			m := byMetric(lab.got.Entries)
			for _, id := range ids {
				if res := m[id]; res.Value != nil || res.Reason != FellBack {
					t.Errorf("%s: %+v", id, res)
				}
			}
			if res := m["coremark-single"]; res.Value == nil {
				t.Errorf("the rest did not run: %+v", res)
			}
		})
	}
	t.Run("frames short of the set's count", func(t *testing.T) {
		b := newBench(t)
		for i, m := range b.set.Metrics {
			if m.ID == "decode-h264-1080p" || m.ID == "power-playback-1080p" {
				b.set.Metrics[i].Settings = maps.Clone(m.Settings)
				b.set.Metrics[i].Settings["frames"] = float64(601)
			}
		}
		h := newFakeHost()
		lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		for _, id := range []string{"decode-h264-1080p", "power-playback-1080p"} {
			if res := m[id]; res.Value != nil || res.Reason != Error {
				t.Errorf("%s with 600 of 601 frames: %+v", id, res)
			}
		}
	})
	t.Run("a decode spent on the CPU", func(t *testing.T) {
		t.Setenv("FAKE_FFMPEG_UTIME", "3.000")
		b := newBench(t)
		for i, m := range b.set.Metrics {
			if m.ID == "decode-h264-1080p" || m.ID == "power-playback-1080p" {
				b.set.Metrics[i].Settings = maps.Clone(m.Settings)
				b.set.Metrics[i].Settings["frames"] = float64(600)
			}
		}
		h := newFakeHost()
		lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		for _, id := range []string{"decode-h264-1080p", "power-playback-1080p"} {
			if res := m[id]; res.Value != nil || res.Reason != FellBack {
				t.Errorf("%s with 3 s of CPU in 2 s: %+v", id, res)
			}
		}
	})
	t.Run("no OpenCL platform", func(t *testing.T) {
		t.Setenv("FAKE_CL_PLATFORM", "")
		b := newBench(t)
		b.files["clpeak"] = tarGz(map[string]string{"bench-clpeak/bin/clpeak": "#!/bin/sh\necho 'no platforms found'\n"})
		h := newFakeHost()
		for i, f := range b.set.Files[sets.MacOS] {
			if f.ID == "clpeak" {
				b.set.Files[sets.MacOS][i].SHA256 = sum(b.files["clpeak"])
			}
		}
		lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		if res := byMetric(lab.got.Entries)["clpeak-fp32"]; res.Reason != NoDriver {
			t.Errorf("clpeak with no OpenCL: %+v", res)
		}
	})
}

func TestPowerNeedsPSTROnACWithTheBatteryNotCharging(t *testing.T) {
	power := []string{"power-idle", "power-playback-1080p", "power-all-core"}
	t.Run("no PSTR", func(t *testing.T) {
		t.Setenv("FAKE_SMC_ABSENT", "1")
		b := newBench(t)
		h := newFakeHost()
		lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		for _, id := range power {
			if res := m[id]; res.Value != nil || res.Reason != NoComparableSensor {
				t.Errorf("%s: %+v", id, res)
			}
		}
		if lab.got.State != Succeeded {
			t.Errorf("no sensor failed the run: %s", lab.got.State)
		}
	})
	t.Run("charging", func(t *testing.T) {
		b := newBench(t)
		h := newFakeHost()
		h.power.Charging = true
		lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		for _, id := range power {
			if res := m[id]; res.Reason != BatteryCharging {
				t.Errorf("%s: %+v", id, res)
			}
		}
		if res := m["coremark-single"]; res.Value == nil {
			t.Errorf("a charging battery stopped the rest: %+v", res)
		}
		if strings.Contains(b.ran(), "smc-power") {
			t.Error("smc-power ran while the battery charged")
		}
	})
}

func TestARunOffACOrBusyIsRefusedAndMeasuresNothing(t *testing.T) {
	for name, c := range map[string]struct {
		change func(*fakeHost)
		want   Reason
	}{
		"on battery": {func(h *fakeHost) { h.power.OnAC = false }, NotOnAC},
		"busy":       {func(h *fakeHost) { h.busy = 60 }, NotIdle},
	} {
		t.Run(name, func(t *testing.T) {
			b := newBench(t)
			h := newFakeHost()
			h.lpm = true
			c.change(h)
			lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
			r, rebooted := newRunner(t, lab, h, b)
			r.Boot(context.Background())
			if *rebooted != 1 || lab.got == nil {
				t.Fatalf("rebooted %d, uploaded %v", *rebooted, lab.got != nil)
			}
			if lab.got.State != Failed || len(lab.got.Entries) == 0 {
				t.Errorf("upload %s with %d results", lab.got.State, len(lab.got.Entries))
			}
			for _, res := range lab.got.Entries {
				if res.Value != nil || res.Reason != c.want {
					t.Errorf("%s: %+v", res.Metric, res)
				}
			}
			if ran := b.ran(); ran != "" {
				t.Errorf("tools ran:\n%s", ran)
			}
			if len(h.lpmSets) != 0 || len(h.brightSets) != 0 {
				t.Errorf("a refused run changed Low Power Mode %v, the backlight %v", h.lpmSets, h.brightSets)
			}
		})
	}
}

func TestLowPowerModeIsTurnedOffAndPutBack(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	h.lpm = true
	lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
	r, _ := newRunner(t, lab, h, b)
	r.Boot(context.Background())
	if !slices.Equal(h.lpmSets, []bool{false, true}) || !h.lpm {
		t.Errorf("Low Power Mode went %v", h.lpmSets)
	}
	if c := lab.got.Conditions; c.LowPowerMode {
		t.Errorf("measured with Low Power Mode on: %+v", c)
	}
}

func TestConditionsWaitsForBootCPUToSettle(t *testing.T) {
	h := newFakeHost()
	h.busies = []float64{62.0, 38.5, 2.5}
	s := &session{r: &Runner{Host: h}}
	var c Conditions
	restore, refused := s.conditions(context.Background(), nil, &c)
	if refused != "" {
		t.Fatalf("refused %q, want empty after CPU settles", refused)
	}
	defer restore()
	if c.CPUBusy != 2.5 {
		t.Errorf("CPUBusy = %v, want 2.5", c.CPUBusy)
	}
	if want := 2 * busyStep; h.slept != want {
		t.Errorf("waited %v, want %v", h.slept, want)
	}
}

func TestTheCoolDownWaitsForTheHottestSensor(t *testing.T) {
	h := newFakeHost()
	s := &session{r: &Runner{Host: h}}
	h.temps = []float64{70, 62, 55, 49}
	if got := s.coolDown(context.Background()); got != 15 {
		t.Errorf("cooled %v s, want 15", got)
	}
	h.temps = []float64{90}
	if got := s.coolDown(context.Background()); got != 60 {
		t.Errorf("cooled %v s, want at most 60", got)
	}
	h.temps = nil
	if got := s.coolDown(context.Background()); got != 30 {
		t.Errorf("cooled %v s with no sensor, want 30", got)
	}
}

func TestStorageKeepsAFifthOfTheDiskFree(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	h.total, h.free = 256<<30, 58<<30 // 50 GiB left after the file, under a fifth
	lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
	r, _ := newRunner(t, lab, h, b)
	r.Boot(context.Background())
	m := byMetric(lab.got.Entries)
	for _, id := range []string{"fio-seq-read", "fio-seq-write", "fio-rand-read-4k", "fio-rand-write-4k"} {
		if res := m[id]; res.Value != nil || res.Reason != DiskTooFull {
			t.Errorf("%s: %+v", id, res)
		}
	}
	if strings.Contains(b.ran(), "fio ") {
		t.Error("fio ran on a disk too full")
	}
	if res := m["fio-seq-read"]; res.Capacity == nil || res.Fill == nil || *res.Fill != 80.5 {
		t.Errorf("a full disk's row without its capacity and fill: %+v", res)
	}
	if lab.got.State != Succeeded {
		t.Errorf("a full disk failed the run: %s", lab.got.State)
	}
}

func TestACancelledRunRemovesStoragesFileAndPutsEverythingBack(t *testing.T) {
	t.Setenv("FAKE_FIO_SLEEP", "20")
	b := newBench(t)
	h := newFakeHost()
	h.lpm = true
	run := startedRun(h, "mos-2", api.TierExtended)
	lab := newFakeLab(t, run, b.files)
	r, _ := newRunner(t, lab, h, b)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		for !strings.Contains(b.ran(), "--rw=randread") {
			time.Sleep(20 * time.Millisecond)
		}
		cancel()
	}()
	start := time.Now()
	up, _ := r.Run(ctx, run)
	if time.Since(start) > 15*time.Second {
		t.Errorf("fio was not stopped: %v", time.Since(start))
	}
	if _, err := os.Stat(filepath.Join(r.Dir, "fio-scratch")); !os.IsNotExist(err) {
		t.Errorf("Storage's file was left behind: %v", err)
	}
	if !h.lpm || h.bright != 0.8 || !up.Conditions.Restored || !slices.Equal(h.lpmSets, []bool{false, true}) {
		t.Errorf("not put back: Low Power Mode %v, backlight %v, %+v", h.lpm, h.bright, up.Conditions)
	}
	m := byMetric(up.Entries)
	for _, id := range []string{"fio-rand-read-4k", "stream-triad", "power-all-core"} {
		if res := m[id]; res.Reason != NotRun {
			t.Errorf("%s: %+v", id, res)
		}
	}
	if res := m["fio-seq-read"]; res.Value == nil {
		t.Errorf("what ran before is lost: %+v", res)
	}
}

// The results carry only the allowlisted fields and fixed reason codes,
// every string the set's: the tools' text (a user name, a path) never.
func TestResultsCarryNoFreeText(t *testing.T) {
	t.Setenv("FAKE_ANE_PLACEMENT", "cpu")
	b := newBench(t)
	h := newFakeHost()
	run := startedRun(h, "mos-2", api.TierExtended)
	run.PerfRun = 7
	lab := newFakeLab(t, run, b.files)
	r, _ := newRunner(t, lab, h, b)
	r.Boot(context.Background())
	if lab.upPath != "/api/macos/runner/performance/7/results" {
		t.Errorf("uploaded to %s", lab.upPath)
	}
	if strings.Contains(strings.ToLower(string(lab.raw)), "alice") || strings.Contains(string(lab.raw), "/Users") {
		t.Errorf("the upload carries a tool's text: %s", lab.raw)
	}
	var up map[string]json.RawMessage
	json.Unmarshal(lab.raw, &up)
	for k := range up {
		if !slices.Contains([]string{"entries", "conditions", "state"}, k) {
			t.Errorf("the upload carries %q", k)
		}
	}
	var conditions map[string]any
	json.Unmarshal(up["conditions"], &conditions)
	for k := range conditions {
		if !slices.Contains(ConditionFields, k) {
			t.Errorf("the conditions carry %q", k)
		}
	}
	var results []map[string]any
	json.Unmarshal(up["entries"], &results)
	if len(results) == 0 {
		t.Fatal("no results")
	}
	for _, res := range results {
		for k, v := range res {
			if !slices.Contains(ResultFields, k) {
				t.Errorf("a result carries %q", k)
			}
			if k == "reason" && v != nil && !Reason(v.(string)).Known() {
				t.Errorf("reason %q is not a fixed code", v)
			}
		}
		if _, ok := res["reason"]; !ok {
			t.Errorf("a result has no reason field, null or a code: %v", res)
		}
		m, ok := b.set.Metric(res["metric"].(string))
		if !ok || res["version"] != m.Version || res["unit"] != m.Unit || res["category"] != m.Category || res["set"] != "bench-1" {
			t.Errorf("a result's strings are not the set's: %v", res)
		}
		if api, ok := res["api"]; ok && api != m.MacOS.API {
			t.Errorf("api %v, the set's %q", api, m.MacOS.API)
		}
	}
	var log []byte
	log, _ = os.ReadFile(filepath.Join(r.Dir, "bench.log"))
	if !strings.Contains(string(log), "alice") {
		t.Error("the tools' text is not kept in the private log")
	}
}

func TestAToolThatFailsIsAnErrorAndTheRunGoesOn(t *testing.T) {
	b := newBench(t)
	b.files["7zip"] = tarGz(map[string]string{"7zz": "#!/bin/sh\necho 'cannot open /Users/alice' >&2\nexit 2\n"})
	for i, f := range b.set.Files[sets.MacOS] {
		if f.ID == "7zip" {
			b.set.Files[sets.MacOS][i].SHA256 = sum(b.files["7zip"])
		}
	}
	h := newFakeHost()
	lab := newFakeLab(t, startedRun(h, "mos-2", api.TierExtended), b.files)
	r, rebooted := newRunner(t, lab, h, b)
	r.Boot(context.Background())
	m := byMetric(lab.got.Entries)
	if res := m["7zip"]; res.Value != nil || res.Reason != Error {
		t.Errorf("7zip: %+v", res)
	}
	if res := m["jetstream"]; res.Value == nil {
		t.Errorf("the run stopped: %+v", res)
	}
	if lab.got.State != Failed || *rebooted != 1 {
		t.Errorf("an error did not fail the run: %s, rebooted %d", lab.got.State, *rebooted)
	}
}

// A file that is not what labd pinned is not used, and the Mac still goes
// back to Omarchy.
func TestAFileNotMatchingItsSHA256IsRefused(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	run := startedRun(h, "mos-1", api.TierDefault)
	lab := newFakeLab(t, run, b.files)
	lab.files[run.Artifacts[0].SHA256] = []byte("changed")
	r, rebooted := newRunner(t, lab, h, b)
	if err := r.Boot(context.Background()); err == nil {
		t.Error("ran with a changed file")
	}
	if lab.got == nil || lab.got.State != Failed || strings.Contains(string(lab.raw), "sha256") {
		t.Fatalf("uploaded %s", lab.raw)
	}
	for _, res := range lab.got.Entries {
		if res.Reason != Error {
			t.Errorf("%s: %+v", res.Metric, res)
		}
	}
	if *rebooted != 1 || b.ran() != "" {
		t.Errorf("rebooted %d, ran %q", *rebooted, b.ran())
	}
}

// A file labd hands that is not the set's is never run either.
func TestAFileThatIsNotTheSetsIsAnError(t *testing.T) {
	b := newBench(t)
	h := newFakeHost()
	b.files["stream"] = tarGz(map[string]string{"bench-stream/bin/stream": "#!/bin/sh\necho other\n"})
	lab := newFakeLab(t, startedRun(h, "mos-1", api.TierDefault), b.files)
	r, _ := newRunner(t, lab, h, b)
	r.Boot(context.Background())
	if res := byMetric(lab.got.Entries)["stream-triad"]; res.Reason != Error {
		t.Errorf("stream-triad: %+v", res)
	}
	if strings.Contains(b.ran(), "other") || strings.Contains(b.ran(), "stream ") {
		t.Error("a file not the set's ran")
	}
}

func TestEnrollKeepsTheSecretPrivate(t *testing.T) {
	lab := newFakeLab(t, nil, nil)
	path := filepath.Join(t.TempDir(), "etc", "macos-runner.json")
	h := newFakeHost()
	if err := Enroll(context.Background(), lab.srv.URL, "mos_enr_once", "maralc", path, h); err != nil {
		t.Fatal(err)
	}
	// The build is told at enrollment, as at every boot, and nothing else.
	if q := lab.enrolQuery; len(q) != 2 || q.Get("version") != h.version || q.Get("build") != h.build {
		t.Errorf("enrolled telling labd %v", q)
	}
	st, err := os.Stat(path)
	if err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("%v %v", st, err)
	}
	c, err := LoadConfig(path)
	if err != nil || c.Secret != "mos_secret" || c.Mac != "m2-max" || c.GUIUser != "maralc" || c.Server != lab.srv.URL {
		t.Errorf("%+v %v", c, err)
	}
	if err := Enroll(context.Background(), lab.srv.URL, "mos_enr_once", "", path, h); err == nil {
		t.Error("enrolled twice with one token")
	}
}

func TestMacOSOwnWordsAreRead(t *testing.T) {
	if v, err := parse7zip("junk\nTot:             977   4554  44515\n"); err != nil || v != 44515 {
		t.Errorf("%v %v", v, err)
	}
	if p := parseBatt("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t80%; charging; 1:00 remaining present: true\n"); !p.OnAC || !p.Battery || !p.Charging {
		t.Errorf("charging: %+v", p)
	}
	if p := parseBatt("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t80%; AC attached; not charging present: true\n"); !p.OnAC || p.Charging {
		t.Errorf("not charging: %+v", p)
	}
	if p := parseBatt("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t80%; discharging; 4:00 remaining present: true\n"); p.OnAC {
		t.Errorf("on battery: %+v", p)
	}
	if p := parseBatt("Now drawing from 'AC Power'\n"); !p.OnAC || p.Battery {
		t.Errorf("a Mac with no battery: %+v", p)
	}
	if b, err := parseTopBusy("CPU usage: 50.0% user, 20.0% sys, 30.0% idle\nCPU usage: 3.5% user, 2.5% sys, 94.0% idle\n"); err != nil || b != 6 {
		t.Errorf("busy %v %v", b, err)
	}
	custom := "Battery Power:\n lowpowermode         1\n sleep 1\nAC Power:\n lowpowermode         0\n sleep 10\n"
	if parseLowPowerMode(custom, true) {
		t.Error("read the battery's Low Power Mode for AC")
	}
	if !parseLowPowerMode(custom, false) {
		t.Error("missed battery Low Power Mode when on battery")
	}
	if !parseLowPowerMode("AC Power:\n lowpowermode         1\nBattery Power:\n lowpowermode 0\n", true) || !parseLowPowerMode(" lowpowermode 1\n", true) {
		t.Error("Low Power Mode on, not read")
	}
	if parseLowPowerMode("AC Power:\n lowpowermode         1\nBattery Power:\n lowpowermode 0\n", false) {
		t.Error("read AC Low Power Mode for battery")
	}
	if v, b, err := checkSWVers("27.2.1\n", "25C56\n"); err != nil || v != "27.2.1" || b != "25C56" {
		t.Errorf("%q %q %v", v, b, err)
	}
	if _, _, err := checkSWVers("ProductName: macOS /Users/alice", "25C56"); err == nil {
		t.Error("sw_vers text other than a version is reported")
	}
	if rates := parseStream("Copy:   110000.5  0.1\nTriad:   121000.4 0.1\n"); rates["copy"] != 110000.5 || rates["triad"] != 121000.4 {
		t.Errorf("stream %v", rates)
	}
	if d, err := parseDisplayState("awake 0.500\n"); err != nil || !d.HasBuiltin || !d.Awake || !d.HasBrightness || d.Brightness != 0.5 {
		t.Errorf("display awake: %+v %v", d, err)
	}
	if d, err := parseDisplayState("asleep 0.500\n"); err != nil || !d.HasBuiltin || d.Awake {
		t.Errorf("display asleep: %+v %v", d, err)
	}
	if d, err := parseDisplayState("none\n"); err != nil || d.HasBuiltin {
		t.Errorf("display none: %+v %v", d, err)
	}
	if _, err := parseDisplayState("bogus"); err == nil {
		t.Error("invalid display state accepted")
	}
	ioregDischargingU64 := `+-o AppleSmartBattery  <class AppleSmartBattery>
    {
      "ExternalConnected" = No
      "IsCharging" = No
      "Voltage" = 12000
      "InstantAmperage" = 18446744073709551116
    }`
	if w, ok, err := parseSmartBatteryDischarge(ioregDischargingU64); err != nil || !ok || w != 6.0 {
		t.Errorf("battery discharge (uint64 two's-complement): w=%v ok=%v err=%v", w, ok, err)
	}
	ioregAmperageFallback := `+-o AppleSmartBattery  <class AppleSmartBattery>
    {
      "ExternalConnected" = No
      "IsCharging" = No
      "Voltage" = 12000
      "Amperage" = 18446744073709551266
    }`
	if w, ok, err := parseSmartBatteryDischarge(ioregAmperageFallback); err != nil || !ok || w != 4.2 {
		t.Errorf("battery discharge (Amperage uint64 fallback): w=%v ok=%v err=%v", w, ok, err)
	}
	ioregSigned := `+-o AppleSmartBattery  <class AppleSmartBattery>
    {
      "ExternalConnected" = No
      "IsCharging" = No
      "Voltage" = 12000
      "InstantAmperage" = -500
    }`
	if w, ok, err := parseSmartBatteryDischarge(ioregSigned); err != nil || !ok || w != 6.0 {
		t.Errorf("battery discharge (signed): w=%v ok=%v err=%v", w, ok, err)
	}
	ioregPositive := `+-o AppleSmartBattery  <class AppleSmartBattery>
    {
      "ExternalConnected" = No
      "IsCharging" = No
      "Voltage" = 12000
      "InstantAmperage" = 500
    }`
	if _, ok, err := parseSmartBatteryDischarge(ioregPositive); err != nil || ok {
		t.Errorf("positive amperage should not report discharge: ok=%v err=%v", ok, err)
	}
	ioregAC := `+-o AppleSmartBattery  <class AppleSmartBattery>
    {
      "ExternalConnected" = Yes
      "IsCharging" = No
      "Voltage" = 12000
      "InstantAmperage" = 0
    }`
	if _, ok, err := parseSmartBatteryDischarge(ioregAC); err != nil || ok {
		t.Errorf("battery on AC should not report discharge: ok=%v err=%v", ok, err)
	}
	if !strings.Contains(displayStateJXA, "CGGetOnlineDisplayList") {
		t.Error("displayStateJXA does not scan online displays with CGGetOnlineDisplayList")
	}
}

func TestPollStopsImmediatelyWhenCancelled(t *testing.T) {
	t.Run("already cancelled before Boot", func(t *testing.T) {
		h := newFakeHost()
		lab := newFakeLab(t, nil, nil)
		r, _ := newRunner(t, lab, h, newBench(t))
		r.NetworkWait = 5 * time.Minute
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		start := time.Now()
		err := r.Boot(ctx)
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Boot(canceled) = %v, want context.Canceled", err)
		}
		if time.Since(start) > time.Second {
			t.Errorf("Boot(canceled) took %v", time.Since(start))
		}
		if len(lab.polls) != 0 {
			t.Errorf("polled %d times with already-cancelled context", len(lab.polls))
		}
	})

	t.Run("cancelled while retrying unreachable labd", func(t *testing.T) {
		// Closed test server refuses connections immediately so poll enters retry sleep.
		closed := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
		url := closed.URL
		closed.Close()

		var logs int
		h := newFakeHost()
		r := &Runner{
			Config:      Config{Server: url, Mac: "m2-max", Secret: "mos_secret"},
			Dir:         t.TempDir(),
			Host:        h,
			Reboot:      func() error { t.Error("rebooted on cancelled boot"); return nil },
			NetworkWait: 5 * time.Minute,
			Log:         func(string, ...any) { logs++ },
		}
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go func() {
			time.Sleep(100 * time.Millisecond)
			cancel()
		}()
		start := time.Now()
		err := r.Boot(ctx)
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Boot() = %v, want context.Canceled", err)
		}
		if elapsed := time.Since(start); elapsed > 2*time.Second {
			t.Errorf("poll did not stop on cancel: took %v", elapsed)
		}
		if logs > 2 {
			t.Errorf("poll spun on cancel: logged %d times", logs)
		}
	})
}

func TestAppleDoubleIgnoredInUntarAndModelDigest(t *testing.T) {
	// AppleDouble sidecar files (._*) packed by macOS tar must be ignored on unpack
	// and excluded from modelDigest so Go matches ane-bench's FileManager walk.
	clean := t.TempDir()
	withSidecar := t.TempDir()
	tgzClean := filepath.Join(t.TempDir(), "clean.tar.gz")
	tgzSidecar := filepath.Join(t.TempDir(), "sidecar.tar.gz")
	if err := os.WriteFile(tgzClean, tarGz(map[string]string{
		"m.mlmodelc/metadata.json": `{"ok":true}`,
	}), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tgzSidecar, tarGz(map[string]string{
		"m.mlmodelc/metadata.json":   `{"ok":true}`,
		"m.mlmodelc/._metadata.json": "appledouble",
	}), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := unpack(context.Background(), tgzClean, clean); err != nil {
		t.Fatal(err)
	}
	if err := unpack(context.Background(), tgzSidecar, withSidecar); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(withSidecar, "m.mlmodelc", "._metadata.json")); !os.IsNotExist(err) {
		t.Errorf("._metadata.json was unpacked: err=%v", err)
	}
	d1, err := modelDigest(filepath.Join(clean, "m.mlmodelc"))
	if err != nil {
		t.Fatal(err)
	}
	// Also write a stray ._ file directly to verify modelDigest skips it too.
	if err := os.WriteFile(filepath.Join(withSidecar, "m.mlmodelc", "._stray"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	d2, err := modelDigest(filepath.Join(withSidecar, "m.mlmodelc"))
	if err != nil {
		t.Fatal(err)
	}
	if d1 != d2 {
		t.Errorf("modelDigest mismatch: clean=%s withSidecar=%s", d1, d2)
	}
}

func TestBrowserFlagsIncludeMockKeychain(t *testing.T) {
	if !slices.Contains(browserFlags, "--use-mock-keychain") {
		t.Errorf("browserFlags missing --use-mock-keychain: %v", browserFlags)
	}
}

// A tool cancelled just as it starts a program of its own does not hold the
// run, however the kill and the start fall: macOS signals the processes of a
// group as they are at that moment, and one being started then would live
// on and hold the tool's output open until it ended.
func TestACancelledToolDoesNotWaitForWhatItWasStarting(t *testing.T) {
	dir := t.TempDir()
	tool, log := filepath.Join(dir, "tool"), filepath.Join(dir, "log")
	if err := os.WriteFile(tool, []byte("#!/bin/sh\necho started >> \"$1\"\n/bin/sleep 30\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	s := &session{log: new(strings.Builder)}
	for i := range 40 {
		os.Remove(log)
		ctx, cancel := context.WithCancel(context.Background())
		seen := make(chan bool)
		go func() {
			for end := time.Now().Add(10 * time.Second); time.Now().Before(end); time.Sleep(time.Millisecond) {
				if b, _ := os.ReadFile(log); len(b) > 0 {
					cancel()
					seen <- true
					return
				}
			}
			seen <- false
		}()
		start := time.Now()
		_, _, err := s.tool(ctx, time.Minute, tool, log)
		d := time.Since(start)
		cancel()
		var exit *exec.ExitError
		killed := errors.As(err, &exit) && exit.Sys().(syscall.WaitStatus).Signal() == syscall.SIGKILL
		if !<-seen || !killed {
			t.Fatalf("cancel %d: the tool was not seen started and stopped by the cancel: %v", i, err)
		}
		if d > 5*time.Second {
			t.Fatalf("cancel %d: the tool held the run %v", i, d.Round(time.Second))
		}
	}
}

func newBenchSet(t *testing.T, name string) *bench {
	t.Helper()
	b := newBench(t)
	set, err := sets.Load(name)
	if err != nil {
		t.Fatal(err)
	}
	for i, f := range set.Files[sets.MacOS] {
		data, ok := b.files[f.ID]
		if !ok {
			f.SHA256, f.Size = sets.Placeholder, 0
		} else {
			f.SHA256, f.Size, f.URL = sum(data), int64(len(data)), "https://example.com/"+f.ID
		}
		set.Files[sets.MacOS][i] = f
	}
	b.set = set
	return b
}

func TestBench3IsUntouchedByBench5PowerGuards(t *testing.T) {
	b := newBenchSet(t, "bench-3")
	h := newFakeHost()
	h.displayAsleep = true
	h.battDischargeW = 7.0
	h.battDischargeOK = true
	run := startedRun(h, "mos-b3", api.TierExtended)
	run.Set = "bench-3"
	run.Metrics = []string{"power-idle", "power-playback-1080p", "power-all-core"}
	lab := newFakeLab(t, run, b.files)
	r, _ := newRunner(t, lab, h, b)
	r.Boot(context.Background())
	m := byMetric(lab.got.Entries)
	for _, id := range run.Metrics {
		if res := m[id]; res.Reason != "" || res.Value == nil {
			t.Errorf("bench-3 %s changed behavior: %+v", id, res)
		}
	}
	if h.keepAwakeCalls != 0 || h.displayStateCalls != 0 || h.battDischargeCalls != 0 {
		t.Errorf("bench-3 ran bench-5 hooks: keepAwake=%d displayState=%d battDischarge=%d",
			h.keepAwakeCalls, h.displayStateCalls, h.battDischargeCalls)
	}
	if lab.got.Conditions.DisplayOn != nil || lab.got.Conditions.PSTRCrossCheckStatus != "" {
		t.Errorf("bench-3 conditions polluted: %+v", lab.got.Conditions)
	}
}

func TestPowerDisplayAwakeGuard(t *testing.T) {
	t.Run("awake display holds caffeinate, settles, and records display_on and readback backlight", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		run := startedRun(h, "mos-1", api.TierDefault)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		res := byMetric(lab.got.Entries)["power-idle"]
		if res.Reason != "" || res.Value == nil || *res.Value != 7.25 {
			t.Fatalf("power-idle: %+v", res)
		}
		if h.keepAwakeCalls != 1 || h.keepAwakeReleased != 1 {
			t.Errorf("KeepDisplayAwake calls=%d released=%d, want 1/1", h.keepAwakeCalls, h.keepAwakeReleased)
		}
		// 30 s cool-down + 3 s display_settle_s.
		if h.slept < 33*time.Second {
			t.Errorf("slept = %v, want >= 33s (30s cool-down + 3s settle)", h.slept)
		}
		if lab.got.Conditions.DisplayOn == nil || !*lab.got.Conditions.DisplayOn {
			t.Errorf("DisplayOn = %v, want true", lab.got.Conditions.DisplayOn)
		}
		if lab.got.Conditions.Backlight == nil || *lab.got.Conditions.Backlight != 50 {
			t.Errorf("Backlight = %v, want 50", lab.got.Conditions.Backlight)
		}
		if lab.got.Conditions.PSTRCrossCheckStatus != "on_ac_full" {
			t.Errorf("PSTRCrossCheckStatus = %q, want on_ac_full", lab.got.Conditions.PSTRCrossCheckStatus)
		}
	})

	t.Run("display waking during poll succeeds after settle", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		h.displayStates = []DisplayInfo{
			{HasBuiltin: true, Awake: false, HasBrightness: true, Brightness: 0.5},
			{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.5},
			{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.5},
		}
		run := startedRun(h, "mos-wake", api.TierDefault)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		res := byMetric(lab.got.Entries)["power-idle"]
		if res.Reason != "" || val(res) != 7.25 {
			t.Fatalf("power-idle after wake poll: %+v", res)
		}
		if lab.got.Conditions.DisplayOn == nil || !*lab.got.Conditions.DisplayOn {
			t.Errorf("DisplayOn = %v, want true after transient wake poll", lab.got.Conditions.DisplayOn)
		}
		if h.slept < 33*time.Second+500*time.Millisecond {
			t.Errorf("slept = %v, want >= 33.5s", h.slept)
		}
	})

	t.Run("asleep built-in display marks power rows display_off", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		h.displayAsleep = true
		run := startedRun(h, "mos-2", api.TierExtended)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle", "power-playback-1080p", "power-all-core"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		for _, id := range run.Metrics {
			if res := m[id]; res.Value != nil || res.Reason != DisplayOff {
				t.Errorf("%s with asleep display: %+v", id, res)
			}
		}
		if lab.got.Conditions.DisplayOn == nil || *lab.got.Conditions.DisplayOn {
			t.Errorf("DisplayOn = %v, want false", lab.got.Conditions.DisplayOn)
		}
		if lab.got.State != Succeeded {
			t.Errorf("display_off failed the run: %s", lab.got.State)
		}
		if strings.Contains(b.ran(), "smc-power") {
			t.Errorf("smc-power ran while display was asleep:\n%s", b.ran())
		}
		if h.keepAwakeCalls != h.keepAwakeReleased || h.keepAwakeCalls == 0 {
			t.Errorf("KeepDisplayAwake leak: calls=%d released=%d", h.keepAwakeCalls, h.keepAwakeReleased)
		}
	})

	t.Run("battery Mac with no online built-in display (closed lid) marks power-idle display_off", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		h.hasBright = false // DisplayState returns HasBuiltin: false
		h.power = Power{OnAC: true, Battery: true}
		run := startedRun(h, "mos-lid", api.TierDefault)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		res := byMetric(lab.got.Entries)["power-idle"]
		if res.Value != nil || res.Reason != DisplayOff {
			t.Errorf("battery Mac with no built-in display: %+v, want display_off", res)
		}
		if lab.got.Conditions.DisplayOn == nil || *lab.got.Conditions.DisplayOn {
			t.Errorf("DisplayOn = %v, want false", lab.got.Conditions.DisplayOn)
		}
	})

	t.Run("display sleeping mid-measurement marks power-idle display_off and sticks false", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		h.displayStates = []DisplayInfo{
			{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.5},  // power-idle before
			{HasBuiltin: true, Awake: false, HasBrightness: true, Brightness: 0.5}, // power-idle after -> display_off
			{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.5},  // power-all-core before
			{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.5},  // power-all-core after
		}
		run := startedRun(h, "mos-sticky", api.TierExtended)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle", "power-all-core"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		if res := m["power-idle"]; res.Value != nil || res.Reason != DisplayOff {
			t.Errorf("power-idle when display slept mid-sample: %+v", res)
		}
		if res := m["power-all-core"]; res.Reason != "" || res.Value == nil {
			t.Errorf("power-all-core with awake display: %+v", res)
		}
		if lab.got.Conditions.DisplayOn == nil || *lab.got.Conditions.DisplayOn {
			t.Errorf("DisplayOn = %v, want sticky false after earlier display_off", lab.got.Conditions.DisplayOn)
		}
	})

	t.Run("headless desktop without built-in display runs power-idle and records no_battery", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		h.hasBright = false
		h.power = Power{OnAC: true, Battery: false}
		run := startedRun(h, "mos-1", api.TierDefault)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		res := byMetric(lab.got.Entries)["power-idle"]
		if res.Reason != "" || res.Value == nil || *res.Value != 7.25 {
			t.Fatalf("headless power-idle: %+v", res)
		}
		if lab.got.Conditions.PSTRCrossCheckStatus != "no_battery" {
			t.Errorf("PSTRCrossCheckStatus = %q, want no_battery", lab.got.Conditions.PSTRCrossCheckStatus)
		}
	})
}

func TestPowerIdlePSTRCrossCheckOnBattery(t *testing.T) {
	t.Run("allow-battery records discharge watts and PSTR ratio", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		h.power = Power{OnAC: false, Battery: true, Charging: false}
		h.battDischargeW = 7.0
		h.battDischargeOK = true
		run := startedRun(h, "mos-1", api.TierDefault)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.AllowBattery = true
		r.Boot(context.Background())
		res := byMetric(lab.got.Entries)["power-idle"]
		if res.Reason != "" || res.Value == nil || *res.Value != 7.25 {
			t.Fatalf("power-idle on battery: %+v", res)
		}
		c := lab.got.Conditions
		if c.OnAC || c.PSTRCrossCheckStatus != "ok" {
			t.Fatalf("conditions: %+v", c)
		}
		if c.PSTRCrossCheckWatts == nil || *c.PSTRCrossCheckWatts != 7.0 {
			t.Errorf("PSTRCrossCheckWatts = %v, want 7.0", c.PSTRCrossCheckWatts)
		}
		wantRatio := round(7.25/7.0, 3)
		if c.PSTRCrossCheckRatio == nil || *c.PSTRCrossCheckRatio != wantRatio {
			t.Errorf("PSTRCrossCheckRatio = %v, want %v", c.PSTRCrossCheckRatio, wantRatio)
		}
	})

	t.Run("allow-battery with unreadable battery sensor records sensor_unavailable", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		h.power = Power{OnAC: false, Battery: true, Charging: false}
		h.battDischargeOK = false
		run := startedRun(h, "mos-1", api.TierDefault)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.AllowBattery = true
		r.Boot(context.Background())
		if got := lab.got.Conditions.PSTRCrossCheckStatus; got != "sensor_unavailable" {
			t.Errorf("PSTRCrossCheckStatus = %q, want sensor_unavailable", got)
		}
	})

	t.Run("allow-battery still refuses a charging battery", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		h.power = Power{OnAC: false, Battery: true, Charging: true}
		run := startedRun(h, "mos-1", api.TierDefault)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.AllowBattery = true
		r.Boot(context.Background())
		if res := byMetric(lab.got.Entries)["power-idle"]; res.Reason != BatteryCharging {
			t.Errorf("charging battery with AllowBattery: %+v", res)
		}
	})
}

func TestPowerPlaybackAboveIdleDelta(t *testing.T) {
	t.Run("bench-5 full power run computes playback energy and watts above idle", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		run := startedRun(h, "mos-5", api.TierExtended)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle", "power-playback-1080p", "power-playback-1080p-delta"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		m := byMetric(lab.got.Entries)
		if res := m["power-idle"]; res.Reason != "" || val(res) != 7.25 {
			t.Fatalf("power-idle: %+v", res)
		}
		if res := m["power-playback-1080p"]; res.Reason != "" || res.Unit != "J" || val(res) <= 0 {
			t.Fatalf("power-playback-1080p: %+v", res)
		}
		// fakeSMC reports 7.25 W for idle (--seconds 60) and 20.5 W for 1s playback samples -> delta = 13.25 W.
		if res := m["power-playback-1080p-delta"]; res.Reason != "" || res.Unit != "W" || val(res) != 13.25 {
			t.Fatalf("power-playback-1080p-delta: %+v, want 13.25 W", res)
		}
		// power-idle ran only once (cached for delta).
		if n := strings.Count(b.ran(), "smc-power --seconds 60"); n != 1 {
			t.Errorf("smc-power --seconds 60 ran %d times, want 1", n)
		}
	})

	t.Run("standalone power-playback-1080p-delta measures idle automatically", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		h := newFakeHost()
		run := startedRun(h, "mos-5b", api.TierExtended)
		run.Set = "bench-5"
		run.Metrics = []string{"power-playback-1080p-delta"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.Boot(context.Background())
		res := byMetric(lab.got.Entries)["power-playback-1080p-delta"]
		if res.Reason != "" || val(res) != 13.25 {
			t.Fatalf("standalone delta: %+v, want 13.25 W", res)
		}
	})

	t.Run("zero or negative delta returns not_above_idle instead of 0", func(t *testing.T) {
		for _, tc := range []struct {
			name   string
			pbW    string
			idleW  string
		}{
			{"negative", "8.0", "10.0"},
			{"zero", "10.0", "10.0"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				b := newBenchSet(t, "bench-5")
				b.files["smc-power"] = tarGz(map[string]string{
					"bench-smc-power/bin/smc-power": fmt.Sprintf("#!/bin/sh\nw=%s; [ \"$2\" = 1 ] && { w=%s; sleep 0.2; }\necho \"{\\\"key\\\":\\\"PSTR\\\",\\\"seconds\\\":$2,\\\"samples\\\":$2,\\\"valid\\\":$2,\\\"mean_watts\\\":$w}\"\n", tc.idleW, tc.pbW),
				})
				for i, f := range b.set.Files[sets.MacOS] {
					if f.ID == "smc-power" {
						b.set.Files[sets.MacOS][i].SHA256 = sum(b.files["smc-power"])
					}
				}
				h := newFakeHost()
				run := startedRun(h, "mos-5c", api.TierExtended)
				run.Set = "bench-5"
				run.Metrics = []string{"power-idle", "power-playback-1080p-delta"}
				lab := newFakeLab(t, run, b.files)
				r, _ := newRunner(t, lab, h, b)
				r.Boot(context.Background())
				res := byMetric(lab.got.Entries)["power-playback-1080p-delta"]
				if res.Value != nil || res.Reason != NotAboveIdle {
					t.Fatalf("non-positive delta (%s): %+v, want nil value + not_above_idle", tc.name, res)
				}
				if lab.got.State != Succeeded {
					t.Errorf("non-positive delta failed run: %s", lab.got.State)
				}
			})
		}
	})

	t.Run("battery crosscheck samples concurrently throughout smc-power window", func(t *testing.T) {
		b := newBenchSet(t, "bench-5")
		b.files["smc-power"] = tarGz(map[string]string{
			"bench-smc-power/bin/smc-power": "#!/bin/sh\nsleep 0.15\necho '{\"key\":\"PSTR\",\"seconds\":60,\"samples\":60,\"valid\":60,\"mean_watts\":7.0}'\n",
		})
		for i, f := range b.set.Files[sets.MacOS] {
			if f.ID == "smc-power" {
				b.set.Files[sets.MacOS][i].SHA256 = sum(b.files["smc-power"])
			}
		}
		h := newFakeHost()
		h.power = Power{OnAC: false, Battery: true, Charging: false}
		h.battDischargeSeq = []float64{4.0, 6.0, 8.0, 10.0}
		run := startedRun(h, "mos-5d", api.TierDefault)
		run.Set = "bench-5"
		run.Metrics = []string{"power-idle"}
		lab := newFakeLab(t, run, b.files)
		r, _ := newRunner(t, lab, h, b)
		r.AllowBattery = true
		r.BatterySampleInterval = 20 * time.Millisecond
		r.Boot(context.Background())
		if h.battDischargeCalls < 4 {
			t.Fatalf("battDischargeCalls = %d, want >= 4 concurrent samples during smc-power", h.battDischargeCalls)
		}
		if got := lab.got.Conditions.PSTRCrossCheckStatus; got != "ok" {
			t.Fatalf("PSTRCrossCheckStatus = %q, want ok", got)
		}
		// Sequence [4, 6, 8, 10, 10, ...] has mean strictly > 7.0 (unlike before/after [4, 6] = 5.0).
		if lab.got.Conditions.PSTRCrossCheckWatts == nil || *lab.got.Conditions.PSTRCrossCheckWatts <= 6.5 {
			t.Errorf("PSTRCrossCheckWatts = %v, expected mid-window samples to pull mean above 6.5 W", lab.got.Conditions.PSTRCrossCheckWatts)
		}
	})
}

func TestMacHostDisplayAndBatterySeams(t *testing.T) {
	dir := t.TempDir()
	argsFile := filepath.Join(dir, "caffeinate.args")
	fakeCaff := filepath.Join(dir, "caffeinate")
	if err := os.WriteFile(fakeCaff, []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > \""+argsFile+"\"\nsleep 30\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	mh := MacHost{caffeinatePath: fakeCaff}
	rel, err := mh.KeepDisplayAwake(context.Background())
	if err != nil {
		t.Fatalf("KeepDisplayAwake: %v", err)
	}
	// Give the script a moment to write its args before releasing.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if b, _ := os.ReadFile(argsFile); len(b) > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := rel(); err != nil {
		t.Fatalf("release live caffeinate: %v", err)
	}
	gotArgs := strings.Fields(func() string { b, _ := os.ReadFile(argsFile); return string(b) }())
	wantArgs := []string{"-u", "-d", "-i", "-w", itoa(os.Getpid())}
	if !slices.Equal(gotArgs, wantArgs) {
		t.Errorf("caffeinate args = %v, want %v", gotArgs, wantArgs)
	}

	// Replacing caffeinate with /usr/bin/true must be caught even when the
	// display script always prints "awake 0.500".
	trueBin, err := exec.LookPath("true")
	if err != nil {
		t.Skip("no true binary")
	}
	alwaysAwake := filepath.Join(dir, "osascript-awake")
	if err := os.WriteFile(alwaysAwake, []byte("#!/bin/sh\necho 'awake 0.500'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	zeroBright := filepath.Join(dir, "osascript-zero")
	if err := os.WriteFile(zeroBright, []byte("#!/bin/sh\necho 'awake 0.000'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	fakeIOReg := filepath.Join(dir, "ioreg")
	if err := os.WriteFile(fakeIOReg, []byte("#!/bin/sh\ncat <<'EOF'\n+-o AppleSmartBattery  <class AppleSmartBattery>\n  {\n    \"ExternalConnected\" = No\n    \"IsCharging\" = No\n    \"Voltage\" = 12000\n    \"InstantAmperage\" = 18446744073709551116\n  }\nEOF\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	// Verify pmset seam reads and writes the active power source (-c vs -b).
	pmsetLog := filepath.Join(dir, "pmset.log")
	fakePMSet := filepath.Join(dir, "pmset")
	if err := os.WriteFile(fakePMSet, []byte("#!/bin/sh\necho \"$*\" >> \""+pmsetLog+"\"\nif [ \"$1\" = -g ]; then\n  printf 'Battery Power:\\n lowpowermode 1\\nAC Power:\\n lowpowermode 0\\n'\nfi\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	pmHost := MacHost{pmsetPath: fakePMSet}
	if on, err := pmHost.LowPowerMode(context.Background(), true); err != nil || on {
		t.Fatalf("LowPowerMode(onAC=true) = (%v, %v), want (false, nil)", on, err)
	}
	if on, err := pmHost.LowPowerMode(context.Background(), false); err != nil || !on {
		t.Fatalf("LowPowerMode(onAC=false) = (%v, %v), want (true, nil)", on, err)
	}
	if err := pmHost.SetLowPowerMode(context.Background(), false, false); err != nil {
		t.Fatalf("SetLowPowerMode(onAC=false, false): %v", err)
	}
	if err := pmHost.SetLowPowerMode(context.Background(), true, true); err != nil {
		t.Fatalf("SetLowPowerMode(onAC=true, true): %v", err)
	}
	pmGot, _ := os.ReadFile(pmsetLog)
	if !strings.Contains(string(pmGot), "-b lowpowermode 0") || !strings.Contains(string(pmGot), "-c lowpowermode 1") {
		t.Errorf("pmset calls:\n%s", pmGot)
	}

	// Verify ioreg seam parses uint64 two's-complement discharge.
	if w, ok, err := (MacHost{ioregPath: fakeIOReg}).BatteryDischargeWatts(context.Background()); err != nil || !ok || w != 6.0 {
		t.Fatalf("MacHost.BatteryDischargeWatts = (%v, %v, %v), want (6, true, nil)", w, ok, err)
	}

	// Directly test withDisplayAwake using a host that delegates KeepDisplayAwake
	// and DisplayState to MacHost seams.
	b := newBenchSet(t, "bench-5")
	fh := newFakeHost()
	s := &session{
		r:             &Runner{Host: &seamHost{fakeHost: fh, mh: MacHost{caffeinatePath: trueBin, osascriptPath: alwaysAwake}}},
		set:           b.set,
		log:           new(strings.Builder),
		conditionsOut: &Conditions{},
	}
	why := s.withDisplayAwake(context.Background(), "power-idle", Power{OnAC: true, Battery: true}, func() Reason {
		time.Sleep(25 * time.Millisecond) // let /usr/bin/true exit
		return ""
	})
	if why != DisplayOff {
		t.Errorf("withDisplayAwake with caffeinate=/usr/bin/true = %q, want display_off", why)
	}
	if s.conditionsOut.DisplayOn == nil || *s.conditionsOut.DisplayOn {
		t.Errorf("DisplayOn = %v, want false when caffeinate exited early", s.conditionsOut.DisplayOn)
	}

	// Display script returning "awake 0.000" must also be rejected as display_off.
	fh2 := newFakeHost()
	s2 := &session{
		r:             &Runner{Host: &seamHost{fakeHost: fh2, mh: MacHost{caffeinatePath: fakeCaff, osascriptPath: zeroBright}}},
		set:           b.set,
		log:           new(strings.Builder),
		conditionsOut: &Conditions{},
	}
	if why := s2.withDisplayAwake(context.Background(), "power-idle", Power{OnAC: true, Battery: true}, func() Reason { return "" }); why != DisplayOff {
		t.Errorf("withDisplayAwake with brightness 0 = %q, want display_off", why)
	}
}

type seamHost struct {
	*fakeHost
	mh MacHost
}

func (s *seamHost) KeepDisplayAwake(ctx context.Context) (func() error, error) {
	return s.mh.KeepDisplayAwake(ctx)
}

func (s *seamHost) DisplayState(ctx context.Context) (DisplayInfo, error) {
	return s.mh.DisplayState(ctx)
}

func TestDisplayStateJXALogic(t *testing.T) {
	qjsBin, err := exec.LookPath("qjs")
	if err != nil {
		t.Skip("qjs is not installed to execute displayStateJXA")
	}

	// Simulated macOS JXA environment executing the exact displayStateJXA source
	// under QuickJS (qjs --std -e <harness> <json-scenario>).
	harness := `
const scenario = JSON.parse(scriptArgs[0]);
function encodeB64(bytes) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63];
    out += i + 1 < bytes.length ? abc[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? abc[n & 63] : '=';
  }
  return out;
}
function Ref() { return [0]; }
const ObjC = {
  import() {},
  bindFunction() {},
  unwrap(s) { return s; },
};
const $ = {
  NSBundle: { bundleWithPath() { return { load: true }; } },
  NSMutableData: {
    dataWithLength(len) {
      const bytes = new Uint8Array(len);
      return {
        mutableBytes: bytes,
        base64EncodedStringWithOptions() { return encodeB64(bytes); },
      };
    },
  },
  CGMainDisplayID() { return scenario.main; },
  CGGetOnlineDisplayList(max, buf, cnt) {
    const ids = scenario.online || [];
    const n = Math.min(ids.length, max);
    cnt[0] = n;
    for (let i = 0; i < n; i++) {
      const id = ids[i] >>> 0;
      buf[i*4] = id & 0xff;
      buf[i*4+1] = (id >>> 8) & 0xff;
      buf[i*4+2] = (id >>> 16) & 0xff;
      buf[i*4+3] = (id >>> 24) & 0xff;
    }
    return 0;
  },
  CGDisplayIsBuiltin(id) {
    const d = (scenario.displays || {})[String(id)];
    return !!(d && d.builtin);
  },
  CGDisplayIsAsleep(id) {
    const d = (scenario.displays || {})[String(id)];
    return !!(d && d.asleep);
  },
  DisplayServicesGetBrightness(id, ref) {
    const d = (scenario.displays || {})[String(id)];
    if (!d || d.brightness === null || d.brightness === undefined) return -1;
    ref[0] = d.brightness;
    return 0;
  },
};
` + displayStateJXA + "\nconsole.log(run());\n"

	// Display IDs above 24 bits (including bit 31 set) ensure decodeU32LE
	// preserves the top byte and unsigned 32-bit value.
	const highBuiltinID = uint32(0x81234567) // 2166572391

	cases := []struct {
		name     string
		scenario map[string]any
		want     DisplayInfo
	}{
		{
			name: "built-in awake at half brightness",
			scenario: map[string]any{
				"main": 100, "online": []uint32{100},
				"displays": map[string]any{"100": map[string]any{"builtin": true, "asleep": false, "brightness": 0.5}},
			},
			want: DisplayInfo{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.5},
		},
		{
			name: "built-in asleep",
			scenario: map[string]any{
				"main": 100, "online": []uint32{100},
				"displays": map[string]any{"100": map[string]any{"builtin": true, "asleep": true, "brightness": 0.5}},
			},
			want: DisplayInfo{HasBuiltin: true, Awake: false, HasBrightness: true, Brightness: 0.5},
		},
		{
			name: "external main display with sleeping built-in panel (high 32-bit id)",
			scenario: map[string]any{
				"main": 200, "online": []uint32{200, highBuiltinID},
				"displays": map[string]any{
					"200":                                 map[string]any{"builtin": false, "asleep": false, "brightness": 1.0},
					fmt.Sprintf("%d", highBuiltinID):      map[string]any{"builtin": true, "asleep": true, "brightness": 0.5},
				},
			},
			want: DisplayInfo{HasBuiltin: true, Awake: false, HasBrightness: true, Brightness: 0.5},
		},
		{
			name: "external main display with awake built-in panel (high 32-bit id)",
			scenario: map[string]any{
				"main": 200, "online": []uint32{200, highBuiltinID},
				"displays": map[string]any{
					"200":                                 map[string]any{"builtin": false, "asleep": false, "brightness": 1.0},
					fmt.Sprintf("%d", highBuiltinID):      map[string]any{"builtin": true, "asleep": false, "brightness": 0.45},
				},
			},
			want: DisplayInfo{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.45},
		},
		{
			name: "clamshell closed lid (external display only)",
			scenario: map[string]any{
				"main": 200, "online": []uint32{200},
				"displays": map[string]any{"200": map[string]any{"builtin": false, "asleep": false, "brightness": 1.0}},
			},
			want: DisplayInfo{HasBuiltin: false},
		},
		{
			name: "awake built-in with unreadable brightness",
			scenario: map[string]any{
				"main": 100, "online": []uint32{100},
				"displays": map[string]any{"100": map[string]any{"builtin": true, "asleep": false, "brightness": nil}},
			},
			want: DisplayInfo{HasBuiltin: true, Awake: true, HasBrightness: false},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw, _ := json.Marshal(tc.scenario)
			cmd := exec.Command(qjsBin, "--std", "-e", harness, string(raw))
			out, err := cmd.CombinedOutput()
			if err != nil {
				t.Fatalf("qjs failed: %v\n%s", err, out)
			}
			got, err := parseDisplayState(string(out))
			if err != nil {
				t.Fatalf("parseDisplayState(%q): %v", string(out), err)
			}
			if got != tc.want {
				t.Errorf("got %+v (raw %q), want %+v", got, strings.TrimSpace(string(out)), tc.want)
			}
		})
	}

	// Also exercise builtinBrightnessJXA under QuickJS: with an external main
	// display (200) and a high-32-bit built-in panel (highBuiltinID), reading and
	// setting brightness targets the built-in display, not main.
	brightHarness := strings.Replace(harness,
		"  DisplayServicesGetBrightness(id, ref) {",
		"  lastSet: null,\n  DisplayServicesSetBrightness(id, v) {\n    const d = (scenario.displays || {})[String(id)];\n    if (!d) return -1;\n    $.lastSet = { id, v };\n    d.brightness = v;\n    return 0;\n  },\n  DisplayServicesGetBrightness(id, ref) {",
		1,
	)
	brightHarness = strings.Replace(
		brightHarness,
		displayStateJXA+"\nconsole.log(run());\n",
		builtinBrightnessJXA+"\nconst res = run(scriptArgs.slice(1));\nconsole.log(JSON.stringify({ res, lastSet: $.lastSet }));\n",
		1,
	)
	extMainScenario, _ := json.Marshal(map[string]any{
		"main": 200, "online": []uint32{200, highBuiltinID},
		"displays": map[string]any{
			"200":                            map[string]any{"builtin": false, "asleep": false, "brightness": 1.0},
			fmt.Sprintf("%d", highBuiltinID): map[string]any{"builtin": true, "asleep": false, "brightness": 0.75},
		},
	})
	outGet, err := exec.Command(qjsBin, "--std", "-e", brightHarness, string(extMainScenario)).CombinedOutput()
	if err != nil {
		t.Fatalf("qjs builtinBrightnessJXA get failed: %v\n%s", err, outGet)
	}
	var gotGet struct {
		Res string `json:"res"`
	}
	if err := json.Unmarshal(outGet, &gotGet); err != nil || gotGet.Res != "0.75" {
		t.Fatalf("builtinBrightnessJXA get = %q (%v), want 0.75", string(outGet), err)
	}
	outSet, err := exec.Command(qjsBin, "--std", "-e", brightHarness, string(extMainScenario), "0.500").CombinedOutput()
	if err != nil {
		t.Fatalf("qjs builtinBrightnessJXA set failed: %v\n%s", err, outSet)
	}
	var gotSet struct {
		Res     string `json:"res"`
		LastSet struct {
			ID uint32  `json:"id"`
			V  float64 `json:"v"`
		} `json:"lastSet"`
	}
	if err := json.Unmarshal(outSet, &gotSet); err != nil || gotSet.Res != "set" || gotSet.LastSet.ID != highBuiltinID || gotSet.LastSet.V != 0.5 {
		t.Fatalf("builtinBrightnessJXA set = %q (%v), want set on id=%d v=0.5", string(outSet), err, highBuiltinID)
	}
}

func TestLocalRunOnBatteryDoesNotUploadOrReboot(t *testing.T) {
	b := newBenchSet(t, "bench-5")
	h := newFakeHost()
	h.power = Power{OnAC: false, Battery: true, Charging: false}
	h.battDischargeW = 7.0
	h.battDischargeOK = true
	lab := newFakeLab(t, nil, nil)
	r, rebooted := newRunner(t, lab, h, b)
	// Point ArtifactDir at a populated cache while Dir is a fresh output folder,
	// with no labd server configured (labd only serves artifacts during a macOS run).
	cacheDir := t.TempDir()
	smcBytes := b.files["smc-power"]
	smcSHA := sum(smcBytes)
	if err := os.WriteFile(filepath.Join(cacheDir, smcSHA), smcBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	r.Config.Server = ""
	r.ArtifactDir = cacheDir
	r.AllowBattery = true

	up, err := r.LocalRun(context.Background(), "bench-5", api.TierDefault, []string{"power-idle"})
	if err != nil {
		t.Fatalf("LocalRun: %v", err)
	}
	if *rebooted != 0 || lab.got != nil {
		t.Errorf("LocalRun rebooted=%d uploaded=%v, want 0/false", *rebooted, lab.got != nil)
	}
	if res := byMetric(up.Entries)["power-idle"]; res.Reason != "" || val(res) != 7.25 {
		t.Fatalf("LocalRun power-idle: %+v", res)
	}
	if up.Conditions.PSTRCrossCheckStatus != "ok" || up.Conditions.PSTRCrossCheckWatts == nil || *up.Conditions.PSTRCrossCheckWatts != 7.0 {
		t.Errorf("LocalRun conditions: %+v", up.Conditions)
	}

	t.Run("tampered cache file is refused", func(t *testing.T) {
		tamperedCache := t.TempDir()
		if err := os.WriteFile(filepath.Join(tamperedCache, smcSHA), []byte("tampered smc-power"), 0o600); err != nil {
			t.Fatal(err)
		}
		r2, _ := newRunner(t, lab, newFakeHost(), b)
		r2.Config.Server = ""
		r2.ArtifactDir = tamperedCache
		up2, err := r2.LocalRun(context.Background(), "bench-5", api.TierDefault, []string{"power-idle"})
		if err == nil {
			t.Fatalf("LocalRun succeeded with tampered cache file: %+v", up2)
		}
		if up2.State != Failed {
			t.Errorf("state = %q, want %q", up2.State, Failed)
		}
		if res := byMetric(up2.Entries)["power-idle"]; res.Value != nil || res.Reason != Error {
			t.Errorf("tampered power-idle entry = %+v, want error", res)
		}
	})

	t.Run("local run with separate dir cannot overlap a lab run sharing LockPath", func(t *testing.T) {
		sharedLock := filepath.Join(t.TempDir(), "work", "bench.lock")
		unlock, err := lock(sharedLock)
		if err != nil {
			t.Fatalf("acquire shared lock: %v", err)
		}
		defer unlock()

		r2, _ := newRunner(t, lab, newFakeHost(), b)
		r2.Config.Server = ""
		// Even with an empty/missing cache dir, lock refusal must happen before
		// bench.log truncation, artifact reads, or keep().
		r2.ArtifactDir = filepath.Join(t.TempDir(), "nonexistent-cache")
		r2.LockPath = sharedLock
		// Pre-seed active run files in r2.Dir (default --dir case) and confirm
		// a refused local run leaves every single one untouched.
		origLog := "active lab run log\n"
		origBench := "[{\"metric\":\"active\"}]\n"
		origCond := "{\"on_ac\":true}\n"
		os.WriteFile(filepath.Join(r2.Dir, "bench.log"), []byte(origLog), 0o600)
		os.WriteFile(filepath.Join(r2.Dir, "bench.json"), []byte(origBench), 0o600)
		os.WriteFile(filepath.Join(r2.Dir, "bench-conditions.json"), []byte(origCond), 0o600)

		up2, err := r2.LocalRun(context.Background(), "bench-5", api.TierDefault, []string{"power-idle"})
		if err != nil {
			t.Fatalf("LocalRun under held lock returned err=%v, want NotIdle refusal", err)
		}
		if up2.State != Failed {
			t.Errorf("state = %q, want %q", up2.State, Failed)
		}
		if res := byMetric(up2.Entries)["power-idle"]; res.Value != nil || res.Reason != NotIdle {
			t.Errorf("power-idle under held lock = %+v, want not_idle", res)
		}
		for name, want := range map[string]string{
			"bench.log":             origLog,
			"bench.json":            origBench,
			"bench-conditions.json": origCond,
		} {
			got, _ := os.ReadFile(filepath.Join(r2.Dir, name))
			if string(got) != want {
				t.Errorf("locked-out LocalRun modified %s: got %q, want %q", name, string(got), want)
			}
		}
	})

	t.Run("unopenable lock file logs error instead of reporting not_idle", func(t *testing.T) {
		blocker := filepath.Join(t.TempDir(), "not-a-dir")
		if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		var logged []string
		r2, _ := newRunner(t, lab, newFakeHost(), b)
		r2.Config.Server = ""
		r2.ArtifactDir = cacheDir
		r2.LockPath = filepath.Join(blocker, "bench.lock")
		r2.Log = func(f string, a ...any) { logged = append(logged, fmt.Sprintf(f, a...)) }

		up2, err := r2.LocalRun(context.Background(), "bench-5", api.TierDefault, []string{"power-idle"})
		if err == nil {
			t.Fatalf("LocalRun with unopenable lock returned err=nil, want error")
		}
		if up2.State != Failed {
			t.Errorf("state = %q, want %q", up2.State, Failed)
		}
		if res := byMetric(up2.Entries)["power-idle"]; res.Reason != Error {
			t.Errorf("power-idle reason = %q, want %q (not not_idle)", res.Reason, Error)
		}
		if !strings.Contains(strings.Join(logged, "\n"), "lock ") {
			t.Errorf("expected lock error logged, got %v", logged)
		}
	})

	t.Run("refused run after lock updates kept bench files to match new log", func(t *testing.T) {
		hBusy := newFakeHost()
		hBusy.power = Power{OnAC: false, Battery: true}
		r2, _ := newRunner(t, lab, hBusy, b)
		r2.Config.Server = ""
		r2.ArtifactDir = cacheDir
		origBench := "[{\"metric\":\"prior\"}]\n"
		origCond := "{\"on_ac\":true}\n"
		os.WriteFile(filepath.Join(r2.Dir, "bench.json"), []byte(origBench), 0o600)
		os.WriteFile(filepath.Join(r2.Dir, "bench-conditions.json"), []byte(origCond), 0o600)

		up2, err := r2.LocalRun(context.Background(), "bench-5", api.TierDefault, []string{"power-idle"})
		if err != nil {
			t.Fatalf("LocalRun refused: %v", err)
		}
		if up2.State != Failed || byMetric(up2.Entries)["power-idle"].Reason != NotOnAC {
			t.Fatalf("want Failed/not_on_ac, got %+v", up2)
		}
		var kept []Result
		benchBytes, err := os.ReadFile(filepath.Join(r2.Dir, "bench.json"))
		if err != nil {
			t.Fatalf("read bench.json: %v", err)
		}
		if err := json.Unmarshal(benchBytes, &kept); err != nil {
			t.Fatalf("unmarshal bench.json: %v", err)
		}
		if len(kept) != 1 || kept[0].Metric != "power-idle" || kept[0].Reason != NotOnAC {
			t.Errorf("kept bench.json = %+v, want single power-idle with reason %q", kept, NotOnAC)
		}
		var keptCond Conditions
		condBytes, err := os.ReadFile(filepath.Join(r2.Dir, "bench-conditions.json"))
		if err != nil {
			t.Fatalf("read bench-conditions.json: %v", err)
		}
		if err := json.Unmarshal(condBytes, &keptCond); err != nil {
			t.Fatalf("unmarshal bench-conditions.json: %v", err)
		}
		if keptCond.OnAC {
			t.Errorf("kept bench-conditions.json has OnAC=true, want false")
		}
	})

	t.Run("allow-battery disables and restores Battery Low Power Mode, not AC", func(t *testing.T) {
		hBatt := newFakeHost()
		hBatt.power = Power{OnAC: false, Battery: true, Charging: false}
		hBatt.lpm = false
		hBatt.lpmBatt = true
		hBatt.battDischargeW = 7.0
		hBatt.battDischargeOK = true
		r2, _ := newRunner(t, lab, hBatt, b)
		r2.Config.Server = ""
		r2.ArtifactDir = cacheDir
		r2.AllowBattery = true

		up2, err := r2.LocalRun(context.Background(), "bench-5", api.TierDefault, []string{"power-idle"})
		if err != nil {
			t.Fatalf("LocalRun on battery with LPM: %v", err)
		}
		if up2.Conditions.LowPowerMode {
			t.Errorf("LowPowerMode reported true after disabling battery LPM")
		}
		if !slices.Equal(hBatt.lpmSets, []bool{false, true}) || !slices.Equal(hBatt.lpmSources, []bool{false, false}) {
			t.Errorf("lpmSets=%v lpmSources=%v, want [false true] on battery [false false]", hBatt.lpmSets, hBatt.lpmSources)
		}
		if !hBatt.lpmBatt || hBatt.lpm {
			t.Errorf("final LPM state: lpmBatt=%v lpmAC=%v, want true/false", hBatt.lpmBatt, hBatt.lpm)
		}
	})

	t.Run("bench-5 sets built-in panel brightness via online-display lookup while bench-3 uses main display only", func(t *testing.T) {
		// External main display (hasBright=false) + built-in panel present (hasBuiltinBright=true).
		hasBuiltin := true
		h5 := newFakeHost()
		h5.hasBright = false
		h5.hasBuiltinBright = &hasBuiltin
		h5.builtinBright = 0.8
		h5.displayStates = []DisplayInfo{
			{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.5},
			{HasBuiltin: true, Awake: true, HasBrightness: true, Brightness: 0.5},
		}
		r5, _ := newRunner(t, lab, h5, b)
		r5.Config.Server = ""
		r5.ArtifactDir = cacheDir
		if _, err := r5.LocalRun(context.Background(), "bench-5", api.TierDefault, []string{"power-idle"}); err != nil {
			t.Fatalf("bench-5 LocalRun: %v", err)
		}
		if !slices.Equal(h5.builtinBrightSets, []float64{0.5, 0.8}) || len(h5.brightSets) != 0 {
			t.Errorf("bench-5 brightness calls: builtin=%v main=%v, want [0.5 0.8] / []", h5.builtinBrightSets, h5.brightSets)
		}

		// bench-3 stays on Brightness (main display only) and never calls BuiltinBrightness.
		b3 := newBenchSet(t, "bench-3")
		cache3 := t.TempDir()
		smc3 := b3.files["smc-power"]
		os.WriteFile(filepath.Join(cache3, sum(smc3)), smc3, 0o600)
		h3 := newFakeHost()
		h3.hasBright = true
		h3.bright = 0.8
		h3.hasBuiltinBright = &hasBuiltin
		h3.builtinBright = 0.8
		r3, _ := newRunner(t, lab, h3, b3)
		r3.Config.Server = ""
		r3.ArtifactDir = cache3
		if _, err := r3.LocalRun(context.Background(), "bench-3", api.TierDefault, []string{"power-idle"}); err != nil {
			t.Fatalf("bench-3 LocalRun: %v", err)
		}
		if !slices.Equal(h3.brightSets, []float64{0.5, 0.8}) || len(h3.builtinBrightSets) != 0 {
			t.Errorf("bench-3 brightness calls: main=%v builtin=%v, want [0.5 0.8] / []", h3.brightSets, h3.builtinBrightSets)
		}
	})

	// Reject metrics outside the chosen tier, Omarchy-only, unknown, duplicates, or unknown tier.
	for _, tc := range []struct {
		name    string
		tier    string
		metrics []string
	}{
		{"full-only metric under default tier", api.TierDefault, []string{"power-playback-1080p"}},
		{"omarchy-only metric", api.TierDefault, []string{"boot-time"}},
		{"unknown metric", api.TierDefault, []string{"nope"}},
		{"duplicate metric", api.TierDefault, []string{"power-idle", "power-idle"}},
		{"unknown tier", "bogus", []string{"power-idle"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := r.LocalRun(context.Background(), "bench-5", tc.tier, tc.metrics); err == nil {
				t.Errorf("LocalRun(%q, %v) succeeded, want error", tc.tier, tc.metrics)
			}
		})
	}
}
