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
	l := newPublicLab(t, nil)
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
	for _, path := range []string{"home", "matrix", "matrix?group=build", "matrix?group=release&gen=m1", "models", "models/j613", "features", "features/gpu", "results/reports", "results/reports/" + m3ID, "gaps", "aurora", "candidates", "performance", "data"} {
		if page := l.exported("/api/" + path); len(page) == 0 {
			t.Errorf("%s returned no data", path)
		}
	}
}
