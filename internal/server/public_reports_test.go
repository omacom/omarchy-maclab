package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/reports"
)

// The reports list, a report's page and the exports, translated from the
// old site's tests: what pages_test.rb, build_identity_test.rb,
// filters_test.rb, regressions_test.rb and answered_by_default_test.rb ask
// of them, and exports_test.rb and report_inventory_test.rb whole.

type produced struct {
	ID         string `json:"id"`
	UploadedAt string `json:"uploaded_at"`
	Report     doc    `json:"report"`
}

func productionReports(t *testing.T) []produced {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "schema", "golden", "production", "reports.json"))
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Reports []produced `json:"reports"`
	}
	if err := json.Unmarshal(data, &file); err != nil {
		t.Fatal(err)
	}
	return file.Reports
}

// idsWhere are the production reports' ids a test picks, sorted.
func idsWhere(list []produced, pick func(report doc, entry produced) bool) []string {
	ids := []string{}
	for _, entry := range list {
		if pick(entry.Report, entry) {
			ids = append(ids, entry.ID)
		}
	}
	sort.Strings(ids)
	return ids
}

func at(body doc, path ...string) any {
	var value any = body
	for _, key := range path {
		object, _ := value.(doc)
		value = object[key]
	}
	return value
}

func sorted(list []string) []string {
	out := append([]string{}, list...)
	sort.Strings(out)
	return out
}

func (l *publicLab) get(target string) (int, string, http.Header) {
	l.t.Helper()
	w := l.do("GET", target, "")
	return w.Code, w.Body.String(), w.Header()
}

// export is an export's body; it must be there.
func (l *publicLab) export(target string) string {
	l.t.Helper()
	code, body, _ := l.get(target)
	if code != http.StatusOK {
		l.t.Fatalf("GET %s: %d %s", target, code, body)
	}
	return body
}

func (l *publicLab) exported(target string) doc {
	l.t.Helper()
	var body doc
	if err := json.Unmarshal([]byte(l.export(target)), &body); err != nil {
		l.t.Fatalf("GET %s: %v", target, err)
	}
	return body
}

var reCSVField = regexp.MustCompile(`"((?:[^"]|"")*)"`)

// parseCSV reads an export's rows: every field quoted, quotes doubled, CRLF ends.
func parseCSV(t *testing.T, text string) [][]string {
	t.Helper()
	var rows [][]string
	if !strings.HasSuffix(text, "\r\n") {
		t.Fatalf("the CSV does not end its last line: %q", text[max(0, len(text)-40):])
	}
	for _, line := range strings.Split(strings.TrimSuffix(text, "\r\n"), "\r\n") {
		var row []string
		for _, field := range reCSVField.FindAllStringSubmatch(line, -1) {
			row = append(row, strings.ReplaceAll(field[1], `""`, `"`))
		}
		rows = append(rows, row)
	}
	return rows
}

// byColumn are a CSV's rows, each by its column names.
func byColumn(rows [][]string) []map[string]string {
	var out []map[string]string
	for _, row := range rows[1:] {
		entry := map[string]string{}
		for i, name := range rows[0] {
			entry[name] = row[i]
		}
		out = append(out, entry)
	}
	return out
}

func column(rows [][]string, name string) []string {
	var out []string
	for _, row := range byColumn(rows) {
		out = append(out, row[name])
	}
	return out
}

func uniqSorted(list []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, item := range list {
		if !seen[item] {
			seen[item] = true
			out = append(out, item)
		}
	}
	sort.Strings(out)
	return out
}

func rowsOf(body doc, key string) []doc {
	var out []doc
	list, _ := body[key].([]any)
	for _, item := range list {
		out = append(out, item.(doc))
	}
	return out
}

func keysInOrder(t *testing.T, text string) []string {
	t.Helper()
	value, err := reports.Parse([]byte(text))
	if err != nil {
		t.Fatal(err)
	}
	return value.(*reports.Object).Keys()
}

// listed are the reports list's rows under a query, as public ids, in the page's order.
func (l *publicLab) listed(query string) ([]string, filterBarView) {
	_, body, _ := l.get("/api/results/reports" + query)
	var page reportsPage
	decodeAnswer(l.t, body, &page)
	ids := []string{}
	for _, r := range page.Reports {
		ids = append(ids, r.PublicID)
	}
	return ids, page.Bar
}
func kernels(bar filterBarView) (values []string, selected string) {
	for _, s := range bar.Selects {
		if s.Key == "kernel" {
			for _, opt := range s.Options {
				if opt.Value != "" {
					values = append(values, opt.Value)
				}
				if opt.Selected {
					selected = opt.Value
				}
			}
		}
	}
	return
}

func same(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s:\n  got  %v\n  want %v", what, got, want)
	}
}

func (l *publicLab) hideReport(id string) {
	l.t.Helper()
	l.exec(`UPDATE reports SET hidden_at = ? WHERE public_id = ?`, time.Now().UnixMicro(), id)
}

