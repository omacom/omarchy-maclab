package server

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/perf"
	"github.com/omacom/omarchy-maclab/internal/reports"
)

// perfFixture is what reports.db holds of Performance for the page tests:
//
//   - j314s 10c-16g: a Lab-owned Mac (512 GB) and a Counted one (1 TB) on
//     macOS 27.2.1, a Lab-owned one still on 27.1, and a Volunteer's Mac;
//     three Releases, the newest with no verdict yet, its two Macs booting
//     different Mesa.
//   - j313 8c-7g: a Volunteer's Mac alone.
//   - j274 8c-8g: a Lab-owned Mac with Omarchy values and no macOS result.
type perfFixture struct {
	p   reports.Performance
	at  time.Time
	key func(byte) string
}

// perfQuick are bench-1's Quick metrics, one per category, with the macOS
// value each Mac gets.
var perfQuick = []struct {
	metric string
	macOS  float64
}{
	{"coremark-single", 30000}, {"motionmark", 4000}, {"fio-seq-read", 5000}, {"stream-triad", 180},
	{"speedometer", 28}, {"decode-h264-1080p", 900}, {"neural-engine-mobilenet-v1", 2000}, {"power-idle", 4},
}

func newPerfFixture() *perfFixture {
	f := &perfFixture{at: time.Date(2026, 11, 18, 9, 0, 0, 0, time.UTC), key: func(c byte) string { return strings.Repeat(string(c), 32) }}
	k := f.key
	f.p.Macs = []reports.PerfMac{
		{Key: k('a'), Kind: reports.PerfLabOwned, Board: "j314s", CPU: 10, GPU: 16},
		{Key: k('b'), Kind: reports.PerfCounted, Board: "j314s", CPU: 10, GPU: 16},
		{Key: k('c'), Kind: reports.PerfLabOwned, Board: "j314s", CPU: 10, GPU: 16},
		{Key: k('d'), Kind: reports.PerfVolunteer, Board: "j314s", CPU: 10, GPU: 16},
		{Key: k('e'), Kind: reports.PerfVolunteer, Board: "j313", CPU: 8, GPU: 7},
		{Key: k('f'), Kind: reports.PerfLabOwned, Board: "j274", CPU: 8, GPU: 8},
	}
	f.p.Releases = []reports.PerfRelease{
		{Key: k('1'), Kernel: "6.18.0-1", Verdict: reports.PerfQualified, Position: 1},
		{Key: k('2'), Kernel: "6.18.1-1", Verdict: reports.PerfQualified, Position: 2},
		{Key: k('3'), Kernel: "6.18.2-1", Verdict: reports.PerfNoVerdictYet, Position: 3},
	}
	capacity := map[byte]int64{'a': 512, 'b': 1000, 'c': 512, 'd': 1000, 'e': 256, 'f': 256}
	build := map[byte][2]string{'a': {"27.2.1", "27C101"}, 'b': {"27.2.1", "27C101"}, 'c': {"27.1", "27B5"}, 'd': {"27.2.1", "27C101"}, 'e': {"27.2.1", "27C101"}}
	// share is Omarchy's value as a share of macOS's, per Release.
	share := map[byte]float64{'1': 0.70, '2': 0.80, '3': 0.85}
	for _, mac := range []byte{'a', 'b', 'c', 'd', 'e', 'f'} {
		for _, m := range perfQuick {
			var gb *int64
			if m.metric == "fio-seq-read" {
				c := capacity[mac]
				gb = &c
			}
			if b, ok := build[mac]; ok {
				f.value(mac, perf.SideMacOS, 0, m.metric, m.macOS, gb, b, nil)
			}
			for _, r := range []byte{'1', '2', '3'} {
				if r == '1' && mac != 'a' && mac != 'b' {
					continue
				}
				v := m.macOS * share[r]
				if m.metric == "power-idle" {
					v = m.macOS / share[r]
				}
				if mac == 'd' || mac == 'e' {
					v *= 0.9
				}
				booted := map[string]string{"linux-asahi": "6.18." + string(r-1), "mesa": "26.0.3"}
				switch {
				case r == '1':
					booted["mesa"] = "26.0.2"
				case r == '3' && mac == 'b':
					booted["mesa"] = "26.1.0"
				}
				f.value(mac, perf.SideOmarchy, r, m.metric, v, gb, [2]string{}, booted)
			}
		}
		for _, r := range []byte{'2', '3'} {
			if mac == 'a' || mac == 'b' {
				f.value(mac, perf.SideOmarchy, r, "boot-time", map[byte]float64{'2': 10, '3': 9.5}[r], nil, [2]string{}, nil)
			}
		}
	}
	return f
}

