package server

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/catalogue"
	"github.com/omacom/omarchy-maclab/internal/reports"
)

// The home page, Matrix, Models and Features, translated from the old
// site's page tests: site/test/integration/matrix_test.rb,
// model_results_test.rb, mac_lineup_test.rb, filters_test.rb,
// build_identity_test.rb, answered_by_default_test.rb, regressions_test.rb,
// pages_test.rb and site_test.rb. The ids, classes and data- attributes
// those tests pin are asked for here by the same selectors. What they ask of
// the reports list, a report's page, Kernel gaps, Candidates and the exports
// waits for those pages.

// publicLab is a lab whose reports.db the test fills as an import would.
type publicLab struct {
	*reportsLab
	db *sql.DB
	at time.Time
	n  int
}

func newPublicLab(t *testing.T, config func(*Config)) *publicLab {
	t.Helper()
	l := &publicLab{reportsLab: newReportsLab(t, config), at: time.Date(2026, 10, 4, 12, 0, 0, 0, time.UTC)}
	db, err := sql.Open("sqlite", filepath.Join(l.s.cfg.DataDir, "reports.db")+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	l.db = db
	return l
}

type doc = map[string]any

func goldenDoc(t *testing.T, name string) doc {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "schema", "golden", name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var body doc
	if err := json.Unmarshal(data, &body); err != nil {
		t.Fatal(err)
	}
	delete(body, "signature")
	return body
}

func checkOf(t *testing.T, body doc, id string) doc {
	t.Helper()
	for _, c := range body["checks"].([]any) {
		if c.(doc)["id"] == id {
			return c.(doc)
		}
	}
	t.Fatalf("the report has no check %s", id)
	return nil
}

// goldenWith is the golden report with some checks' status and outcome changed.
func goldenWith(t *testing.T, name string, outcomes ...string) doc {
	t.Helper()
	body := goldenDoc(t, name)
	for i := 0; i+1 < len(outcomes); i += 2 {
		c := checkOf(t, body, outcomes[i])
		c["status"] = map[string]string{"works": "pass", "not-tested": "skip"}[outcomes[i+1]]
		if c["status"] == "" {
			c["status"] = "fail"
		}
		c["classification"].(doc)["outcome"] = outcomes[i+1]
	}
	return body
}

func setPackage(t *testing.T, body doc, name, version string) doc {
	t.Helper()
	for _, p := range body["system"].(doc)["packages"].([]any) {
		if p.(doc)["name"] == name {
			p.(doc)["version"] = version
			return body
		}
	}
	t.Fatalf("the report has no package %s", name)
	return nil
}

// add stores a report from a machine, a minute after the one before, and
// gives its public id. A machine named "verified:x" was signed in as an M
// team member: its runs are Verified runs.
func (l *publicLab) add(body doc, machine string) string {
	l.t.Helper()
	l.n++
	id := fmt.Sprintf("run%021d", l.n)
	l.store(id, body, "key:"+machine, l.at, strings.HasPrefix(machine, "verified:"))
	l.at = l.at.Add(time.Minute)
	return id
}

func (l *publicLab) store(id string, body doc, machineID string, at time.Time, verified bool) {
	l.t.Helper()
	text, err := json.Marshal(body)
	if err != nil {
		l.t.Fatal(err)
	}
	var handle, account any
	if verified {
		handle, account = "team-"+strings.TrimPrefix(machineID, "key:verified:"), int64(len(machineID))*1000+int64(machineID[len(machineID)-1])
	}
	_, err = l.db.Exec(`INSERT INTO reports (public_id, deletion_token_digest, schema_version, body, created_at, updated_at, machine_id, handle, account_id, verified)
		VALUES (?, 'digest', 1, ?, ?, ?, ?, ?, ?, ?)`, id, string(text), at.UnixMicro(), at.UnixMicro(), machineID, handle, account, verified)
	if err != nil {
		l.t.Fatal(err)
	}
}

func (l *publicLab) exec(query string, args ...any) {
	l.t.Helper()
	if _, err := l.db.Exec(query, args...); err != nil {
		l.t.Fatal(err)
	}
}

// production stores the old site's production reports as it held them,
// public ids kept.
func (l *publicLab) production() []string {
	l.t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "schema", "golden", "production", "reports.json"))
	if err != nil {
		l.t.Fatal(err)
	}
	var file struct {
		Reports []struct {
			ID         string `json:"id"`
			UploadedAt string `json:"uploaded_at"`
			Report     doc    `json:"report"`
		} `json:"reports"`
	}
	if err := json.Unmarshal(data, &file); err != nil {
		l.t.Fatal(err)
	}
	var ids []string
	for _, entry := range file.Reports {
		at, err := time.Parse(time.RFC3339, entry.UploadedAt)
		if err != nil {
			l.t.Fatal(err)
		}
		delete(entry.Report, "signature")
		l.store(entry.ID, entry.Report, "key:machine-"+entry.ID, at, false)
		ids = append(ids, entry.ID)
	}
	return ids
}