func TestTheKernelFilterNarrowsPagesAndExportsAndKeepsUnknownChoices(t *testing.T) {
	l := newPublicLab(t, nil)
	l.production()
	all := productionReports(t)
	expected := idsWhere(all, func(r doc, _ produced) bool { return at(r, "machine", "kernel") == newKernel })
	ids, page := l.listed("?kernel=" + newKernel)
	same(t, "the list", sorted(ids), expected)
	if _, selected := kernels(page); selected != newKernel || len(page.Chips) != 1 {
		t.Error("the picked kernel is not shown")
	}
	_, matrix, _ := l.get("/api/matrix?group=build&kernel=" + newKernel)
	var m struct{ Bar filterBarView }
	decodeAnswer(t, matrix, &m)
	same(t, "filtered matrix", m.Bar.Count, len(expected))
	body := l.exported("/api/v1/reports.json?kernel=" + newKernel)
	same(t, "reports.json's filters", body["filters"], any(doc{"kernel": newKernel}))
	var got []string
	for _, report := range rowsOf(body, "reports") {
		got = append(got, report["id"].(string))
	}
	same(t, "reports.json", sorted(got), expected)
	same(t, "checks.csv", uniqSorted(column(parseCSV(t, l.export("/api/v1/checks.csv?kernel="+newKernel)), "report_id")), expected)
	same(t, "matrix.json's runs", l.exported("/api/v1/matrix.json?kernel=" + newKernel)["runs"], any(float64(len(expected))))
	ids, page = l.listed("?kernel=unknown-kernel")
	if _, selected := kernels(page); len(ids) != 0 || selected != "unknown-kernel" {
		t.Error("an unknown kernel is not kept as picked")
	}

	// Kernel choices sort version numbers naturally.
	other := productionReports(t)[0].Report
	delete(other, "signature")
	other["machine"].(doc)["kernel"] = "7.1.12-2-100-ARCH"
	added := l.add(other, "z")
	_, page = l.listed("")
	choices, _ := kernels(page)
	index := func(kernel string) int {
		for i, choice := range choices {
			if choice == kernel {
				return i
			}
		}
		return -1
	}
	if choices[0] != "7.1.12-2-100-ARCH" || index("7.1.12-2-11-ARCH") > index("7.1.12-2-10-ARCH") {
		t.Errorf("the kernels: %v", choices)
	}
	ids, _ = l.listed("?kernel=7.1.12-2-100-ARCH")
	same(t, "the new kernel", ids, []string{added})
}

func TestReportsJSONHasEveryReportAsUploadedUnderCC0(t *testing.T) {
	l := newPublicLab(t, nil)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	m1 := l.add(goldenDoc(t, "m1-pro-mx-mac"), "b")
	code, text, header := l.get("/api/v1/reports.json")
	if code != 200 || !strings.HasPrefix(header.Get("Content-Type"), "application/json") || header.Get("Set-Cookie") != "" {
		t.Fatalf("%d %s", code, header.Get("Content-Type"))
	}
	var body doc
	if err := json.Unmarshal([]byte(text), &body); err != nil {
		t.Fatal(err)
	}
	same(t, "the members", keysInOrder(t, text), []string{"license", "generated_at", "catalogue_version", "reports"})
	if at(body, "license", "id") != "CC0-1.0" {
		t.Error("the licence")
	}
	if _, err := time.Parse("2006-01-02T15:04:05Z", body["generated_at"].(string)); err != nil {
		t.Errorf("generated_at: %v", err)
	}
	list := rowsOf(body, "reports")
	same(t, "the ids, oldest first", []string{list[0]["id"].(string), list[1]["id"].(string)}, []string{m2, m1})
	same(t, "the report as uploaded", list[0]["report"], any(goldenDoc(t, "m2-max-image2")))
	same(t, "its link", list[0]["url"], any(labAddress+"/reports/"+m2))
	same(t, "its upload time", list[0]["uploaded_at"], any("2026-10-04T12:00:00Z"))
	for _, secret := range []string{"key:a", "SSH SIGNATURE", "deletion", "digest", "machine_id", "ssh-ed25519"} {
		if strings.Contains(text, secret) {
			t.Errorf("reports.json carries %q", secret)
		}
	}
	// The bare path answers the same, as the old site's did.
	if again := l.exported("/api/v1/reports"); len(rowsOf(again, "reports")) != 2 {
		t.Error("/api/v1/reports does not answer the JSON export")
	}

	// The filters, and without any the export is unchanged.
	filtered := l.export("/api/v1/reports.json?gen=m1&tool=0.2.0&bogus=1")
	same(t, "the members with a filter", keysInOrder(t, filtered), []string{"license", "generated_at", "catalogue_version", "filters", "reports"})
}