func (f *perfFixture) value(mac byte, side string, release byte, metric string, v float64, capacity *int64, macOS [2]string, booted map[string]string) {
	pv := reports.PerfValue{Mac: f.key(mac), Set: testSet, Side: side, Metric: metric, Value: &v, Capacity: capacity, Booted: booted, Measured: f.at}
	if side == perf.SideMacOS {
		pv.MacOSVersion, pv.MacOSBuild = macOS[0], macOS[1]
	} else {
		pv.Release = f.key(release)
	}
	f.p.Values = append(f.p.Values, pv)
}

func perfPagesLab(t *testing.T) (*publicLab, *perfFixture) {
	t.Helper()
	l := newPublicLab(t, nil)
	f := newPerfFixture()
	if _, err := l.s.reports.PublishPerformance(f.p, f.at); err != nil {
		t.Fatal(err)
	}
	return l, f
}

func TestPublicPerformanceKeepsKeysOutOfFigures(t *testing.T) {
	l, f := perfPagesLab(t)
	for _, target := range []string{"/api/performance", "/api/performance?volunteers=false", "/api/performance/j314s/10c-16g"} {
		code, body, _ := l.get(target)
		if code != 200 {
			t.Fatalf("%s: %d", target, code)
		}
		// The API names the selected Release by key. The web displays
		// its kernel. No key belongs in the figures, links or labels.
		var result map[string]json.RawMessage
		if err := json.Unmarshal([]byte(body), &result); err != nil {
			t.Fatal(err)
		}
		var release reports.PerfRelease
		if err := json.Unmarshal(result["Release"], &release); err != nil || release.Key != f.key('2') {
			t.Fatalf("%s: selected Release %s", target, result["Release"])
		}
		delete(result, "Release")
		rest, err := json.Marshal(result)
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range []byte("abcdef123") {
			if strings.Contains(string(rest), f.key(c)) {
				t.Errorf("%s carries the key %s", target, f.key(c))
			}
		}
	}
}

