package server

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"strings"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/reports"
)

// Kernel gaps, Candidates, Aurora and Benchmarks, translated from the old
// site's tests: gaps_inventory_test.rb, aurora_support_test.rb and
// benchmarks_test.rb whole, and what pages_test.rb, build_identity_test.rb,
// regressions_test.rb and answered_by_default_test.rb ask of these pages.

// working is the golden report with every failing check working, then these outcomes.
func working(t *testing.T, name string, outcomes ...string) doc {
	t.Helper()
	var fixed []string
	for _, check := range goldenDoc(t, name)["checks"].([]any) {
		if at(check.(doc), "classification", "outcome") == "fails" {
			fixed = append(fixed, check.(doc)["id"].(string), "works")
		}
	}
	return goldenWith(t, name, append(fixed, outcomes...)...)
}

func onSet(body doc, set string) doc {
	body["system"].(doc)["candidate_set"] = set
	return body
}

const (
	m2Gen = "m2-pro-max-ultra"
	m1Gen = "m1-pro-max-ultra"
)

func TestAuroraJSONHasTheTablePerChipEachCellsSourcesAndTheCataloguesSources(t *testing.T) {
	l := newPublicLab(t, nil)
	id := l.add(goldenDoc(t, "m2-max-image2"), "verified:a")
	l.add(goldenDoc(t, "m1-pro-converged"), "c")
	text := l.export("/api/v1/aurora.json")
	same(t, "the members", keysInOrder(t, text), []string{"license", "generated_at", "catalogue_version", "method", "sources", "features", "chips", "untested_chips"})
	body := l.exported("/api/v1/aurora.json")
	if at(body, "license", "id") != "CC0-1.0" || body["catalogue_version"] != float64(l.s.catalogue.Version()) {
		t.Error("the licence or the catalogue's version")
	}
	chips := rowsOf(body, "chips")
	if len(chips) != 1 || chips[0]["chip"] != m2Gen {
		t.Fatalf("the chips: %v (the Community M1 run must not count)", len(chips))
	}
	if !contains(strs(body["untested_chips"]), m1Gen) {
		t.Error("the M1 generation is not among the untested")
	}
	m2 := chips[0]
	same(t, "socs", m2["socs"], any([]any{"t6021"}))
	same(t, "aurora_versions", m2["aurora_versions"], any([]any{"7.1.12.aurora2-2"}))
	same(t, "machines and runs", []any{m2["machines"], m2["runs"], m2["name"]}, []any{1.0, 1.0, "M2 Pro/Max/Ultra"})
	gpu := at(m2, "cells", "gpu").(doc)
	same(t, "the gpu cell", []any{gpu["state"], gpu["tester_machines"], at(gpu, "expected", "aurora", "status"), at(gpu, "expected", "asahi", "status"), gpu["reports"]},
		[]any{"works", doc{"works": 1.0}, "asahi", "linux-asahi", []any{labAddress + "/reports/" + id}})
	if at(body, "sources", "asahi", "license") != nil || at(body, "sources", "aurora", "url") != "https://github.com/omacom/linux" {
		t.Error("the catalogue's sources")
	}
	for _, feature := range rowsOf(body, "features") {
		if feature["layer"] == "omarchy" {
			t.Errorf("an Omarchy feature in the table: %v", feature["id"])
		}
	}
}

func strs(value any) []string {
	var out []string
	list, _ := value.([]any)
	for _, item := range list {
		out = append(out, fmt.Sprint(item))
	}
	return out
}

const benchmarkGolden = "benchmarks/m2-max-converged"

// runWith is the golden benchmark run with its scores scaled, optionally on
// another Mac (a corpus golden's machine and system) or in another suite.
func runWith(t *testing.T, factor float64, on string, suite int) doc {
	t.Helper()
	body := goldenDoc(t, benchmarkGolden)
	if on != "" {
		other := goldenDoc(t, on)
		body["machine"], body["system"] = other["machine"], other["system"]
	}
	for _, check := range body["checks"].([]any) {
		score, ok := check.(doc)["score"].(doc)
		if !ok {
			continue
		}
		score["value"] = math.Round(score["value"].(float64) * factor)
		if suite != 0 {
			score["suite"] = suite
		}
	}
	return body
}