func TestReportsCSVHasOneRowPerReport(t *testing.T) {
	l := newPublicLab(t, nil)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	l.add(goldenDoc(t, "m1-pro-mx-mac"), "b")
	code, text, header := l.get("/api/v1/reports.csv")
	if code != 200 || header.Get("Content-Type") != "text/csv; charset=utf-8" || !strings.Contains(header.Get("Content-Disposition"), "attachment") {
		t.Fatalf("%d %q %q", code, header.Get("Content-Type"), header.Get("Content-Disposition"))
	}
	rows := parseCSV(t, text)
	same(t, "the header", rows[0], reports.ReportColumns)
	if len(rows) != 3 {
		t.Fatalf("%d rows", len(rows))
	}
	row := byColumn(rows)[0]
	for name, want := range map[string]string{"id": m2, "board": "j416c", "stack": "converged", "omarchy_version": "4.0.0-alpha", "checks": "89",
		"pass": "37", "fail": "4", "skip": "48", "encryption": "on", "url": labAddress + "/reports/" + m2, "schema_version": "1", "expected_gaps": "2"} {
		if row[name] != want {
			t.Errorf("%s is %q, want %q", name, row[name], want)
		}
	}

	// Uploaded text that looks like a spreadsheet formula is exported as text.
	formula := goldenDoc(t, "m2-max-image2")
	formula["machine"].(doc)["kernel"] = `=HYPERLINK("http://example.com")`
	l.add(formula, "c")
	if !strings.Contains(l.export("/api/v1/reports.csv"), `"'=HYPERLINK(""http://example.com"")"`) {
		t.Error("a formula is exported as a formula")
	}
}

func TestChecksCSVHasOneRowPerCheckResult(t *testing.T) {
	l := newPublicLab(t, nil)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	l.add(goldenDoc(t, "m1-pro-mx-mac"), "b")
	rows := parseCSV(t, l.export("/api/v1/checks.csv"))
	same(t, "the header", rows[0], reports.CheckColumns)
	want := 1 + len(goldenDoc(t, "m2-max-image2")["checks"].([]any)) + len(goldenDoc(t, "m1-pro-mx-mac")["checks"].([]any))
	if len(rows) != want {
		t.Errorf("%d rows, want %d", len(rows), want)
	}
	for _, row := range byColumn(rows) {
		if row["report_id"] == m2 && row["status"] == "fail" {
			for name, want := range map[string]string{"check_id": "setup.first-boot-hardware", "outcome": "fails", "feature": "first-boot-hardware-setup",
				"layer": "omarchy", "expected_aurora": "supported", "expected_omarchy": "supported", "expected_asahi": "", "kind": "automatic",
				"answered_by_default": "false", "build": "99ace40.361571887310001", "uploaded_at": "2026-10-04T12:00:00Z"} {
				if row[name] != want {
					t.Errorf("%s is %q, want %q", name, row[name], want)
				}
			}
			break
		}
	}
	if code, _, header := l.get("/api/v1/checks"); code != 200 || header.Get("Content-Type") != "text/csv; charset=utf-8" {
		t.Errorf("/api/v1/checks: %d %s", code, header.Get("Content-Type"))
	}
}

func TestChecksCSVSaysWhichAnswersWereTheDefault(t *testing.T) {
	l := newPublicLab(t, nil)
	byDefault := goldenWith(t, "m2-max-image2", "input.trackpad-gestures", "works")
	checkOf(t, byDefault, "input.trackpad-gestures")["answered_by_default"] = true
	l.add(byDefault, "a")
	l.add(goldenDoc(t, "m2-max-image2"), "b")
	var answers []string
	for _, row := range byColumn(parseCSV(t, l.export("/api/v1/checks.csv"))) {
		if row["check_id"] == "input.trackpad-gestures" {
			answers = append(answers, row["answered_by_default"])
		}
	}
	same(t, "answered_by_default", sorted(answers), []string{"false", "true"})
}

func TestMatrixJSONHasEachCellsStateAndPerMachineAgreement(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(goldenDoc(t, "m2-max-image2"), "a")
	l.add(goldenDoc(t, "m1-pro-mx-mac"), "b")
	l.add(goldenDoc(t, "m2-max-image2"), "c")
	text := l.export("/api/v1/matrix.json")
	same(t, "the members", keysInOrder(t, text), []string{"license", "generated_at", "catalogue_version", "agreement", "features", "rows"})
	body := l.exported("/api/v1/matrix.json")
	if at(body, "license", "id") != "CC0-1.0" {
		t.Error("the licence")
	}
	for _, row := range rowsOf(body, "rows") {
		switch row["board"] {
		case "j416c":
			same(t, "the M2's gpu", at(row, "cells", "gpu"), any(doc{"state": "works", "tentative": "works", "machines": doc{"works": 2.0}, "tester_machines": doc{}}))
		case "j314s":
			same(t, "the M1's vendor firmware", at(row, "cells", "vendor-firmware"), any(doc{"state": nil, "tentative": "fails", "machines": doc{"fails": 1.0}, "tester_machines": doc{}}))
		}
	}
	if len(rowsOf(body, "rows")) != 2 {
		t.Errorf("%d rows", len(rowsOf(body, "rows")))
	}
	if again := l.exported("/api/v1/matrix"); len(rowsOf(again, "rows")) != 2 {
		t.Error("/api/v1/matrix does not answer the export")
	}
}

