package server

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/agent"
	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestCoverageReconciliation(t *testing.T) {
	tree := api.BoardFile{Board: "j313", GPU: "listed", WiFi: "listed", Display: "disabled", Sleep: "listed"}
	stable := api.ChannelKernel{Channel: "stable", Kernel: "kernel", Version: "1", SHA256: "archive", Trees: []api.BoardFile{tree}}
	rc, edge := stable, stable
	rc.Channel = "rc"
	edge.Channel, edge.Stale = "edge", true
	point := api.ModelPoint{Reports: 2, Evidence: []api.ModelEvidence{
		{Feature: "gpu", State: "works"}, {Feature: "wifi", State: "regression", Sources: []string{"before", "after"}},
		{Feature: "deep", State: "logged"}, {Feature: "sleep.lid-suspend", State: "works"},
	}}
	build := api.ModelPackage{Version: "1", Kernel: "kernel", History: []api.ModelPoint{{Reports: 1}, point}}
	old := build
	old.Version = "0"
	m := api.ModelSupport{Board: "j313", Name: "MacBook Air", Packages: []api.ModelPackage{build},
		Configurations: []api.ModelConfiguration{
			{CPUCores: 8, GPUCores: 7, Bin: "binned", Packages: []api.ModelPackage{old}},
			{CPUCores: 8, GPUCores: 8, Bin: "full", Packages: []api.ModelPackage{build}},
			{Bin: "unknown", Packages: []api.ModelPackage{build}},
		}}
	q := reconcileCoverage([]api.ModelSupport{m}, []api.ChannelKernel{edge, stable, rc})
	if len(q.Items) != 2 || !slices.Equal(q.Unavailable, []string{"edge"}) || !slices.Equal(q.Items[0].Channels, []string{"stable", "rc"}) {
		t.Fatalf("bad grouping: %+v", q)
	}
	if got := q.Items[0]; got.Reports != 0 || len(got.Gaps) != 14 {
		t.Fatalf("credited another package or pair, or included a disabled node: %+v", got)
	}
	if got := q.Items[1]; got.Reports != 2 || len(got.Gaps) != 11 || got.Gaps[0].State != "regression" || len(got.Gaps[0].Sources) != 2 || got.Gaps[1].Feature != "s2idle" || !got.Gaps[1].NeedsPerson {
		t.Fatalf("bad gap ordering or sleep evidence: %+v", got)
	}
	fleet := []coverageMac{{name: "unknown", kernel: "kernel", config: api.Configuration{Board: "j313", CPU: 8}, ready: true},
		{name: "seven", kernel: "kernel", config: api.Configuration{Board: "j313", CPU: 8, GPU: 7}, ready: true},
		{name: "eight", kernel: "different", config: api.Configuration{Board: "j313", CPU: 8, GPU: 8}, ready: true}}
	got := availableCoverage(q, fleet)
	if got.Items[0].GPU != 7 || !slices.Equal(got.Items[0].Devices, []string{"seven"}) || got.Items[1].Blocked != "different_known_good_kernel" {
		t.Fatalf("bad candidates: %+v", got)
	}
	fleet[2].kernel = "kernel"
	got = availableCoverage(q, fleet)
	if got.Items[0].GPU != 8 || !slices.Equal(got.Items[0].Devices, []string{"eight"}) || q.Items[0].GPU != 7 || q.Items[0].Devices != nil {
		t.Fatalf("did not prioritise regression or changed shared queue: %+v", got)
	}
	if got := availableCoverage(q, fleet[:1]); got.Items[0].Blocked != "no_matching_configuration" {
		t.Fatal("unknown Mac took a known configuration")
	}
	m.Configurations = []api.ModelConfiguration{{Bin: "unknown", BoardHistory: true}}
	m.Name = "Mac mini"
	m.Packages[0].History[1].Evidence[1].State = "works"
	for _, feature := range []string{"speakers", "bluetooth", "usb4-displays"} {
		m.Packages[0].History[1].Evidence = append(m.Packages[0].History[1].Evidence, api.ModelEvidence{Feature: feature, State: "works", HandsOnSources: []string{"manual"}})
	}
	if got := reconcileCoverage([]api.ModelSupport{m}, []api.ChannelKernel{stable}); len(got.Items) != 0 || len(got.Unavailable) != 2 {
		t.Fatalf("no tasks expected for completed desktop: %+v", got)
	}
}