func (l *publicLab) status(target string) int {
	l.t.Helper()
	return l.do("GET", target, "").Code
}

const (
	m2Board    = "j416c"
	m3ID       = "xHGd4Toq7io8CSHYYFhTjZBD"
	m3Build    = "f60e1ba.2026092602"
	m3Words    = "f60e1ba.2026092602 (linux-aurora 7.1.12.aurora2-11, omarchy-mac-boot 20260926-1)"
	m1AirBuild = "0052582.362956774610001"
	oldKernel  = "7.1.12-2-2-ARCH"
	newKernel  = "7.1.12-2-11-ARCH"
)

func testedFeatures(t *testing.T) (all, tested int, byLayer map[string]int) {
	t.Helper()
	cat, err := reports.LoadCatalogue(catalogue.JSON)
	if err != nil {
		t.Fatal(err)
	}
	byLayer = map[string]int{}
	for _, feature := range cat.TestedFeatures() {
		layer, _ := feature.Get("layer")
		byLayer[layer.(string)]++
	}
	return len(cat.Features()), len(cat.TestedFeatures()), byLayer
}

// Model summaries span releases and builds, with their evidence and history intact.
func (l *publicLab) upload(outcome, kernel, release, machine, stack string) string {
	body := goldenWith(l.t, "m2-max-image2", "display.backlight", outcome)
	body["machine"].(doc)["kernel"] = kernel
	body["system"].(doc)["stack"] = stack
	setPackage(l.t, body, "omarchy", release)
	setPackage(l.t, body, "linux-aurora", kernel)
	return l.add(body, machine)
}

func TestConfirmedMatrixHidesUnconfirmedRowsUntilVerified(t *testing.T) {
	l := newPublicLab(t, nil)
	all := l.production()
	matrix := func(query string) matrixPage {
		return decodeInto[matrixPage](t, l.export("/api/matrix?group=build"+query))
	}
	before := matrix("")
	after := matrix("&confirmed=1")
	if before.Bar.Count != len(all) || after.Bar.Count == 0 || after.Bar.Count >= len(all) || len(after.Matrix.Groups) >= len(before.Matrix.Groups) {
		t.Error("confirmed runs and rows did not narrow")
	}
	states := map[string]int{}
	for _, g := range after.Matrix.Groups {
		if g.Row.Board == "j613" {
			t.Error("unconfirmed M3 visible")
		}
		for _, cell := range g.Row.Cells {
			states[cell.State]++
		}
	}
	if states["hidden"] == 0 || states["unconfirmed"] != 0 {
		t.Errorf("confirmed cells: %v", states)
	}
	l.exec("UPDATE reports SET verified=1, handle='tester', account_id=5 WHERE public_id=?", m3ID)
	verified := matrix("&confirmed=1&runs=tester")
	if verified.Bar.Count != 1 || len(verified.Matrix.Groups) != 1 || verified.Matrix.Groups[0].Row.Board != "j613" {
		t.Fatal("Verified M3 missing")
	}
	for _, cell := range verified.Matrix.Groups[0].Row.Cells {
		if cell.Verified == "tester" {
			return
		}
	}
	t.Error("M3 cells have no Verified result")
}