func TestHiddenAndDeletedReportsAreLeftOutOfEveryExport(t *testing.T) {
	l := newPublicLab(t, nil)
	m2 := l.add(goldenDoc(t, "m2-max-image2"), "a")
	m1 := l.add(goldenDoc(t, "m1-pro-mx-mac"), "b")
	l.hideReport(m1)
	l.exec(`DELETE FROM reports WHERE public_id = ?`, m2)
	if got := rowsOf(l.exported("/api/v1/reports.json"), "reports"); len(got) != 0 {
		t.Errorf("reports.json: %d reports", len(got))
	}
	if got := parseCSV(t, l.export("/api/v1/reports.csv")); len(got) != 1 {
		t.Errorf("reports.csv: %d rows", len(got))
	}
	if got := parseCSV(t, l.export("/api/v1/checks.csv")); len(got) != 1 {
		t.Errorf("checks.csv: %d rows", len(got))
	}
	if got := rowsOf(l.exported("/api/v1/matrix.json"), "rows"); len(got) != 0 {
		t.Errorf("matrix.json: %d rows", len(got))
	}
	if got := rowsOf(l.exported("/api/v1/benchmarks.json"), "benchmarks"); len(got) != 0 {
		t.Errorf("benchmarks.json: %d benchmarks", len(got))
	}
	if got := rowsOf(l.exported("/api/v1/aurora.json"), "chips"); len(got) != 0 {
		t.Errorf("aurora.json: %d chips", len(got))
	}
}

func TestTheExportsCarryTheBuildOfEveryReport(t *testing.T) {
	l := newPublicLab(t, nil)
	l.production()
	exportedBy := map[string]doc{}
	for _, entry := range rowsOf(l.exported("/api/v1/reports.json"), "reports") {
		exportedBy[entry["id"].(string)] = entry
	}
	m3 := exportedBy[m3ID]["build"].(doc)
	same(t, "the M3's build", m3, doc{"id": m3Build, "label": m3Build, "words": m3Words, "commit": "f60e1ba", "stamp": "2026092602", "linux_aurora": "7.1.12.aurora2-11",
		"omarchy_mac_boot": "20260926-1", "tool_version": "0.1.8"})
	same(t, "a matched set", at(exportedBy["q8avqMwJH59VSjxM5TxAyF38"], "build", "candidate_set"), any("apple-test-0052582276d9-20260927"))
	for _, entry := range productionReports(t) {
		if entry.ID == m3ID {
			delete(entry.Report, "signature")
			same(t, "the M3's report", exportedBy[m3ID]["report"], any(entry.Report))
		}
	}
	for _, row := range byColumn(parseCSV(t, l.export("/api/v1/reports.csv"))) {
		if row["id"] != m3ID {
			continue
		}
		same(t, "reports.csv's build", []string{row["build"], row["build_commit"], row["build_stamp"], row["linux_aurora"], row["omarchy_mac_boot"], row["build_candidate_set"], row["build_words"]},
			[]string{m3Build, "f60e1ba", "2026092602", "7.1.12.aurora2-11", "20260926-1", "", m3Words})
		if gaps, _ := strconv.Atoi(row["expected_gaps"]); gaps < 4 {
			t.Errorf("expected_gaps %q", row["expected_gaps"])
		}
	}
	var builds []string
	for _, row := range byColumn(parseCSV(t, l.export("/api/v1/checks.csv"))) {
		if row["report_id"] == m3ID {
			builds = append(builds, row["build"])
		}
	}
	same(t, "checks.csv's build", uniqSorted(builds), []string{m3Build})
	for _, row := range rowsOf(l.exported("/api/v1/matrix.json"), "rows") {
		if row["board"] == "j613" {
			same(t, "matrix.json's row", []any{row["version"], at(row, "build", "id")}, []any{"4.0.0-alpha", m3Build})
		}
	}
}

func TestTheReportsExportsTakeTheFilters(t *testing.T) {
	l := newPublicLab(t, nil)
	l.production()
	all := productionReports(t)
	if got := rowsOf(l.exported("/api/v1/reports.json"), "reports"); len(got) != len(all) {
		t.Errorf("%d reports", len(got))
	}
	body := l.exported("/api/v1/reports.json?gen=m1&tool=0.1.8")
	same(t, "the filters", body["filters"], any(doc{"gen": "m1", "tool": "0.1.8"}))
	var ids []string
	for _, report := range rowsOf(body, "reports") {
		ids = append(ids, report["id"].(string))
	}
	same(t, "the filtered reports", sorted(ids), idsWhere(all, func(r doc, _ produced) bool {
		return strings.HasPrefix(at(r, "machine", "chip").(string), "M1") && at(r, "tool", "version") == "0.1.8"
	}))
	rows := parseCSV(t, l.export("/api/v1/reports.csv?chip=M2+Max&from=2026-09-27"))
	same(t, "the header", rows[0], reports.ReportColumns)
	same(t, "the filtered rows", sorted(column(rows, "id")), idsWhere(all, func(r doc, e produced) bool {
		return at(r, "machine", "chip") == "M2 Max" && e.UploadedAt >= "2026-09-27"
	}))
	var m3 doc
	for _, entry := range all {
		if entry.ID == m3ID {
			m3 = entry.Report
		}
	}
	counted := 0
	for _, check := range m3["checks"].([]any) {
		if check.(doc)["answered_by_default"] != true {
			counted++
		}
	}
	rows = parseCSV(t, l.export("/api/v1/reports.csv?model=j613&confirmed=1"))
	if len(rows) != 2 || byColumn(rows)[0]["checks"] != fmt.Sprint(counted) {
		t.Errorf("confirmed only: %d rows, checks %q, want %d", len(rows), byColumn(rows)[0]["checks"], counted)
	}
}