func TestCoverageRegressionAcrossPackages(t *testing.T) {
	l := newPublicLab(t, nil)
	for i, result := range []string{"works", "fails", "fails", "works"} {
		body := goldenWith(t, "m2-max-image2", "gpu.driver", result, "gpu.vulkan", result)
		m := body["machine"].(doc)
		m["kernel"], m["cpu_cores"], m["gpu_cores"] = "edge", 12, 38
		version := "2"
		if i == 0 || i == 3 {
			m["kernel"], version = "stable", "1"
		}
		if i >= 2 {
			m["gpu_cores"] = 30
		}
		setPackage(t, body, "linux-aurora", version)
		l.add(body, "verified:a")
		l.at = l.at.Add(24 * time.Hour)
	}
	p, err := l.s.reports.Published(l.s.catalogue)
	if err != nil {
		t.Fatal(err)
	}
	channels := []api.ChannelKernel{{Channel: "edge", Version: "2", Kernel: "edge", Trees: []api.BoardFile{{Board: "j416c", GPU: "listed"}}}}
	q := availableCoverage(reconcileCoverage(modelInventory(p, channels), channels), nil)
	if len(q.Items) != 2 || q.Items[0].GPU != 38 || q.Items[0].Gaps[0].State != "regression" || q.Items[1].Gaps[0].State != "fails" {
		t.Fatalf("only an earlier pass on this pair counts: %+v", q)
	}
	for _, task := range q.Items {
		if task.Reports != 1 {
			t.Errorf("credited a different package: %+v", task)
		}
	}
}

func TestCoverageQueueUsesLiveLeaseAndScope(t *testing.T) {
	l := rolesLab(t, func(c *Config) { c.OMT = true; c.MachineIDKey = testMachineIDKey() })
	member := l.lrMember(graceID)
	maintainer := l.lrMaintainer()
	const path = "/api/coverage-queue"
	if w := l.browser().do("GET", path, ""); w.Code == http.StatusOK {
		t.Fatal("access without a Lab token")
	}
	if w := l.signedIn(edithID).do("GET", path, ""); w.Code == http.StatusOK {
		t.Fatal("non-team access")
	}
	eligible := func(d *api.Device) {
		d.Facts.AgentVersion = omtMinAgent
		d.Facts.GUIUser = "test"
		d.Configuration = &api.Configuration{CPU: 8, GPU: 7}
	}
	l.lrMac("free-air", "j313", eligible)
	resetting := l.lrMac("resetting", "j313", eligible)
	resetting.mu.Lock()
	resetting.resetting = true
	resetting.mu.Unlock()
	l.lrMac("busy-air", "j313", func(d *api.Device) { eligible(d); d.ActiveJob = "j1" })
	l.lrMac("no-preflight", "j313", func(d *api.Device) { eligible(d); d.Facts.PreflightOK = false })
	l.lrMac("offline", "j313", func(d *api.Device) { eligible(d); d.LastSeen = time.Time{} })
	l.lrMac("closed", "j313", func(d *api.Device) {
		eligible(d)
		lrVolunteers(api.AccessQualification, time.Time{})(d)
		d.Publish = true
	})
	l.lrMac("private", "j313", func(d *api.Device) { eligible(d); lrVolunteers(api.AccessQualification, l.s.now().Add(8*time.Hour))(d) })
	// Seed the public portion only. Each HTTP request must apply live eligibility.
	l.s.refreshCoverage()
	l.s.coverage.queue.Items = []api.CoverageTask{{Board: "j313", CPU: 8, GPU: 7, Kernel: lrKnownGood, Gaps: []api.CoverageGap{{Feature: "gpu", State: "untested"}}}}
	read := func(b *browser) api.CoverageTask {
		t.Helper()
		w := b.asLab("GET", path, "")
		var q api.CoverageQueue
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &q) != nil || len(q.Items) != 1 || q.Checked == "" || q.Reconciled == "" {
			t.Fatalf("queue: %d %s", w.Code, w.Body)
		}
		return q.Items[0]
	}
	if task := read(member); !slices.Equal(task.Devices, []string{"free-air"}) || l.leaseOn("free-air") != nil {
		t.Fatalf("before lease: %+v", task)
	}
	maintainer.mustLease("free-air", "person", time.Hour)
	for _, b := range []*browser{member, maintainer} {
		if task := read(b); len(task.Devices) > 0 || task.Blocked != "unavailable" {
			t.Fatalf("leased Mac offered: %+v", task)
		}
	}
}