func TestPerformanceFiguresAndVolunteerFilter(t *testing.T) {
	l, _ := perfPagesLab(t)
	for _, query := range []string{"", "?volunteers=false"} {
		page := decodeInto[perfPage](t, l.export("/api/performance"+query))
		if page.Picker.Volunteers != (query == "") || page.DataHref != "/api/v1/performance.json"+query {
			t.Errorf("picker or download for %q: %+v %s", query, page.Picker, page.DataHref)
		}
		var sets []string
		for _, set := range page.Picker.Sets {
			if set.Selected {
				sets = append(sets, set.Value)
			}
		}
		same(t, "Benchmark set", sets, []string{"bench-3"})
		seen := map[string]string{}
		for _, family := range page.Families {
			for _, r := range family.Rows {
				if r.Href == "/performance/j314s/10c-16g"+query {
					kinds := "2 Lab-owned · 1 Counted"
					if query == "" {
						kinds = "2 Lab-owned · 1 Counted · 1 Volunteer"
					}
					if r.Kinds != kinds || r.SSD != "512 GB · 1 TB" || r.MacOS != "27.2.1 and 27.1" || r.Of != "of macOS 27.2.1" ||
						r.Overall.Width != "80.0" || len(r.Categories) != 8 || !family.Open {
						t.Errorf("Pro for %q: %+v", query, r)
					}
				}
				if r.Measured {
					seen[r.Href] = r.Overall.Text
				}
				if r.Board == "j313" && r.Measured && !r.VolunteerOnly {
					t.Error("Air is Volunteer only")
				}
			}
		}
		air := seen["/performance/j313/8c-7g"+query]
		if seen["/performance/j314s/10c-16g"+query] != "80%" || (query == "" && air != "74%") || (query != "" && air != "") {
			t.Errorf("measured %s: %v", query, seen)
		}
		c := decodeInto[perfConfigPage](t, l.export("/api/performance/j314s/10c-16g"+query))
		if len(c.Tiles) != 8 || c.Overall.Text != "80%" {
			t.Errorf("summary: %d tiles, %s", len(c.Tiles), c.Overall.Text)
		}
		if c.Name != "MacBook Pro (14-inch, M1 Pro, 2021)" || c.Cores != "10-core CPU · 16-core GPU" ||
			c.ModelHref != "/models/j314s" || c.MacOS != "macOS 27.2.1" {
			t.Errorf("Configuration: %s %s %s %s", c.Name, c.Cores, c.ModelHref, c.MacOS)
		}
		same(t, "paired", c.Comparison, &perfCohortView{Version: "27.2.1", Build: "27C101", Measured: "2026-11-18", Macs: "2 Macs paired"})
		same(t, "older", c.Older, []perfCohortView{{Version: "27.1", Build: "27B5", Measured: "2026-11-18", Macs: "1 Mac", Note: "it waits for its macOS run on the newer build"}})
		same(t, "Release flags", c.Columns, []perfColumnHead{
			{Kernel: "6.18.2-1", Verdict: "no verdict yet", NoVerdict: true, Macs: "2 Macs", Differs: "its Macs booted different mesa"},
			{Kernel: "6.18.1-1", Verdict: "qualified", Current: true, Macs: "2 Macs", Changed: "other mesa than 6.18.0-1"},
			{Kernel: "6.18.0-1", Verdict: "qualified", Macs: "2 Macs"},
		})
		var groups []string
		same(t, "packages", c.Packages, []string{"linux-asahi", "mesa"})
		if len(c.Stacks) != 3 || len(c.OmarchyOnly) != 1 || len(c.OmarchyOnly[0].Cells) != 3 {
			t.Fatalf("stacks %d, Omarchy only %+v", len(c.Stacks), c.OmarchyOnly)
		}
		boot := c.OmarchyOnly[0].Cells[0]
		if c.OmarchyOnly[0].Name != "Boot time" || boot.Value != "9.50 s" || boot.Change != "−5.0% on the Release before" {
			t.Errorf("boot time: %+v", boot)
		}
		same(t, "newest stack", c.Stacks[0].Versions, []string{"6.18.2", "differs between its Macs"})
		var open []string
		storage := 0
		found := false
		for _, section := range c.Sections {
			if section.Open {
				open = append(open, section.ID)
			}
			if section.ID == "category-storage" {
				storage = len(section.Lines)
			}
			for _, line := range section.Lines {
				if line.Group != "" {
					groups = append(groups, line.Group)
				}
				if line.Key == "coremark-single" {
					found = true
					if line.Name != "CoreMark, one core" || len(line.Cells) != 3 || line.Cells[0].Figure.Trend != "+5 pts" ||
						line.Volunteer != nil && line.Volunteer.Label != "1 Volunteer Mac · macOS 27.2.1" {
						t.Errorf("CoreMark trend or label: %+v", line)
					}
					if len(line.Cells) != 3 || line.MacOS != "30,000" || line.Cells[0].Figure.Text != "85%" || line.Cells[1].Figure.Text != "80%" || (line.Volunteer != nil) != (query == "") || line.Volunteer != nil && (len(line.Volunteer.Cells) != 3 || line.Volunteer.Cells[1].Figure.Text != "72%") {
						t.Errorf("CoreMark: %+v", line)
					}
				}
			}
		}
		if !found {
			t.Error("no CoreMark")
		}
		same(t, "open sections", open, []string{"category-cpu", "category-gpu", "category-ai"})
		same(t, "storage rows", storage, 8)
		same(t, "storage", groups, []string{"SSD 512 GB", "SSD 1 TB"})
	}
	for _, target := range []string{"/api/performance/j313/8c-7g?volunteers=false", "/api/performance/j314s/8c-14g", "/api/performance/j314s/10-16", "/api/performance/nope/1c-1g", "/api/performance?set=99"} {
		if got := l.status(target); got != 404 {
			t.Errorf("%s: %d", target, got)
		}
	}
}