func TestChecksCSVTakesTheRunFiltersAndTheResultFilters(t *testing.T) {
	l := newPublicLab(t, nil)
	l.production()
	rowsFor := func(query string) [][]string { return parseCSV(t, l.export("/api/v1/checks.csv"+query))[1:] }
	index := func(name string) int {
		for i, column := range reports.CheckColumns {
			if column == name {
				return i
			}
		}
		t.Fatalf("no column %s", name)
		return -1
	}
	pick := func(rows [][]string, keep func([]string) bool) [][]string {
		var out [][]string
		for _, row := range rows {
			if keep(row) {
				out = append(out, row)
			}
		}
		return out
	}
	all := rowsFor("")
	m3 := rowsFor("?model=j613")
	same(t, "model", m3, pick(all, func(row []string) bool { return row[index("board")] == "j613" }))
	same(t, "layer", rowsFor("?model=j613&layer=aurora"), pick(m3, func(row []string) bool { return row[index("layer")] == "aurora" }))
	same(t, "confirmed", rowsFor("?model=j613&confirmed=1"), pick(m3, func(row []string) bool { return row[index("answered_by_default")] != "true" }))
	gaps := rowsFor("?model=j613&state=gap")
	if len(gaps) == 0 {
		t.Fatal("no gap rows")
	}
	for _, row := range gaps {
		if !contains([]string{"not-in-aurora", "not-in-asahi", "not-in-omarchy"}, row[index("outcome")]) {
			t.Errorf("a gap row with outcome %q", row[index("outcome")])
		}
	}
	for _, row := range rowsFor("?model=j613&state=works&layer=omarchy&confirmed=1") {
		if row[index("outcome")] != "works" || row[index("layer")] != "omarchy" || row[index("answered_by_default")] != "false" {
			t.Errorf("a row past the three filters: %v", row)
		}
	}
}

func TestMatrixJSONTakesTheFiltersAndTheGrouping(t *testing.T) {
	l := newPublicLab(t, nil)
	l.production()
	all := productionReports(t)
	_, tested, byLayer := testedFeatures(t)
	plain := l.exported("/api/v1/matrix.json")
	if got := len(plain["features"].([]any)); got != tested {
		t.Errorf("%d features, want %d", got, tested)
	}
	m2Boards := []string{}
	for _, entry := range all {
		if strings.HasPrefix(at(entry.Report, "machine", "chip").(string), "M2") {
			m2Boards = append(m2Boards, at(entry.Report, "machine", "board").(string))
		}
	}
	m2Boards = uniqSorted(m2Boards)
	text := l.export("/api/v1/matrix.json?gen=m2&layer=asahi")
	same(t, "the members with a filter", keysInOrder(t, text), []string{"license", "generated_at", "filters", "runs", "catalogue_version", "agreement", "features", "rows"})
	body := l.exported("/api/v1/matrix.json?gen=m2&layer=asahi")
	same(t, "the filters", body["filters"], any(doc{"gen": "m2", "layer": "asahi"}))
	same(t, "the runs", body["runs"], any(4.0))
	var boards, featureIDs, cellIDs []string
	for _, row := range rowsOf(body, "rows") {
		boards = append(boards, row["board"].(string))
	}
	same(t, "the boards", uniqSorted(boards), m2Boards)
	for _, feature := range rowsOf(body, "features") {
		featureIDs = append(featureIDs, feature["id"].(string))
		if feature["layer"] != "asahi" {
			t.Errorf("a feature of layer %v", feature["layer"])
		}
	}
	if len(featureIDs) != byLayer["asahi"] {
		t.Errorf("%d asahi features, want %d", len(featureIDs), byLayer["asahi"])
	}
	for id := range rowsOf(body, "rows")[0]["cells"].(doc) {
		cellIDs = append(cellIDs, id)
	}
	same(t, "the cells of a row", sorted(cellIDs), sorted(featureIDs))
	if got := len(rowsOf(l.exported("/api/v1/matrix.json?gen=m2&group=release"), "rows")); got != len(m2Boards) {
		t.Errorf("group=release: %d rows, want %d", got, len(m2Boards))
	}
	hidden := 0
	for _, row := range rowsOf(l.exported("/api/v1/matrix.json?confirmed=1"), "rows") {
		for _, cell := range row["cells"].(doc) {
			cell := cell.(doc)
			if cell["hidden"] == true {
				hidden++
			} else if cell["state"] == nil {
				t.Error("confirmed only shows an unconfirmed cell")
			}
		}
	}
	if hidden == 0 {
		t.Error("confirmed only hides no cell")
	}
	byModel := l.export("/api/v1/matrix.json?group=model")
	keys := keysInOrder(t, byModel)
	if keys[len(keys)-1] != "group" || !strings.Contains(byModel, `"filters":{},"runs":11,`) || !strings.Contains(byModel, `"last_tested_at":"2026-`) || !strings.Contains(byModel, `"releases":["4.0.0-alpha"]`) {
		t.Errorf("group=model: %v", keys)
	}
}