func TestCoverageRefreshAndWithdrawal(t *testing.T) {
	l := newPublicLab(t, nil)
	clock := agent.NewFakeClock(l.at)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	s := &Server{ctx: ctx, cfg: Config{Clock: clock}, reports: l.s.reports, catalogue: l.s.catalogue, log: l.s.log}
	read := func() string {
		t.Helper()
		q, err := s.coverageSnapshot(false)
		if err != nil || len(q.Unavailable) != 3 || len(q.Items) != 0 {
			t.Fatalf("missing channels: %+v %v", q, err)
		}
		return q.Reconciled
	}
	start := read()
	clock.Advance(time.Minute)
	if read() != start {
		t.Fatal("unchanged queue recomputed")
	}
	id := l.add(goldenDoc(t, "m2-max-image2"), "verified:a")
	changed := read()
	if changed == start {
		t.Fatal("new report ignored")
	}
	clock.Advance(time.Minute)
	if err := s.reports.Hide(id, clock.Now()); err != nil {
		t.Fatal(err)
	}
	if read() == changed {
		t.Fatal("withdrawn report ignored")
	}
	next := clock.Now().Add(24 * time.Hour)
	done := make(chan struct{})
	go func() { defer close(done); s.coverageLoop() }()
	defer func() { cancel(); <-done }()
	wait := func(f func() bool) {
		t.Helper()
		until := time.Now().Add(3 * time.Second)
		for !f() {
			if time.Now().After(until) {
				t.Fatal("daily refresh did not run")
			}
			time.Sleep(time.Millisecond)
		}
	}
	wait(func() bool { return clock.Waits(next) })
	clock.Advance(24 * time.Hour)
	wait(func() bool { return read() == next.Format(time.RFC3339) })
}