func TestCarriedResultKeepsItsSourceKernelDateAndLink(t *testing.T) {
	l := newPublicLab(t, nil)
	earlier := l.upload("works", oldKernel, "4.0.0-1", "verified:a", "converged")
	l.at = l.at.Add(59 * time.Minute)
	l.upload("not-tested", newKernel, "4.0.0-1", "verified:a", "converged")
	page := decodeInto[matrixPage](t, l.export("/api/matrix?group=model"))
	for _, g := range page.Matrix.Groups {
		for _, c := range g.Row.Cells {
			if c.Feature != "brightness" {
				continue
			}
			same(t, "source kernels", decodeInto[[]string](t, c.Kernels), []string{oldKernel})
			if c.State != "works" || c.TestedAt != "2026-10-04T12:00:00Z" || !strings.Contains(c.Title, oldKernel) || !strings.Contains(c.Title, "2026-10-04 12:00 UTC") || c.Link != "/reports/"+earlier {
				t.Errorf("carried result: %+v", c)
			}
			return
		}
	}
	t.Fatal("no brightness result")
}

func TestPublicResultsWithLabDatabaseAbsent(t *testing.T) {
	l, _ := perfPagesLab(t)
	l.production()
	if err := l.s.store.db.Close(); err != nil {
		t.Fatal(err)
	}
	files, err := filepath.Glob(filepath.Join(l.s.cfg.DataDir, "labd.db*"))
	if err != nil || len(files) == 0 {
		t.Fatal("missing test database")
	}
	for _, file := range files {
		if err := os.Remove(file); err != nil {
			t.Fatal(err)
		}
	}

	home := decodeInto[homePage](t, l.export("/api/home"))
	if home.Empty || len(home.Matrix.Groups) != 5 || home.Matrix.Groups[0].Row.Meta != "converged · latest results · 2 reports" {
		t.Error("missing home results")
	}
	for _, tc := range []struct {
		query, group   string
		rows, runs     int
		build, version string
	}{
		{"", "model", 5, 11, "", ""},
		{"?group=build", "build", 7, 11, "0052582.362956774610001", "4.0.0-alpha"},
		{"?group=release&gen=m1", "release", 2, 6, "", "4.0.0-alpha"},
	} {
		p := decodeInto[matrixPage](t, l.export("/api/matrix"+tc.query))
		if p.Group != tc.group || p.Bar.Count != tc.runs || len(p.Matrix.Groups) != tc.rows {
			t.Errorf("%s: %d runs, %d rows", tc.query, p.Bar.Count, len(p.Matrix.Groups))
			continue
		}
		r := p.Matrix.Groups[0].Row
		if r.Board != "j313" || r.Stack != "converged" || r.BuildID != tc.build || r.Version != tc.version ||
			len(r.Cells) == 0 || r.Cells[0].State != "unconfirmed" {
			t.Errorf("wrong Air result for %s", tc.group)
		}
	}
	models := decodeInto[modelsPage](t, l.export("/api/models"))
	if models.Tested != 5 || len(models.Models) != 5 || models.Models[0].Href != "/models/j313" ||
		models.Models[0].Reports != 2 ||
		!strings.Contains(models.Models[0].Labels, "converged 4.0.0-alpha · build 0052582.362956774610001") {
		t.Error("missing tested models or Air builds")
	}
	model := decodeInto[modelPage](t, l.export("/api/models/j613"))
	if model.Name != "MacBook Air (13-inch, M3, 2024)" || model.SoC != "t8122" || len(model.Reports) != 1 ||
		model.Reports[0].PublicID != m3ID || model.Reports[0].BuildID != m3Build {
		t.Error("M3 report missing from model")
	}
	if len(model.Features) == 0 || model.Features[0].ID != "dcp" || len(model.Features[0].Expected) != 3 ||
		model.Features[0].Expected[0].Words != "wip" || len(model.Features[0].Cells) != 1 ||
		model.Features[0].Cells[0].Link != "/reports/"+m3ID {
		t.Error("missing M3 display expectations or source")
	}
	features := decodeInto[featuresPage](t, l.export("/api/features"))
	if len(features.Layers) != 3 || len(features.Layers[0].Features) == 0 {
		t.Fatal("missing catalogue layers")
	}
	dcp := features.Layers[0].Features[0]
	if dcp.ID != "dcp" || dcp.Checks != "2" || len(dcp.Results) == 0 || dcp.Results[0].Href != "/models/j313#feature-dcp" ||
		dcp.Results[0].BuildID != m1AirBuild {
		t.Error("missing display results")
	}
	gpu := decodeInto[featurePage](t, l.export("/api/features/gpu"))
	if gpu.Name != "GPU" || len(gpu.Results) != 5 || gpu.Results[0].Board != "j313" ||
		gpu.Results[0].Cell.State != "works" || gpu.Results[0].Words != "2 machines works" || len(gpu.Results[0].Builds) != 1 ||
		gpu.Results[0].Builds[0].BuildID != m1AirBuild {
		t.Error("missing GPU results")
	}
	if len(gpu.Chips) == 0 || gpu.Chips[0].Key != "m1" || len(gpu.Chips[0].Expected) != 3 ||
		gpu.Chips[0].Expected[0].Words != "linux-asahi" {
		t.Error("missing M1 GPU expectation")
	}
	list := decodeInto[reportsPage](t, l.export("/api/results/reports"))
	if len(list.Reports) != 11 || list.Reports[0].PublicID != m3ID {
		t.Error("missing newest report")
	}
	filtered := decodeInto[reportsPage](t, l.export("/api/results/reports?gen=m1&confirmed=1"))
	if !filtered.Bar.Confirmed || len(filtered.Reports) != 6 || filtered.Reports[0].BuildID != m1AirBuild {
		t.Error("wrong confirmed M1 reports")
	}
	report := decodeInto[reportPage](t, l.export("/api/results/reports/"+m3ID))
	if report.Board != "j613" || report.Kernel != "7.1.12-2-11-ARCH" || report.CatalogueVersion != "11" ||
		report.Build == nil || report.Build.Label != m3Build {
		t.Error("missing M3 report details")
	}
	gaps := decodeInto[gapsPage](t, l.export("/api/gaps"))
	if len(gaps.Reported) != 3 || len(gaps.Reported[0].Gaps) == 0 ||
		gaps.Reported[0].Gaps[0].Feature != "hardware-drivers" || len(gaps.Unclaimed) != 5 {
		t.Error("missing reported gaps or hardware")
	}
	aurora := decodeInto[auroraPage](t, l.export("/api/aurora"))
	if !aurora.Empty || len(aurora.Chips) != 0 || aurora.Package != "linux-aurora" ||
		aurora.SourceURL != "https://github.com/omacom/linux" || aurora.Version != 19 {
		t.Error("expected Aurora sources without Verified runs")
	}
	candidates := decodeInto[candidatesPage](t, l.export("/api/candidates"))
	if len(candidates.Builds) != 6 || candidates.Builds[0].BuildID != m3Build || candidates.Builds[0].Kernel != "7.1.12.aurora2-11" {
		t.Error("missing candidate builds")
	}
	perf := decodeInto[perfPage](t, l.export("/api/performance"))
	if perf.Release == nil || perf.Release.Kernel != "6.18.1-1" || len(perf.Gaps) == 0 || perf.Gaps[0].Figure.Text != "72%" {
		t.Error("missing Performance figures")
	}
	same(t, "Data without labd.db", decodeInto[dataPage](t, l.export("/api/data")), dataPage{LicenseURL: "https://creativecommons.org/publicdomain/zero/1.0/", Schema: 1, UploadsPerHour: 30})
}