func TestTheComparisonAndEveryScoreDownloadUnderCC0(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(goldenDoc(t, benchmarkGolden), "a")
	text := l.export("/api/v1/benchmarks.json")
	same(t, "the members", keysInOrder(t, text), []string{"license", "generated_at", "comparison", "benchmarks"})
	body := l.exported("/api/v1/benchmarks.json")
	if at(body, "license", "id") != "CC0-1.0" {
		t.Error("the licence")
	}
	tool := at(goldenDoc(t, benchmarkGolden), "tool", "version")
	for _, benchmark := range rowsOf(body, "benchmarks") {
		if benchmark["check"] != "benchmark.opengl" {
			continue
		}
		same(t, "the benchmark", []any{benchmark["name"], benchmark["suite"], benchmark["unit"]}, []any{"OpenGL", 1.0, "points"})
		rows := rowsOf(benchmark, "rows")
		if len(rows) != 1 {
			t.Fatalf("%d rows", len(rows))
		}
		want := doc{"model": "MacBook Pro (16-inch, M2 Max, 2023)", "board": "j416c", "soc": "t6021", "chip": "M2 Max",
			"stack": "converged", "version": "4.0.0-alpha", "build": doc{
				"id": "1937418.362376005140001", "label": "1937418.362376005140001", "words": "1937418.362376005140001 (linux-aurora 7.1.12.aurora2-10, omarchy-mac-boot 20260926-1)",
				"commit": "1937418", "stamp": "362376005140001", "linux_aurora": "7.1.12.aurora2-10", "omarchy_mac_boot": "20260926-1",
				"candidate_set": "apple-test-1937418f520b-20260926", "candidate_set_source": "packages",
				"image": doc{"format": "1", "platform": "apple-silicon"}, "tool_version": tool,
			}, "capacity": nil, "score": 2987.0, "low": 2987.0, "high": 2987.0, "machines": 1.0,
			"runs": 1.0, "tools": []any{"glmark2 2023.01"}, "macos": nil, "macos_conditions": nil}
		if !reflect.DeepEqual(rows[0], want) {
			got, _ := json.Marshal(rows[0])
			t.Errorf("the opengl row: %s", got)
		}
	}
	if strings.Contains(text, "key:a") {
		t.Error("benchmarks.json carries a Machine key")
	}
	for _, row := range byColumn(parseCSV(t, l.export("/api/v1/checks.csv"))) {
		if row["check_id"] == "benchmark.vulkan" {
			same(t, "checks.csv's score", []string{row["score"], row["score_unit"], row["score_tool"], row["score_suite"]}, []string{"6124", "points", "vkmark 2025.01", "1"})
		}
	}
	// Two machines that straddle the median: a number with a fraction, as the old site wrote it.
	l.add(runWith(t, 1.1, "", 0), "c")
	if text := l.export("/api/v1/benchmarks.json"); !strings.Contains(text, `"score":3136.5,"low":2987,"high":3286,"machines":2,"runs":2,`) {
		t.Error("the median of two machines")
	}
}

// storageRun is a golden run with a storage score, on the given capacity
// ("" for a report from before capacity was recorded).
func storageRun(t *testing.T, value int, capacity string) doc {
	t.Helper()
	body := runWith(t, 1, "", 0)
	if capacity != "" {
		body["machine"].(doc)["storage"] = capacity
	}
	body["checks"] = append(body["checks"].([]any), doc{"id": "benchmark.storage", "kind": "automatic", "status": "pass", "evidence": []any{fmt.Sprintf("sequential read: %d MB/s", value)},
		"classification": doc{"outcome": "works", "feature": "nvme", "layer": "asahi", "expected": doc{"asahi": "upstream"}},
		"score":          doc{"value": value, "unit": "MBps", "tool": "fio 3.38", "suite": 1}})
	return body
}

// withReference gives the lab a macOS reference for one board.
func (l *publicLab) withReference(board string) {
	reference := reports.NewMacOSReference([]byte(`{"conditions": {"power": "ac", "brightness": "about 50%", "displays": 1}, "macos": {"version": "26.6"}, "captured": "2026-11-01",
		"metrics": {"h264_decode_fps": 900}, "storage": {"1TB": {"read_mbps": 6000}}}`))
	l.s.macOSReference = func(asked string) *reports.MacOSReference {
		if asked == board {
			return reference
		}
		return nil
	}
}

// benchmarkRows are the rows of one benchmark in benchmarks.json, best
// first: its check id and suite, such as "benchmark.storage" and 1.
func (l *publicLab) benchmarkRows(check string, suite float64) []doc {
	l.t.Helper()
	for _, benchmark := range rowsOf(l.exported("/api/v1/benchmarks.json"), "benchmarks") {
		if benchmark["check"] == check && benchmark["suite"] == suite {
			return rowsOf(benchmark, "rows")
		}
	}
	return nil
}

