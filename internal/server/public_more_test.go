package server

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"strings"
	"testing"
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