func TestTheDataPageLinksEveryExport(t *testing.T) {
	l := newPublicLab(t, nil)
	page := decodeInto[dataPage](t, l.export("/api/data"))
	same(t, "Data", page, dataPage{LicenseURL: "https://creativecommons.org/publicdomain/zero/1.0/", Schema: 1, UploadsPerHour: 30})
	// The web checks the links in results/parity.test.ts. Each must resolve here.
	for _, path := range []string{"/api/v1/reports.json", "/api/v1/reports.csv", "/api/v1/checks.csv", "/api/v1/matrix.json", "/api/v1/benchmarks.json", "/api/v1/aurora.json", "/api/v1/performance.json"} {
		if code, _, _ := l.get(path); code != http.StatusOK {
			t.Errorf("%s: %d", path, code)
		}
	}
}

func TestEveryRunFilterNarrowsTheReportsListAndTheCountSaysHowManyMatch(t *testing.T) {
	l := newPublicLab(t, nil)
	l.production()
	all := productionReports(t)
	listed := func(query string) ([]string, filterBarView) {
		ids, page := l.listed(query)
		return sorted(ids), page
	}
	ids, page := listed("")
	if len(ids) != len(all) || page.Count != len(all) || len(page.Chips) != 0 {
		t.Errorf("unfiltered: %d rows, count %d", len(ids), page.Count)
	}
	chip := func(r doc) string { return at(r, "machine", "chip").(string) }
	ids, page = listed("?chip=M1+Pro")
	same(t, "chip", ids, idsWhere(all, func(r doc, _ produced) bool { return chip(r) == "M1 Pro" }))
	same(t, "chip count", page.Count, 4)
	ids, page = listed("?gen=m1")
	same(t, "gen", ids, idsWhere(all, func(r doc, _ produced) bool { return strings.HasPrefix(chip(r), "M1") }))
	same(t, "gen count", page.Count, 6)
	ids, _ = listed("?soc=t6021")
	same(t, "soc", ids, idsWhere(all, func(r doc, _ produced) bool { return at(r, "machine", "soc") == "t6021" }))
	ids, _ = listed("?model=j613")
	same(t, "model", ids, idsWhere(all, func(r doc, _ produced) bool { return at(r, "machine", "board") == "j613" }))
	ids, _ = listed("?gen=M3")
	same(t, "gen=M3", ids, []string{m3ID})
	ids, page = listed("?tool=0.1.8")
	same(t, "tool", ids, idsWhere(all, func(r doc, _ produced) bool { return at(r, "tool", "version") == "0.1.8" }))
	same(t, "tool count", page.Count, 4)
	ids, _ = listed("?stack=converged")
	same(t, "stack", ids, idsWhere(all, func(r doc, _ produced) bool { return at(r, "system", "stack") == "converged" }))
	ids, _ = listed("?stack=mx-mac")
	same(t, "stack=mx-mac", ids, []string{})
	if ids, _ = listed("?release=4.0.0-alpha"); len(ids) != len(all) {
		t.Errorf("release: %d", len(ids))
	}
	ids, page = listed("?release=4.0.0")
	same(t, "release=4.0.0", ids, []string{})
	if page.Count != 0 || len(page.Chips) != 1 {
		t.Error("an empty list must keep its release filter and zero count")
	}
	byBuild, _ := listed("?build=" + m1AirBuild)
	bySet, page := listed("?set=apple-test-0052582276d9-20260927")
	same(t, "set", bySet, byBuild)
	same(t, "set count", page.Count, 4)

	// The upload date range takes whole UTC days, each end included.
	ids, page = listed("?from=2026-09-27&to=2026-09-27")
	same(t, "one day", ids, idsWhere(all, func(_ doc, e produced) bool { return strings.HasPrefix(e.UploadedAt, "2026-09-27") }))
	same(t, "one day's count", page.Count, 7)
	ids, _ = listed("?from=2026-09-28")
	same(t, "from", ids, []string{m3ID})
	ids, _ = listed("?to=2026-09-26")
	same(t, "to", ids, idsWhere(all, func(_ doc, e produced) bool { return e.UploadedAt < "2026-09-27" }))
	ids, page = listed("?from=yesterday&to=2026-02-31")
	if len(ids) != len(all) || len(page.Chips) != 0 {
		t.Errorf("malformed days: %d rows, %d chips", len(ids), len(page.Chips))
	}
}

const imageSet = "apple-test-1937418f520b-20260926"

func imageRecord() doc {
	return doc{"format": "1", "platform": "apple-silicon", "candidate_set": imageSet,
		"candidate_source_commit": "1937418f520b" + strings.Repeat("0", 28), "builder_commit": "c6fedc32c" + strings.Repeat("1", 31),
		"builder_tree_clean": "true", "image_profile": "test", "package_set_sha256": strings.Repeat("ab", 32), "built": "2026-09-28T03:04:05Z"}
}

func onNewImage(t *testing.T, image doc) doc {
	body := goldenDoc(t, "m2-max-converged")
	body["system"].(doc)["candidate_set"] = imageSet
	body["system"].(doc)["image"] = image
	return body
}