func TestStorageRowsSplitByCapacityAndOtherBenchmarksDoNot(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(storageRun(t, 3000, "1TB"), "a")
	l.add(storageRun(t, 6000, "2TB"), "b")
	var capacities []any
	for _, row := range l.benchmarkRows("benchmark.storage", 1) {
		capacities = append(capacities, row["capacity"])
	}
	same(t, "the capacities, best first", capacities, []any{"2TB", "1TB"})
	if rows := l.benchmarkRows("benchmark.opengl", 1); len(rows) != 1 || rows[0]["capacity"] != nil {
		t.Errorf("another benchmark splits by capacity: %v", rows)
	}

	// A report without a capacity is accepted, its row with none.
	l = newPublicLab(t, nil)
	l.add(storageRun(t, 3000, ""), "a")
	if rows := l.benchmarkRows("benchmark.storage", 1); len(rows) != 1 || rows[0]["capacity"] != nil {
		t.Errorf("a storage score without a capacity: %v", rows)
	}
}

func TestTheMacOSColumnShowsTheSameBoardsNumberWithItsConditions(t *testing.T) {
	l := newPublicLab(t, nil)
	l.withReference("j416c")
	l.add(storageRun(t, 3000, "1TB"), "a")
	l.add(storageRun(t, 6000, "2TB"), "b")
	const conditions = "macOS 26.6, on AC, brightness about 50%, 1 display, 2026-11-01"
	if rows := l.benchmarkRows("benchmark.h264-decode", 1); len(rows) != 1 || rows[0]["macos"] != 900.0 || rows[0]["macos_conditions"] != conditions {
		t.Errorf("the decode row's macOS number: %v", rows)
	}
	// Storage has macOS only at the same capacity.
	rows := l.benchmarkRows("benchmark.storage", 1)
	if len(rows) != 2 {
		t.Fatalf("storage rows: %d", len(rows))
	}
	same(t, "the 1TB row", []any{rows[1]["capacity"], rows[1]["macos"], rows[1]["macos_conditions"]}, []any{"1TB", 6000.0, conditions})
	if rows[0]["macos"] != nil {
		t.Errorf("the 2TB row has a macOS number: %v", rows[0])
	}
	// GL has no macOS counterpart.
	if rows := l.benchmarkRows("benchmark.opengl", 1); len(rows) != 1 || rows[0]["macos"] != nil {
		t.Errorf("a macOS number where macOS has no counterpart: %v", rows)
	}

	// A board with no reference has none.
	l = newPublicLab(t, nil)
	l.add(goldenDoc(t, benchmarkGolden), "a")
	if rows := l.benchmarkRows("benchmark.h264-decode", 1); len(rows) != 1 || rows[0]["macos"] != nil {
		t.Errorf("a board with no reference: %v", rows)
	}
}

func TestEachBenchmarkComparesMacsBestFirstEachMachineCountedOnceWithItsLatestScore(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(runWith(t, 0.5, "", 0), "a") // an older run on the same M2: replaced by the next
	l.add(goldenDoc(t, benchmarkGolden), "a")
	l.add(runWith(t, 1.1, "", 0), "c") // a second M2 Max
	l.add(runWith(t, 0.6, "m1-pro-converged", 0), "b")
	rows := l.benchmarkRows("benchmark.opengl", 1)
	var boards []any
	for _, row := range rows {
		boards = append(boards, row["board"])
	}
	same(t, "the boards, best first", boards, []any{"j416c", "j314s"})
	// The M2's two machines: 2987 and 3286 (the median is between them); the older 1494 run doesn't count.
	if len(rows) != 2 {
		return
	}
	m2, m1 := rows[0], rows[1]
	same(t, "the M2's row", []any{m2["score"], m2["low"], m2["high"], m2["machines"], m2["runs"]}, []any{3136.5, 2987.0, 3286.0, 2.0, 3.0})
	if m1["score"] != 1792.0 || at(m1, "build", "id") != "99ace40.361571887310001" {
		t.Errorf("the M1's row: %v", m1)
	}

	// Scores from another suite are never compared with these.
	l = newPublicLab(t, nil)
	l.add(goldenDoc(t, benchmarkGolden), "a")
	l.add(runWith(t, 2.0, "", 2), "b")
	one, two := l.benchmarkRows("benchmark.opengl", 1), l.benchmarkRows("benchmark.opengl", 2)
	if len(one) != 1 || len(two) != 1 || one[0]["score"] != 2987.0 || two[0]["score"] != 5974.0 {
		t.Errorf("two suites are compared with each other: %v, %v", one, two)
	}
}