func TestCoverageStartupNodes(t *testing.T) {
	m := api.ModelSupport{
		Board: "j604", Name: "MacBook Pro",
		Configurations: []api.ModelConfiguration{{CPUCores: 10, GPUCores: 10, Bin: "full"}},
	}
	edge := api.ChannelKernel{
		Channel: "edge", Kernel: "kernel", Version: "1", SHA256: "archive", Aura: "1.0.0b21.3-1", StartupRules: true,
		Trees: []api.BoardFile{{Board: "j604", GPU: "listed", Display: "startup", WiFi: "startup-14", Sleep: "startup-14"}},
	}
	gaps := func(c api.ChannelKernel) map[string]api.CoverageGap {
		q := reconcileCoverage([]api.ModelSupport{m}, []api.ChannelKernel{c})
		got := map[string]api.CoverageGap{}
		for _, task := range q.Items {
			for _, gap := range task.Gaps {
				got[gap.Feature] = gap
			}
		}
		return got
	}
	got := gaps(edge)
	if len(got) != 15 || got["dcp"].NeedsPerson || got["gpu"].NeedsPerson || got["wifi"].Condition != "startup-14" || !got["wifi"].NeedsPerson || !got["deep"].NeedsPerson {
		t.Fatalf("wrong conditional tasks: %+v", got)
	}
	for _, condition := range []string{"startup-hdmi", "startup-25g83"} {
		edge.Trees[0].Display = condition
		g := gaps(edge)["dcp"]
		if g.Condition != condition || !g.NeedsPerson {
			t.Errorf("lost display condition: %+v", g)
		}
	}
	edge.Trees[0] = api.BoardFile{Board: m.Board, Display: "startup", Sleep: "disabled"}
	got = gaps(edge)
	if got["deep"].Feature != "" || !got["sleep.lid-suspend"].NeedsPerson || !got["s2idle"].NeedsPerson || got["sleep.wifi-after-resume"].Feature != "" {
		t.Fatalf("unexpected sleep checks: %+v", got)
	}
	stable := edge
	stable.Channel = "stable"
	stable.Trees = []api.BoardFile{{Board: m.Board, Display: "disabled", Sleep: "disabled"}}
	q := reconcileCoverage([]api.ModelSupport{m}, []api.ChannelKernel{stable, edge})
	if len(q.Items) != 2 || gaps(stable)["dcp"].Feature != "" || got["dcp"].Feature != "dcp" {
		t.Fatalf("merged incompatible display paths: %+v", q)
	}
	stable.Trees = edge.Trees
	stable.UBoot = "other"
	if len(reconcileCoverage([]api.ModelSupport{m}, []api.ChannelKernel{stable, edge}).Items) != 2 {
		t.Fatal("merged different loaders")
	}
	edge.Trees[0] = api.BoardFile{Board: m.Board}
	if len(gaps(edge)) != 0 {
		t.Fatal("scheduled empty placeholder")
	}
}

func TestCoverageReportedLoader(t *testing.T) {
	m := api.ModelSupport{Name: "MacBook Air", Runs: []api.ModelRun{{ID: "a", Aura: "old"}, {ID: "b", Aura: "current"}, {ID: "c", UBoot: "old"}}}
	c := api.ChannelKernel{Aura: "current", UBoot: "current"}
	point := api.ModelPoint{Evidence: []api.ModelEvidence{{Feature: "gpu", State: "works", Sources: []string{"a", "c"}}, {Feature: "speakers", State: "unconfirmed", Tentative: "partial"}, {Feature: "touch-id", State: "unconfirmed", Tentative: "not-applicable"}}}
	tree := api.BoardFile{GPU: "listed"}
	gaps := coverageGaps(tree, m, point, c)
	if !slices.ContainsFunc(gaps, func(g api.CoverageGap) bool {
		return g.Feature == "gpu" && g.State == "different-loader" && len(g.Sources) == 2
	}) || slices.ContainsFunc(gaps, func(g api.CoverageGap) bool { return g.Feature == "touch-id" }) {
		t.Fatalf("incorrect repeat: %+v", gaps)
	}
	if !slices.ContainsFunc(gaps, func(g api.CoverageGap) bool {
		return g.Feature == "speakers" && g.State == "unconfirmed" && g.Tentative == "partial"
	}) {
		t.Fatalf("lost tentative speaker issue: %+v", gaps)
	}
	for _, id := range []string{"b", "unknown"} {
		point.Evidence[0].Sources = []string{"a", id}
		if slices.ContainsFunc(coverageGaps(tree, m, point, c), func(g api.CoverageGap) bool { return g.Feature == "gpu" }) {
			t.Errorf("claimed mismatch with %s", id)
		}
	}
}