func TestFeatureResultsFollowTheModelAndBuild(t *testing.T) {
	l := newPublicLab(t, nil)
	if p := decodeInto[homePage](t, l.export("/api/home")); !p.Empty || len(p.Matrix.Groups) != 0 ||
		p.InstallURL != "https://lab.omarchy-mac.org/install/lab" {
		t.Error("wrong empty home")
	}
	l.production()
	const q = "?model=j313&build=0052582.362956774610001"
	p := decodeInto[featuresPage](t, l.export("/api/features"+q))
	if p.Bar.Count != 2 || p.Bar.Clear != "/features" || len(p.Bar.Chips) != 2 ||
		p.Bar.Chips[0].Href != "/features?build=0052582.362956774610001" || p.Bar.Chips[1].Href != "/features?model=j313" {
		t.Errorf("feature filters: %+v", p.Bar.Chips)
	}
	var layers []string
	var gpu featureRow
	for _, layer := range p.Layers {
		layers = append(layers, layer.Title)
		for _, f := range layer.Features {
			if f.ID == "gpu" {
				gpu = f
			}
			for _, box := range f.Results {
				if box.Board != "j313" || box.BuildID != m1AirBuild {
					t.Errorf("unfiltered %s: %+v", f.ID, box)
				}
			}
		}
	}
	same(t, "layers", layers, []string{"asahi hardware", "aurora addition", "omarchy integration"})
	if gpu.Href != "/features/gpu?build=0052582.362956774610001&model=j313" || len(gpu.Results) != 1 ||
		gpu.Results[0].Href != "/models/j313#feature-gpu" ||
		!strings.Contains(gpu.Results[0].Details, "linux-aurora 7.1.12.aurora2-11") {
		t.Errorf("GPU: %+v", gpu)
	}
	detail := decodeInto[featurePage](t, l.export("/api/features/gpu"+q))
	if len(detail.Results) != 1 || detail.Results[0].Board != "j313" || len(detail.Results[0].Builds) != 1 ||
		detail.Results[0].Builds[0].BuildID != m1AirBuild || !contains(detail.Checks, "gpu.mlx") {
		t.Error("GPU lost the selected build or compute check")
	}
	for _, path := range []string{"/api/features/warp-drive", "/api/models/j999"} {
		same(t, path, l.status(path), 404)
	}
}