func TestARunOnAnImageNamingItsSetShowsTheImageRecordAndCountsForTheSet(t *testing.T) {
	l := newPublicLab(t, nil)
	id := l.add(onNewImage(t, imageRecord()), "a")
	words := imageSet + " (runtime 1937418.362376005140001, linux-aurora 7.1.12.aurora2-10, omarchy-mac-boot 20260926-1, built 2026-09-28T03:04:05Z, package set abababababab)"

	page := decodeInto[reportPage](t, l.export("/api/results/reports/"+id))
	if page.Build == nil || page.Build.Label != imageSet || page.Build.SetPage != "/candidates/"+imageSet || page.Build.Words != words || page.CandidateSet != imageSet {
		t.Errorf("image build: %+v", page.Build)
	}
	model := decodeInto[modelPage](t, l.export("/api/models/j416c"))
	if len(model.Reports) != 1 || model.Reports[0].Build == nil || model.Reports[0].Build.Words != words ||
		model.Reports[0].Build.Label != imageSet {
		t.Error("model lost image build")
	}
	if page.CandidateHref != "/candidates/apple-test-1937418f520b-20260926" {
		t.Errorf("candidate: %q", page.CandidateHref)
	}
	if want := "format 1, platform apple-silicon, candidate_set " + imageSet + ", candidate_source_commit 1937418f520b, builder_commit c6fedc32c111, " +
		"builder_tree_clean true, image_profile test, package_set_sha256 abababababab, built 2026-09-28T03:04:05Z"; page.Image != want {
		t.Errorf("the image: %q", page.Image)
	}
}

func TestReportFiltersCountsAndBuild(t *testing.T) {
	l := newPublicLab(t, nil)
	ids := l.production()
	list := func(query string) reportsPage {
		return decodeInto[reportsPage](t, l.export("/api/results/reports"+query))
	}
	all := list("")
	confirmed := list("?confirmed=1")
	if len(all.Reports) != len(ids) || all.Reports[0].PublicID != m3ID || len(confirmed.Reports) != len(ids) || !confirmed.Bar.Confirmed {
		t.Fatal("wrong report order or counts")
	}
	defaults := 0
	for _, r := range productionReports(t) {
		if r.ID == m3ID {
			for _, c := range r.Report["checks"].([]any) {
				if c.(doc)["answered_by_default"] == true {
					defaults++
				}
			}
		}
	}
	if defaults == 0 || all.Reports[0].Counts.Pass-confirmed.Reports[0].Counts.Pass != defaults {
		t.Error("confirmed passes include default answers")
	}
	bar := list("?gen=m1&tool=0.1.8&from=2026-09-27").Bar
	if bar.Count != 2 || len(bar.Chips) != 3 || bar.Chips[0].Href != "/reports?from=2026-09-27&tool=0.1.8" || bar.Clear != "/reports" {
		t.Errorf("combined filters: %+v clear %q", bar.Chips, bar.Clear)
	}
	l.exec("UPDATE reports SET verified=1,handle='example-tester',account_id=7001 WHERE public_id=?", m3ID)
	verified := list("?runs=tester")
	if len(verified.Reports) != 1 || !verified.Reports[0].Verified || verified.Reports[0].PublicID != m3ID || len(list("?runs=community").Reports) != len(ids)-1 {
		t.Error("wrong Verified or Community rows")
	}
	for _, path := range []string{"/api/results/reports", "/api/results/reports/" + m3ID, "/api/v1/reports.json", "/api/v1/reports.csv", "/api/v1/checks.csv", "/api/v1/matrix.json", "/api/v1/benchmarks.json", "/api/v1/aurora.json", "/api/gaps", "/api/aurora", "/api/performance", "/api/candidates", "/api/data"} {
		if body := l.export(path); strings.Contains(body, "example-tester") || strings.Contains(body, "key:machine-") {
			t.Errorf("%s exposes the uploader", path)
		}
	}
	p := decodeInto[reportPage](t, l.export("/api/results/reports/"+m3ID))
	same(t, "M1 exports", list("?gen=m1").Bar.Exports, []linkView{
		{"reports.json", "/api/v1/reports.json?gen=m1"}, {"reports.csv", "/api/v1/reports.csv?gen=m1"}, {"checks.csv", "/api/v1/checks.csv?gen=m1"},
	})
	var versions []string
	for _, pkg := range p.Packages {
		versions = append(versions, pkg.Version)
	}
	if !p.Verified || len(versions) != 13 || !contains(versions, "4.0.0.alpha.quattro.r1790450903.gf60e1ba4c476-1.2026092602") {
		t.Errorf("M3 Verified %t, packages %v", p.Verified, versions)
	}
	if p.Build == nil || p.Build.Label != m3Build || p.Image != "" || p.Counts.Gap == 0 {
		t.Fatalf("M3 build: %+v", p.Build)
	}
	same(t, "build details", p.Build.Extras, []string{"linux-aurora 7.1.12.aurora2-11", "omarchy-mac-boot 20260926-1", "tool 0.1.8"})
	for _, id := range []string{"gpu.driver", "gpu.opengl", "benchmark.opengl", "benchmark.vulkan"} {
		c := reportCheckByID(t, p, id)
		if c.StatusLabel != "GAP" || c.OutcomeWords != "not yet supported by Asahi" {
			t.Errorf("%s: %s %s", id, c.StatusLabel, c.OutcomeWords)
		}
	}
}

