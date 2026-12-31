package server

import (
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/modelkernel"
)

func TestModelsInventoryAndChannelHistory(t *testing.T) {
	l := newPublicLab(t, nil)
	snapshot := func() []api.ModelSupport {
		p, err := l.s.reports.Published(l.s.catalogue)
		if err != nil {
			t.Fatal(err)
		}
		c := modelkernel.ChannelKernel{Channel: "stable", Version: "7.3.0.aurora11-1", Kernel: "7.3.0-11-1-ARCH"}
		rc := c
		rc.Channel = "rc"
		return modelInventory(p, []modelkernel.ChannelKernel{c, rc})
	}
	find := func(id string) api.ModelSupport {
		for _, s := range snapshot() {
			if s.Board == id {
				return s
			}
		}
		t.Fatalf("missing board %s", id)
		return api.ModelSupport{}
	}
	all := snapshot()
	seen := map[string]bool{}
	books := 0
	for _, m := range all {
		if seen[m.Board] || m.Name == "" || len(m.History) > 0 {
			t.Errorf("bad untested model: %+v", m)
		}
		seen[m.Board] = true
		if strings.HasPrefix(m.Name, "MacBook ") {
			if m.Bin == "" || m.Bin == "unknown" {
				t.Errorf("check chip variants for %s", m.Board)
			}
			books++
		}
	}
	if books < 42 || len(all)-books < 23 || !seen["k116s"] || !seen["j804"] {
		t.Fatalf("incomplete board inventory: %d of %d MacBooks", books, len(all))
	}
	body := goldenWith(t, "m2-max-image2", "sleep.lid-suspend", "works", "power.sleep-drain", "works")
	setPackage(t, body, "linux-aurora", "7.3.0.aurora11-1")
	body["machine"].(doc)["kernel"] = "7.3.0-11-1-ARCH"
	system := body["system"].(doc)
	system["packages"] = append(system["packages"].([]any), doc{"name": "aura", "version": "1.0.0b18-2"}, doc{"name": "uboot-aurora", "version": "2026.07-1"})
	body["system"].(doc)["stack"] = "reference"
	l.add(body, "verified:a")
	if ref := find("j416c"); ref.ReferenceSince == "" || len(ref.History) != 0 || len(ref.Packages) != 0 {
		t.Fatal("reference counted as an Omarchy test")
	}
	body["system"].(doc)["stack"] = "converged"
	lid := checkOf(t, body, "sleep.lid-suspend")
	lid["evidence"] = []string{"lid closed: the Mac went to sleep 0.30 s later (deep)", "woke up after 4.2 s asleep"}
	checkOf(t, body, "power.sleep-drain")["evidence"] = []string{"asleep for 45.0 min (deep), on battery", "drain: 0.6% per hour asleep"}
	one := l.add(body, "verified:a")
	l.at = l.at.Add(24 * time.Hour)
	lid["evidence"] = []string{"lid closed: the Mac went to sleep 0.15 s later (s2idle)", "woke up after 2.0 s asleep"}
	setPackage(t, body, "linux-aurora", "other-version")
	l.add(body, "b")
	setPackage(t, body, "linux-aurora", "7.3.0.aurora11-1")
	body["machine"].(doc)["kernel"] = "custom"
	l.add(body, "b")
	body["machine"].(doc)["kernel"] = "7.3.0-11-1-ARCH"
	checkOf(t, body, "boot.kernel-package")["status"] = "fail"
	l.add(body, "b")
	m := find("j416c")
	if len(m.Runs) != 4 || m.Runs[0].Aura != "1.0.0b18-2" || m.Runs[0].UBoot != "2026.07-1" || m.Runs[0].BootPackage != "20260925-3" || m.Installer != "stable" {
		t.Fatalf("missing package provenance: %+v", m.Runs)
	}
	if len(m.History) != 2 || m.History[0].Reports != 1 || m.History[1].Reports != 4 || m.History[1].Verified != 1 {
		t.Fatalf("wrong as-of counts: %+v", m.History)
	}
	if len(m.Packages) != 1 || len(m.Packages[0].History) != 1 || m.Packages[0].History[0].Latest != one {
		t.Fatal("a package or running kernel mismatch leaked into the shared channel")
	}
	evidence := func(p api.ModelPoint, id string) api.ModelEvidence {
		for _, e := range p.Evidence {
			if e.Feature == id {
				return e
			}
		}
		return api.ModelEvidence{}
	}
	if e := evidence(m.History[0], "deep"); e.State != "logged" || e.Measurement != "4.2 s" || !e.Verified || e.Sources[0] != one {
		t.Errorf("deep log: %+v", e)
	}
	if e := evidence(m.History[0], "power.sleep-drain"); e.Measurement != "0.6% per hour over 45.0 min" {
		t.Errorf("drain: %+v", e)
	}
	if evidence(m.History[0], "s2idle").State != "" || evidence(m.History[1], "s2idle").State != "logged" {
		t.Error("light sleep leaked across dates")
	}
	l.exec("UPDATE reports SET hidden_at=created_at WHERE public_id=?", one)
	m = find("j416c")
	if len(m.Packages) != 0 || len(m.History) != 1 || evidence(m.History[0], "deep").State != "" {
		t.Fatal("hidden report remained in history")
	}
}