func TestRunsWithoutScoresAndHiddenReportsAddNothing(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(goldenDoc(t, "m2-max-converged"), "a") // its benchmarks were skipped
	l.hideReport(l.add(goldenDoc(t, benchmarkGolden), "b"))
	if got := rowsOf(l.exported("/api/v1/benchmarks.json"), "benchmarks"); len(got) != 0 {
		t.Errorf("a run without scores or a hidden report added a score: %v", got)
	}
}

func TestRunAndModelScores(t *testing.T) {
	l := newPublicLab(t, nil)
	with := l.add(storageRun(t, 3000, "1TB"), "a")
	id := l.add(runWith(t, 0.6, "m1-pro-converged", 0), "b")
	report := func(id string) reportPage { return decodeInto[reportPage](t, l.export("/api/results/reports/"+id)) }
	if report(with).Storage != "1TB" || report(id).Storage != "" {
		t.Error("wrong storage on report")
	}
	score := reportCheckByID(t, report(id), "benchmark.opengl").Score
	if score == nil || *score != (scoreView{"1,792", "points", "glmark2 2023.01", "1", "/models/j314s#benchmarks"}) {
		t.Errorf("score: %+v", score)
	}
	// The storage run adds a fifth score. The original benchmark run has four.
	scored := newPublicLab(t, nil)
	scored.add(goldenDoc(t, benchmarkGolden), "a")
	m2 := decodeInto[modelPage](t, scored.export("/api/models/j416c"))
	same(t, "M2 scores", len(m2.Scores), 4)
	empty := newPublicLab(t, nil)
	empty.add(goldenDoc(t, "m2-max-image2"), "a")
	same(t, "M2 without scores", len(decodeInto[modelPage](t, empty.export("/api/models/j416c")).Scores), 0)
	m := decodeInto[modelPage](t, l.export("/api/models/j314s"))
	if len(m.Scores) != 4 || m.Scores[0].Score != "1,792" || m.Scores[0].Share != "60.0" || m.Scores[0].ScoreHref != "/reports/"+id {
		t.Errorf("model scores: %+v", m.Scores)
	}
}

func TestBoardScoresListsAllContributingKernelsWhenMixed(t *testing.T) {
	l := newPublicLab(t, nil)
	first := goldenDoc(t, benchmarkGolden)
	delete(first["system"].(doc), "image")
	first["machine"].(doc)["kernel"] = "7.1.0-1-ARCH"
	for _, raw := range first["checks"].([]any) {
		c := raw.(doc)
		if c["id"] == "benchmark.opengl" {
			c["score"].(doc)["value"] = 100
		}
	}
	l.add(first, "a")

	second := goldenDoc(t, benchmarkGolden)
	delete(second["system"].(doc), "image")
	second["machine"].(doc)["kernel"] = "7.3.0-1-ARCH"
	for _, raw := range second["checks"].([]any) {
		c := raw.(doc)
		if c["id"] == "benchmark.opengl" {
			c["score"].(doc)["value"] = 300
		}
	}
	l.add(second, "b")

	m := decodeInto[modelPage](t, l.export("/api/models/j416c"))
	var found *scoreRowView
	for i := range m.Scores {
		if m.Scores[i].Benchmark == "opengl-suite-1" {
			found = &m.Scores[i]
			break
		}
	}
	if found == nil {
		t.Fatalf("missing opengl score: %+v", m.Scores)
	}
	if found.Score != "200" || found.Machines != 2 {
		t.Fatalf("expected combined median 200 across 2 machines, got %+v", *found)
	}
	if !strings.Contains(found.Label, "7.3.0-1-ARCH") || !strings.Contains(found.Label, "7.1.0-1-ARCH") {
		t.Errorf("mixed-kernel score label %q should name both kernels", found.Label)
	}
}