func TestCoverageDissentCannotSatisfyLoaderRepeat(t *testing.T) {
	l := newPublicLab(t, nil)
	for i, result := range []string{"works", "works", "fails"} {
		body := goldenWith(t, "m2-max-image2", "gpu.driver", result, "gpu.vulkan", result)
		m := body["machine"].(doc)
		m["kernel"], m["cpu_cores"], m["gpu_cores"] = "kernel", 12, 38
		setPackage(t, body, "linux-aurora", "1")
		aura := "old"
		if i == 2 {
			aura = "current"
		}
		system := body["system"].(doc)
		system["packages"] = append(system["packages"].([]any), doc{"name": "aura", "version": aura})
		l.add(body, []string{"a", "b", "c"}[i])
	}
	p, err := l.s.reports.Published(l.s.catalogue)
	if err != nil {
		t.Fatal(err)
	}
	channels := []api.ChannelKernel{{Channel: "edge", Kernel: "kernel", Version: "1", Aura: "current", Trees: []api.BoardFile{{Board: "j416c", GPU: "listed"}}}}
	q := reconcileCoverage(modelInventory(p, channels), channels)
	for _, task := range q.Items {
		if task.GPU == 38 && task.Reports == 3 && slices.ContainsFunc(task.Gaps, func(g api.CoverageGap) bool {
			return g.Feature == "gpu" && g.State == "different-loader" && len(g.Sources) == 3
		}) {
			return
		}
	}
	t.Fatalf("a current-loader failure masked the old-loader passes: %+v", q.Items)
}

func TestNeoHasUSBDisplayButNoThunderbolt(t *testing.T) {
	gaps := coverageGaps(api.BoardFile{Display: "listed"}, api.ModelSupport{Board: "j700", Name: "MacBook Neo"}, api.ModelPoint{}, api.ChannelKernel{})
	has := func(id string) bool {
		return slices.ContainsFunc(gaps, func(g api.CoverageGap) bool { return g.Feature == id })
	}
	if has("sleep.thunderbolt-after-resume") || !has("usb4-displays") {
		t.Fatal(gaps)
	}
}

func TestCoverageStartupNeedsPathEvidence(t *testing.T) {
	for _, tc := range []struct{ board, feature, path string }{
		{"j615", "gpu", "startup-25g83"},
		{"j615", "dcp", "startup-25g83"},
		{"j514m", "gpu", "startup-14"},
		{"j775c", "dcp", "startup-hdmi"},
	} {
		tree := api.BoardFile{Board: tc.board, GPU: "listed", Display: "listed"}
		if tc.feature == "gpu" {
			tree.GPU = tc.path
		} else {
			tree.Display = tc.path
		}
		c := api.ChannelKernel{Channel: "edge", Version: "1", Kernel: "k", Aura: "a", UBoot: "u", Trees: []api.BoardFile{tree}}
		point := api.ModelPoint{Reports: 1, Evidence: []api.ModelEvidence{{Feature: tc.feature, State: "works", Sources: []string{"ordinary"}}}}
		pkg := api.ModelPackage{Version: "1", Kernel: "k", History: []api.ModelPoint{point}}
		m := api.ModelSupport{Board: tc.board, Runs: []api.ModelRun{{ID: "ordinary", Aura: "a", UBoot: "u"}},
			Configurations: []api.ModelConfiguration{{Packages: []api.ModelPackage{pkg}}}}
		q := reconcileCoverage([]api.ModelSupport{m}, []api.ChannelKernel{c})
		if len(q.Items) != 1 || !slices.ContainsFunc(q.Items[0].Gaps, func(g api.CoverageGap) bool {
			return g.Feature == tc.feature && g.Condition == tc.path && g.NeedsPerson && g.State == "untested" && slices.Equal(g.Sources, []string{"ordinary"})
		}) {
			t.Fatalf("general result credited for %s %s: %+v", tc.board, tc.path, q)
		}
	}
}