func TestModelsDoNotAssumeSleepOrTrustDefaults(t *testing.T) {
	l := newPublicLab(t, nil)
	body := goldenWith(t, "m2-max-image2", "sleep.lid-suspend", "works")
	lid := checkOf(t, body, "sleep.lid-suspend")
	lid["evidence"] = []string{"lid closed: the Mac went to sleep 0.30 s later (deep)"}
	l.add(body, "a")
	lid["answered_by_default"] = true
	lid["evidence"] = []string{"lid closed: the Mac went to sleep 0.30 s later (s2idle)", "woke up after 2.0 s asleep"}
	l.add(body, "verified:b")
	page := decodeInto[modelsPage](t, l.export("/api/models"))
	for _, m := range page.Support {
		if m.Board != "j416c" {
			continue
		}
		for _, e := range m.History[0].Evidence {
			if e.Feature == "s2idle" || e.Feature == "deep" {
				t.Error("counted a missing wake or default answer")
			}
			if e.Feature == "sleep.lid-suspend" && e.State != "unconfirmed" {
				t.Errorf("a single Community result was confirmed: %+v", e)
			}
		}
	}
}

func TestModelsSeparateConfigurationsBeforeScoring(t *testing.T) {
	l := newPublicLab(t, nil)
	body := goldenWith(t, "m2-max-image2", "sleep.lid-suspend", "works")
	setPackage(t, body, "linux-aurora", "v")
	machine := body["machine"].(doc)
	machine["kernel"] = "k"
	legacy := l.add(body, "legacy")
	machine["cpu_cores"] = 12
	partial := l.add(body, "partial")
	machine["gpu_cores"] = 30
	lid := checkOf(t, body, "sleep.lid-suspend")
	lid["evidence"] = []string{"lid closed: the Mac went to sleep 0.15 s later (deep)", "woke up after 2.0 s asleep"}
	binned := l.add(body, "verified:binned")
	l.at = l.at.Add(24 * time.Hour)
	machine["gpu_cores"] = 38
	lid["evidence"] = []string{"lid closed: the Mac went to sleep 0.15 s later (s2idle)", "woke up after 3.0 s asleep"}
	setPackage(t, body, "linux-aurora", "other")
	full := l.add(body, "verified:full")
	machine["gpu_cores"] = 37
	other := l.add(body, "other")
	published, err := l.s.reports.Published(l.s.catalogue)
	if err != nil {
		t.Fatal(err)
	}
	releases := []api.ChannelKernel{{Channel: "edge", Version: "v", Kernel: "k"}}
	for _, m := range modelInventory(published, releases) {
		if m.Board != "j416c" {
			continue
		}
		if len(m.History) != 2 || m.History[1].Reports != 5 || len(m.Configurations) != 3 || m.Runs[0].ID != legacy || m.Runs[1].ID != partial || m.Runs[1].GPUCores != 0 {
			t.Fatal("expected one aggregate and three isolated groups")
		}
		for i, tc := range []struct {
			bin, id, mode string
			gpu           int
		}{{"binned", binned, "deep", 30}, {"full", full, "s2idle", 38}, {"unknown", other, "", 0}} {
			c := m.Configurations[i]
			if c.Bin != tc.bin || c.GPUCores != tc.gpu || c.BoardHistory || len(c.History) == 0 || c.History[len(c.History)-1].Latest != tc.id {
				t.Fatalf("wrong configuration %+v", c)
			}
			if i == 2 {
				if c.History[1].Reports != 3 || len(c.Packages) != 1 || c.Packages[0].History[0].Reports != 2 {
					t.Fatal("unknown runs attributed to a configuration")
				}
				continue
			}
			if len(c.History) != 1 || c.History[0].Reports != 1 || len(c.Packages) != 1-i {
				t.Fatal("wrong day or package")
			}
			mode := ""
			for _, e := range c.History[0].Evidence {
				if e.Feature == "deep" || e.Feature == "s2idle" {
					mode += e.Feature
				}
				for _, id := range e.Sources {
					if id != tc.id {
						t.Fatalf("source crossed variants: %s", id)
					}
				}
			}
			if mode != tc.mode {
				t.Fatalf("got %q for %s", mode, tc.bin)
			}
		}
		page := decodeInto[reportPage](t, l.export("/api/results/reports/"+binned))
		if page.CPUCores != 12 || page.GPUCores != 30 {
			t.Fatal("report page lost observed cores")
		}
		return
	}
	t.Fatal("j416c missing")
}