func TestAuroraCountsLatestVerifiedResultPerMachine(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(goldenDoc(t, "m1-pro-mx-mac"), "verified:c")
	fail := []string{"gpu.driver", "fails", "gpu.vulkan", "fails"}
	l.add(goldenWith(t, "m2-max-image2", fail...), "verified:a")
	l.add(goldenDoc(t, "m2-max-image2"), "verified:a")
	l.add(goldenDoc(t, "m2-max-converged"), "verified:b")
	check := func(n float64, state string) {
		t.Helper()
		chips := rowsOf(l.exported("/api/v1/aurora.json"), "chips")
		if len(chips) != 1 {
			t.Fatalf("got %d chips including a non-Aurora run", len(chips))
		}
		c := chips[0]
		same(t, "Verified GPU results", []any{c["chip"], c["machines"], c["runs"], at(c, "cells", "gpu", "state")}, []any{m2Gen, 2.0, n, state})
	}
	check(3, "works")
	l.add(goldenWith(t, "m2-max-converged", fail...), "verified:b")
	check(4, "partial")
}

func TestCandidateVerdictsCountOnlyVerifiedResults(t *testing.T) {
	l := newPublicLab(t, nil)
	verdict := func(set, state, words string) candidatePage {
		t.Helper()
		c := decodeInto[candidatePage](t, l.export("/api/candidates/"+set))
		list := decodeInto[candidatesPage](t, l.export("/api/candidates"))
		if c.Verdict != state || c.Words != words || len(list.Sets) == 0 || list.Sets[0].Name != set || list.Sets[0].Verdict != state || list.Sets[0].Words != words {
			t.Errorf("%s: %s %q, list %+v", set, c.Verdict, c.Words, list.Sets)
		}
		return c
	}
	id := l.add(onSet(working(t, "m2-max-image2"), "edge-1"), "a")
	if c := verdict("edge-1", "waiting", "Waiting"); c.Tested || len(c.Matrix.Groups) != 0 || len(c.Reports) != 1 ||
		c.Reports[0].PublicID != id {
		t.Error("Community run counted in candidate matrix")
	}
	if p := decodeInto[reportPage](t, l.export("/api/results/reports/"+id)); p.CandidateHref != "/candidates/edge-1" {
		t.Errorf("set link: %q", p.CandidateHref)
	}
	l.add(onSet(working(t, "m2-max-image2"), "edge-1"), "verified:t")
	if p := verdict("edge-1", "ready", "Passing: Verified runs on 1 model, nothing failing"); !p.Tested ||
		len(p.Matrix.Groups) != 1 || p.Matrix.Groups[0].Row.Board != "j416c" || len(p.Reports) != 2 {
		t.Error("missing Verified M2 candidate result")
	}
	l.add(onSet(working(t, "m1-pro-converged"), "edge-1"), "verified:u")
	verdict("edge-1", "ready", "Passing: Verified runs on 2 models, nothing failing")
	l.add(working(t, "m2-max-image2"), "verified:t")
	fail := []string{"gpu.driver", "fails", "gpu.vulkan", "fails"}
	l.add(onSet(working(t, "m2-max-image2", fail...), "edge-2"), "verified:t")
	c := verdict("edge-2", "blocked", "Failing: 1 failure, 1 regression")
	if len(c.Failures) != 1 || c.Failures[0].State != "regression" || c.Failures[0].FeatureName != "GPU" {
		t.Errorf("failures: %+v", c.Failures)
	}
	l.add(onSet(working(t, "m1-pro-mx-mac", fail...), "edge-3"), "verified:u")
	verdict("edge-3", "blocked", "Failing: 1 failure, 0 regressions")
	body := onSet(goldenDoc(t, "m2-max-image2"), "edge-4")
	for _, check := range body["checks"].([]any) {
		check.(doc)["answered_by_default"] = true
	}
	l.add(body, "verified:a")
	verdict("edge-4", "waiting", "Waiting")
}