func TestReportInventoryCountsAndKernelOptions(t *testing.T) {
	l := newPublicLab(t, nil)
	inventory := func(body doc) *inventoryView {
		t.Helper()
		return decodeInto[reportPage](t, l.export("/api/results/reports/"+l.add(body, "a"))).Inventory
	}
	body := goldenDoc(t, "m2-max-image2")
	raw := body["inventory"].(doc)
	const mystery = "apple,t6020-mystery"
	raw["nodes"] = append(raw["nodes"].([]any), doc{"compatible": mystery, "status": "okay", "driver": "unbound", "count": 1})
	raw["unclaimed"] = append(raw["unclaimed"].([]any), doc{"compatible": mystery, "count": 1, "outcome": "unknown-hardware"})
	v := inventory(body)
	if v == nil || !v.HasNodes || len(v.Unknown) != 1 || v.Unknown[0].Compatible != mystery || len(v.Known) != 2 {
		t.Fatalf("inventory: %+v", v)
	}
	same(t, "node counts", []int{v.Nodes, v.Bound, v.None, v.Containers, v.Disabled, v.Unclaimed}, []int{425, 366, 27, 5, 23, 4})
	if v.Known[0].Feature != "Video decoder" || v.Known[1].Feature != "DisplayPort audio" || v.Known[1].Nodes != "2 nodes" {
		t.Errorf("unclaimed: %+v", v.Known)
	}
	if v.Config == nil || len(v.Config.Differences) != 22 || !strings.Contains(v.Config.Reference, "7.1.13.asahi3-2") {
		t.Fatalf("kernel options: %+v", v.Config)
	}
	for i, d := range raw["kernel_config"].(doc)["differences"].([]any) {
		option := d.(doc)
		got := v.Config.Differences[i]
		if got.Option != option["option"] || got.Asahi != option["asahi"] || got.Kernel != option["kernel"] {
			t.Errorf("difference %d: %+v, want %v", i, got, option)
		}
	}
	delete(body, "inventory")
	if inventory(body) != nil {
		t.Error("invented an inventory")
	}
}

func TestReportsListBuildsAndCountsNewestFirst(t *testing.T) {
	l := newPublicLab(t, nil)
	first := l.add(goldenDoc(t, "m1-pro-mx-mac"), "a")
	second := l.add(goldenDoc(t, "m2-max-image2"), "a")
	p := decodeInto[reportsPage](t, l.export("/api/results/reports"))
	if len(p.Reports) != 2 || p.Count != "2 reports" {
		t.Fatalf("list: %s (%d rows)", p.Count, len(p.Reports))
	}
	newest, older := p.Reports[0], p.Reports[1]
	if newest.PublicID != second || older.PublicID != first || newest.Verified || older.Verified || older.Build == nil ||
		older.Build.Href != "/reports?build=aae2586" {
		t.Errorf("order or build link: %+v %+v", p.Reports, older.Build)
	}
	if newest.BuildID != "99ace40.361571887310001" || newest.Label != "converged 4.0.0-alpha" {
		t.Errorf("M2 build: %+v", newest)
	}
	same(t, "M2 checks", newest.Counts, reports.Counts{Pass: 37, Fail: 2, Gap: 2, Skip: 48})
}

func TestReportRegressionLinksItsVerifiedPass(t *testing.T) {
	l := newPublicLab(t, nil)
	fail := func() doc { return goldenWith(t, "m2-max-image2", "gpu.driver", "fails", "gpu.vulkan", "fails") }
	check := func(id string) *regressionView {
		return reportCheckByID(t, decodeInto[reportPage](t, l.export("/api/results/reports/"+id)), "gpu.driver").Regression
	}
	gaps := func() []regressionRow { return decodeInto[gapsPage](t, l.export("/api/gaps")).Regressions }
	l.add(goldenDoc(t, "m2-max-image2"), "b")
	earlier := l.add(fail(), "a")
	if check(earlier) != nil || len(gaps()) != 0 {
		t.Error("Community pass counted")
	}
	pass := l.add(goldenDoc(t, "m2-max-image2"), "verified:t")
	later := l.add(setPackage(t, fail(), "omarchy", "4.1.0-1"), "a")
	if r := check(later); r == nil || r.Href != "/reports/"+pass || check(earlier) != nil {
		t.Errorf("regression: %+v", r)
	}
	if g := gaps(); len(g) != 1 || g[0].Board != "j416c" || g[0].Feature != "gpu" || g[0].Stack != "converged" ||
		g[0].On != "converged 4.1.0" || g[0].PassHref != "/reports/"+pass || len(g[0].Runs.Links) != 1 ||
		g[0].Runs.Links[0].Href != "/reports/"+later {
		t.Errorf("open regressions: %+v", g)
	}
	l.hideReport(pass)
	if check(later) != nil || len(gaps()) != 0 {
		t.Error("hidden pass counted")
	}
}