func TestModelsOnlyCompareEarlierPassesWithinSelection(t *testing.T) {
	l := newPublicLab(t, nil)
	for i, result := range []string{"works", "fails", "works", "fails"} {
		body := goldenWith(t, "m2-max-image2", "gpu.driver", result, "gpu.vulkan", result)
		m := body["machine"].(doc)
		m["kernel"], m["cpu_cores"], m["gpu_cores"] = "k", 12, 38
		setPackage(t, body, "linux-aurora", "v")
		if i == 0 {
			m["gpu_cores"] = 30
			setPackage(t, body, "linux-aurora", "older")
		}
		l.add(body, "verified:a")
		l.at = l.at.Add(24 * time.Hour)
	}
	p, err := l.s.reports.Published(l.s.catalogue)
	if err != nil {
		t.Fatal(err)
	}
	check := func(history []api.ModelPoint) {
		t.Helper()
		if len(history) != 3 {
			t.Fatalf("expected three days, got %d", len(history))
		}
		for i, want := range []string{"fails", "works", "regression"} {
			got := ""
			for _, e := range history[i].Evidence {
				if e.Feature == "gpu" {
					got = e.State
				}
			}
			if got != want {
				t.Errorf("day %d GPU = %q, want %q", i, got, want)
			}
		}
	}
	channels := []api.ChannelKernel{{Channel: "edge", Version: "v", Kernel: "k"}}
	for _, m := range modelInventory(p, channels) {
		if m.Board == "j416c" {
			check(m.Configurations[1].History)
			check(m.Packages[0].History)
			return
		}
	}
	t.Fatal("missing board")
}

func TestModelsUncataloguedPairsStayUnknown(t *testing.T) {
	got := configurationHistory("unknown-board", nil, nil)
	if len(got) != 1 || got[0].Bin != "unknown" || !got[0].BoardHistory {
		t.Fatalf("board without a known pair: %+v", got)
	}
}

func TestModelsRequireUniquePassingPackageCheck(t *testing.T) {
	l := newPublicLab(t, nil)
	body := goldenWith(t, "m2-max-image2", "boot.kernel-package", "works")
	setPackage(t, body, "linux-aurora", "v")
	body["machine"].(doc)["kernel"] = "k"
	system := body["system"].(doc)
	packages := system["packages"].([]any)
	system["packages"] = append(packages, doc{"name": "linux-aurora", "version": "different"})
	l.add(body, "verified:a")
	system["packages"] = packages
	body["checks"] = append(body["checks"].([]any), checkOf(t, body, "boot.kernel-package"))
	l.add(body, "verified:a")
	p, err := l.s.reports.Published(l.s.catalogue)
	if err != nil {
		t.Fatal(err)
	}
	for _, run := range p.Runs() {
		if matchesKernel(run, api.ChannelKernel{Version: "v", Kernel: "k"}) {
			t.Fatal("duplicate package or ownership checks credited to channel")
		}
	}
}