func TestCoverageNeoSensorIsPerMac(t *testing.T) {
	c := api.ChannelKernel{Channel: "edge", Version: "1", Kernel: "k", Trees: []api.BoardFile{{Board: "j700", GPU: "listed"}}}
	point := api.ModelPoint{Evidence: []api.ModelEvidence{{Feature: "touch-id", State: "not-applicable"}}}
	pkg := api.ModelPackage{Version: "1", Kernel: "k", History: []api.ModelPoint{point}}
	m := api.ModelSupport{Board: "j700", Name: "MacBook Neo", Configurations: []api.ModelConfiguration{{CPUCores: 6, GPUCores: 5, Packages: []api.ModelPackage{pkg}}}}
	q := reconcileCoverage([]api.ModelSupport{m}, []api.ChannelKernel{c})
	neo := coverageMac{name: "base", kernel: "k", config: api.Configuration{Board: "j700", CPU: 6, GPU: 5}, ready: true}
	got := availableCoverage(q, []coverageMac{neo})
	if len(got.Items) != 2 || !slices.Equal(got.Items[0].Devices, []string{"base"}) ||
		slices.ContainsFunc(got.Items[0].Gaps, func(g api.CoverageGap) bool { return g.Feature == "touch-id" }) ||
		got.Items[1].Blocked != "touch_id_sensor_unconfirmed" || len(got.Items[1].Devices) != 0 || len(got.Items[1].Gaps) != 1 ||
		got.Items[1].Gaps[0].Condition != "touch-id-sensor" {
		t.Fatalf("sensorless Mac should only take general work: %+v", got.Items)
	}
	reader := neo
	reader.name, reader.touchIDOnline = "reader", true
	got = availableCoverage(q, []coverageMac{neo, reader})
	if !slices.Equal(got.Items[1].Devices, []string{"reader"}) || got.Items[1].Blocked != "" {
		t.Fatalf("wrong sensor candidates: %+v", got.Items)
	}
}

func TestCoverageNeedsHandsOnPass(t *testing.T) {
	for _, tc := range []struct{ feature, check string }{{"speakers", "audio.speaker-tone"}, {"touch-id", "touch-id.unlock"}} {
		for _, scenario := range []string{"skipped", "default", "passed", "older-loader", "community-pass"} {
			t.Run(tc.feature+"/"+scenario, func(t *testing.T) {
				l := newPublicLab(t, nil)
				var sources []string
				add := func(machine, result, aura string) {
					body := goldenWith(t, "m2-max-image2", "touch-id.ready", "works", tc.check, result)
					if scenario == "default" {
						checkOf(t, body, tc.check)["answered_by_default"] = true
					}
					m := body["machine"].(doc)
					m["kernel"], m["cpu_cores"], m["gpu_cores"] = "k", 12, 38
					setPackage(t, body, "linux-aurora", "1")
					system := body["system"].(doc)
					system["packages"] = append(system["packages"].([]any), doc{"name": "aura", "version": aura})
					sources = append(sources, l.add(body, machine))
				}
				want := "untested"
				switch scenario {
				case "community-pass":
					add("b", "works", "old")
					add("c", "works", "old")
					add("verified:a", "not-tested", "current")
					want = "different-loader"
				case "older-loader":
					add("verified:a", "works", "old")
					add("verified:a", "not-tested", "current")
					want = "different-loader"
				case "passed":
					add("verified:a", "works", "current")
					add("verified:a", "not-tested", "current")
					want = ""
				case "default":
					add("verified:a", "works", "current")
				case "skipped":
					add("verified:a", "not-tested", "current")
				}
				p, err := l.s.reports.Published(l.s.catalogue)
				if err != nil {
					t.Fatal(err)
				}
				channels := []api.ChannelKernel{{Channel: "edge", Version: "1", Kernel: "k", Aura: "current", Trees: []api.BoardFile{{Board: "j416c", GPU: "listed"}}}}
				q := reconcileCoverage(modelInventory(p, channels), channels)
				for _, task := range q.Items {
					if task.GPU != 38 || task.Reports == 0 {
						continue
					}
					for _, gap := range task.Gaps {
						if gap.Feature == tc.feature {
							if want == "different-loader" {
								got := slices.Clone(gap.Sources)
								slices.Sort(got)
								if !slices.Equal(got, sources) {
									t.Fatalf("repeat should cite all contributing sources once: got %v, want %v", got, sources)
								}
							}
							if gap.State != want || !gap.NeedsPerson || len(gap.Sources) == 0 {
								t.Fatalf("want %q, got %+v", want, gap)
							}
							return
						}
					}
					if want == "" {
						return
					}
				}
				t.Fatalf("expected %q for %s: %+v", want, tc.feature, q.Items)
			})
		}
	}
}