func TestPackageMatchesDoNotCountAsNamedRuns(t *testing.T) {
	l := newPublicLab(t, nil)
	l.production()
	const set = "apple-test-0052582276d9-20260927"
	list := decodeInto[candidatesPage](t, l.export("/api/candidates"))
	matches, runtimes, unknown := 0, 0, 0
	for _, b := range list.Builds {
		if b.BuildID == m3Build && b.Set == "" && b.SetSource == "" {
			unknown++
		}
		if b.BuildID == m1AirBuild && b.Set == set && b.SetSource == "packages" {
			matches++
		}
		if b.BuildID == "1937418.362376005140001" {
			runtimes++
		}
	}
	if len(list.Sets) != 0 || matches != 1 || unknown != 1 || runtimes != 3 || l.status("/api/candidates/"+set) != 404 {
		t.Errorf("builds: %+v", list.Builds)
	}
	for _, entry := range productionReports(t) {
		if at(entry.Report, "machine", "board") == "j313" {
			delete(entry.Report, "signature")
			named := l.add(onSet(entry.Report, set), "verified:t")
			c := decodeInto[candidatePage](t, l.export("/api/candidates/"+set))
			if len(c.Matched) != 4 || len(c.Reports) != 1 || c.Reports[0].PublicID != named || c.Runs != "1 run" ||
				c.VerifiedRuns != "1 Verified run" {
				t.Errorf("matched %d, named %d, %s", len(c.Matched), len(c.Reports), c.VerifiedRuns)
			}
			for _, m := range c.Matched {
				if m.PublicID == named {
					t.Error("named run among package matches")
				}
			}
			l.hideReport(named)
			same(t, "hidden candidate", l.status("/api/candidates/"+set), 404)
			return
		}
	}
	t.Fatal("missing Air fixture")
}

func TestGapInventoryAndReportedOutcomes(t *testing.T) {
	l := newPublicLab(t, nil)
	with := goldenWith(t, "m2-max-image2", "input.ambient-light", "not-in-aurora", "display.outputs", "not-in-asahi", "power.battery", "unknown-hardware")
	inventory := with["inventory"].(doc)
	inventory["unclaimed"] = append(inventory["unclaimed"].([]any), doc{"compatible": "apple,t6020-mystery", "count": 1, "outcome": "unknown-hardware"})
	l.add(with, "a")
	l.add(goldenDoc(t, "m2-max-image2"), "b")
	l.add(goldenDoc(t, "m1-pro-mx-mac"), "c")
	page := decodeInto[gapsPage](t, l.export("/api/gaps"))
	var hardware []string
	for _, u := range page.Unclaimed {
		hardware = append(hardware, u.Compatible)
	}
	same(t, "unknown first", hardware, []string{"apple,t6020-mystery", "apple,t6000-dpaudio", "apple,t6020-avd", "apple,t6020-dpaudio"})
	if len(page.Unclaimed) != 4 {
		return
	}
	dp := page.Unclaimed[3]
	if dp.Outcome != "not-in-asahi" || dp.FeatureHref != "/features/dp-audio" || dp.Machines != 2 || dp.Chips != "M2 Max (t6021)" || page.Unclaimed[1].Machines != 1 || len(page.Unclaimed[2].Runs.Links) != 2 {
		t.Errorf("hardware: %+v", page.Unclaimed)
	}
	counts := map[string]int{}
	for _, group := range page.Reported {
		for _, g := range group.Gaps {
			counts[g.Outcome+"/"+g.Feature]++
		}
	}
	same(t, "reported gaps", counts, map[string]int{"not-in-aurora/aop": 1, "not-in-asahi/main-display": 1, "unknown-hardware/battery-info": 1, "not-in-aurora/hardware-drivers": 2})
}

func TestAuroraRowsLinkVerifiedSources(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(goldenDoc(t, "m1-pro-mx-mac"), "verified:b")
	id := l.add(goldenDoc(t, "m2-max-image2"), "verified:a")
	p := decodeInto[auroraPage](t, l.export("/api/aurora"))
	if p.Empty || len(p.Chips) != 1 || !strings.Contains(p.Untested, "M1 Pro/Max/Ultra") {
		t.Fatalf("Aurora: %d chips, untested %q", len(p.Chips), p.Untested)
	}
	chip := p.Chips[0]
	if chip.Name != "M2 Pro/Max/Ultra" ||
		!strings.Contains(chip.Line, "1 Verified machine, 1 run: MacBook Pro (16-inch, M2 Max, 2023)") ||
		!strings.Contains(chip.Line, "Aurora 7.1.12.aurora2-2") {
		t.Errorf("M2: %s %s", chip.Name, chip.Line)
	}
	rows := map[string]auroraRowView{}
	for _, r := range chip.Rows {
		rows[r.Feature] = r
	}
	if rows["aop"].Feature == "" || rows["first-boot-hardware-setup"].Feature != "" {
		t.Error("expected kernel features only")
	}
	gpu := rows["gpu"]
	if gpu.State != "works" || gpu.Aurora.Words != "asahi" || len(gpu.Runs.Links) != 1 ||
		gpu.Runs.Links[0].Href != "/reports/"+id || !strings.Contains(gpu.Versions, "7.1.12.aurora2-2") {
		t.Errorf("GPU: %+v", gpu)
	}
}