func TestPerformanceReleaseSelection(t *testing.T) {
	l, _ := perfPagesLab(t)
	for _, tc := range []struct{ release, kernel, href, overall string }{
		{"9.9", "6.18.1-1", "/performance/j314s/10c-16g", "80%"},
		{"6.18.2-1", "6.18.2-1", "/performance/j314s/10c-16g?release=6.18.2-1", "85%"},
	} {
		page := decodeInto[perfPage](t, l.export("/api/performance?release="+tc.release))
		var selected []string
		for _, o := range page.Picker.Releases {
			if o.Selected {
				selected = append(selected, o.Value)
			}
		}
		same(t, "selected Release", selected, []string{tc.kernel})
		if page.Release == nil || page.Release.Kernel != tc.kernel {
			t.Errorf("Release %s: %+v", tc.release, page.Release)
		}
		var figures []string
		for _, f := range page.Families {
			for _, r := range f.Rows {
				if r.Href == tc.href {
					figures = append(figures, r.Overall.Text)
				}
			}
		}
		same(t, tc.href, figures, []string{tc.overall})
	}
}

func TestPerformanceWaitingAndVolunteerRows(t *testing.T) {
	l, _ := perfPagesLab(t)
	p := decodeInto[perfPage](t, l.export("/api/performance?volunteers=false&volunteers=true"))
	if !p.Picker.Volunteers || len(p.Gaps) == 0 || p.Gaps[0].Where != "MacBook Air (M1, 2020) · 8 CPU · 7 GPU" {
		t.Errorf("Volunteer gaps: %+v", p.Gaps)
	}
	rows := map[string]perfConfigRowView{}
	for _, f := range p.Families {
		if f.Name == "M2" && (f.Open || f.Count != "4 Configurations · 0 with runs") {
			t.Errorf("%s: %s, open %v", f.Name, f.Count, f.Open)
		}
		for _, r := range f.Rows {
			rows[r.Board] = r
		}
	}
	hidden := decodeInto[perfPage](t, l.export("/api/performance?volunteers=false&volunteers=false"))
	if hidden.Picker.Volunteers {
		t.Error("Volunteer filter ignored")
	}
	for _, f := range hidden.Families {
		for _, r := range f.Rows {
			if r.VolunteerOnly || r.Board == "j313" && r.Href != "" {
				t.Errorf("hidden Volunteer: %+v", r)
			}
		}
	}
	if r := rows["j274"]; r.Waiting != "Its Macs wait for their macOS result." || r.Href != "/performance/j274/8c-8g" {
		t.Errorf("waiting: %+v", r)
	}
	if r := rows["j293"]; r.Waiting != "No runs yet." || r.Cores != "8 CPU · 8 GPU" || r.LendHref != "/lend" {
		t.Errorf("untested: %+v", r)
	}
	if r := rows["j313"]; !r.VolunteerOnly || len(r.Categories) != 8 || r.Categories[0].Text != "72%" {
		t.Errorf("Air: %+v", r)
	}
	c := decodeInto[perfConfigPage](t, l.export("/api/performance/j313/8c-7g"))
	if !c.VolunteerHeadline {
		t.Error("missing Volunteer headline")
	}
	for _, s := range c.Sections {
		for _, line := range s.Lines {
			if line.Volunteer != nil {
				t.Errorf("duplicate Volunteer line for %s", line.Key)
			}
		}
	}
	l.add(runWith(t, 0.6, "m1-pro-converged", 0), "b")
	m := decodeInto[modelPage](t, l.export("/api/models/j314s"))
	if len(m.Performance) != 1 || m.Performance[0].Href != "/performance/j314s/10c-16g" ||
		m.Performance[0].Overall.Text != "80%" || m.Performance[0].Of != "of macOS 27.2.1 on 6.18.1-1" {
		t.Errorf("model link: %+v", m.Performance)
	}
}