func TestFeatureResultsAndExpectedSupport(t *testing.T) {
	l := newPublicLab(t, nil)
	l.add(goldenDoc(t, "m2-max-image2"), "a")
	l.add(goldenDoc(t, "m2-max-image2"), "b")
	l.add(goldenDoc(t, "m1-pro-mx-mac"), "a")
	feature := func(id string) featurePage { return decodeInto[featurePage](t, l.export("/api/features/"+id)) }
	p := feature("first-boot-hardware-setup")
	if p.Name != "First-boot hardware setup" || len(p.Results) != 2 || p.Results[0].Cell.State != "unconfirmed" ||
		p.Results[1].Board != "j416c" || p.Results[1].Cell.State != "partial" || p.Results[1].Words != "2 machines partial" ||
		len(p.Results[1].Builds) != 1 || p.Results[1].Builds[0].Cell.State != "partial" {
		t.Error("wrong setup results")
	}
	var words []string
	for _, chip := range p.Chips {
		if chip.Key == "m2-pro-max-ultra" {
			for _, e := range chip.Expected {
				words = append(words, e.Words)
			}
		}
	}
	same(t, "M2 setup", words, []string{"–", "supported 7.1.12", "supported"})
	same(t, "setup checks", p.Checks, []string{"packages.hardware", "setup.first-boot-hardware"})
	same(t, "ProRes checks", len(feature("prores-codec").Checks), 0)
	touch := feature("touch-id")
	same(t, "Touch ID", touch.Checks, []string{"touch-id.ready", "touch-id.unlock"})
	same(t, "Touch ID results", len(touch.Results), 0)
	if checks := feature("neural-engine").Checks; !contains(checks, "ane.enabled") || !contains(checks, "ane.works") {
		t.Errorf("Neural Engine: %v", checks)
	}
	m := decodeInto[modelPage](t, l.export("/api/models/j416c"))
	if len(m.Reports) != 2 || len(m.Configurations) != 1 ||
		m.Configurations[0].Label != "Omarchy 4.0.0-alpha · build 99ace40.361571887310001 · linux-aurora 7.1.12.aurora2-2 · 7.1.12-2-2-ARCH" {
		t.Errorf("model: %+v", m.Configurations)
	}
	for _, r := range m.Reports {
		if r.Verified || r.BuildID != "99ace40.361571887310001" || r.Counts != (reports.Counts{Pass: 37, Fail: 2, Gap: 2, Skip: 48}) {
			t.Errorf("model report: %+v", r)
		}
	}
	l.exec("UPDATE reports SET hidden_at = created_at")
	same(t, "hidden model", l.status("/api/models/j416c"), 404)
}
