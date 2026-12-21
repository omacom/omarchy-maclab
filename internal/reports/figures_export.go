package reports

import (
	"encoding/json"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/agent/tests/bench/sets"
)

// The Performance data, GET /api/v1/performance.json (CC0): one set's
// figures for one Release, per Configuration the macOS build, the Macs
// paired, coverage, and per metric the median values, the ratio and any
// reason code. A Release is named by its kernel version and verdict state
// alone, and a Mac by nothing at all.

// PerfExport is that data as JSON writes it, for the contract of labd's API
// to tell its shape.
type PerfExport = perfExport

type perfExport struct {
	License        perfLicense        `json:"license"`
	GeneratedAt    string             `json:"generated_at"`
	Set            string             `json:"set"`
	Release        *perfExportRelease `json:"release"`
	Volunteers     bool               `json:"volunteers"`
	Configurations []perfExportConfig `json:"configurations"`
}

type perfLicense struct {
	ID  string `json:"id"`
	URL string `json:"url"`
}

type perfExportRelease struct {
	Kernel  string `json:"kernel"`
	Verdict string `json:"verdict"`
}

type perfExportConfig struct {
	Board      string                `json:"board"`
	Name       string                `json:"name"`
	Chip       string                `json:"chip"`
	CPU        int                   `json:"cpu_cores"`
	GPU        int                   `json:"gpu_cores"`
	Headline   *perfExportComparison `json:"headline"`
	Volunteers *perfExportComparison `json:"volunteers,omitempty"`
	// Added are the release's metrics measured with packages the lab added,
	// apart from the headline and in none of its figures.
	Added []perfExportAdded `json:"added,omitempty"`
}

type perfExportAdded struct {
	Metric         string   `json:"metric"`
	Category       string   `json:"category"`
	Unit           string   `json:"unit"`
	HigherIsBetter bool     `json:"higher_is_better"`
	Adds           []string `json:"adds"`
	Macs           int      `json:"macs"`
	Omarchy        *float64 `json:"omarchy"`
	MacOS          *float64 `json:"macos"`
	Ratio          *float64 `json:"ratio"`
	Reason         *string  `json:"reason"`
}

type perfExportComparison struct {
	OverallWay   string               `json:"overall_way,omitempty"`
	TrendFrom    string               `json:"trend_from,omitempty"`
	OverallTrend *float64             `json:"overall_trend,omitempty"`
	Volunteer    bool                 `json:"volunteer"`
	MacOSVersion string               `json:"macos_version"`
	MacOSBuild   string               `json:"macos_build"`
	MacsPaired   int                  `json:"macs_paired"`
	Coverage     PerfCoverage         `json:"coverage"`
	Overall      *float64             `json:"overall"`
	Categories   []perfExportCategory `json:"categories"`
	Metrics      []perfExportMetric   `json:"metrics"`
}

type perfExportCategory struct {
	Trend    *float64       `json:"trend,omitempty"`
	Name     string         `json:"name"`
	Figure   *float64       `json:"figure"`
	Coverage PerfCoverage   `json:"coverage"`
	Excluded []PerfExcluded `json:"excluded"`
}

type perfExportMetric struct {
	BaseChange     *float64 `json:"base_change,omitempty"`
	Unlike         bool     `json:"unlike,omitempty"`
	Metric         string   `json:"metric"`
	Category       string   `json:"category"`
	Unit           string   `json:"unit"`
	HigherIsBetter bool     `json:"higher_is_better"`
	Capacity       *int64   `json:"capacity,omitempty"`
	Macs           int      `json:"macs"`
	Omarchy        *float64 `json:"omarchy"`
	MacOS          *float64 `json:"macos"`
	Ratio          *float64 `json:"ratio"`
	Reason         *string  `json:"reason"`
}

// JSON is the Performance data for release (nil: none published).
func (f *PerfFigures) JSON(release *PerfRelease, at time.Time) []byte {
	b, _ := json.Marshal(f.export(release, at, false))
	return b
}

// Charts keeps the Releases and their trend decisions in one snapshot.
func (f *PerfFigures) Charts(at time.Time) []PerfExport {
	var out []PerfExport
	for i := range f.Releases {
		out = append(out, f.export(&f.Releases[i], at, true))
	}
	return out
}

func (f *PerfFigures) export(release *PerfRelease, at time.Time, charts bool) perfExport {
	out := perfExport{License: perfLicense{LicenseID, LicenseURL}, GeneratedAt: iso8601(at), Set: f.Set.Name,
		Volunteers: f.Volunteers, Configurations: []perfExportConfig{}}
	key := ""
	if release != nil {
		out.Release, key = &perfExportRelease{release.Kernel, release.Verdict}, release.Key
	}
	for _, c := range f.Configurations {
		e := perfExportConfig{Board: c.Board, Name: c.Name, Chip: c.ChipName, CPU: c.CPU, GPU: c.GPU}
		e.Headline = perfComparison(c.Headline, key, c.OmarchyOnlyColumn(key), charts)
		e.Volunteers = perfComparison(c.Volunteers, key, nil, false)
		for _, a := range c.Added {
			if a.Release.Key == key {
				e.Added = append(e.Added, perfExportAdded{Metric: a.Metric.ID, Category: a.Metric.Category, Unit: a.Metric.Unit,
					HigherIsBetter: a.Metric.HigherIsBetter(), Adds: strings.Split(a.Adds, "+"), Macs: a.Macs,
					Omarchy: a.Omarchy, MacOS: a.MacOS, Ratio: a.Ratio, Reason: a.Reason})
			}
		}
		out.Configurations = append(out.Configurations, e)
	}
	return out
}

func perfComparison(g *PerfGroup, release string, only *PerfOnlyColumn, charts bool) *perfExportComparison {
	if g == nil {
		return nil
	}
	cohort := g.Cohorts[0]
	col := cohort.Column(release)
	if col == nil {
		return nil
	}
	e := &perfExportComparison{Volunteer: g.Volunteer, MacOSVersion: cohort.MacOSVersion, MacOSBuild: cohort.MacOSBuild,
		MacsPaired: col.Macs, Coverage: col.Coverage, Overall: col.Overall, Metrics: []perfExportMetric{}}
	if charts {
		e.TrendFrom, e.OverallTrend = col.TrendFrom, col.OverallTrend
		if trend := col.OverallTrend; trend != nil {
			switch {
			case *trend > 0:
				e.OverallWay = "better"
			case *trend < 0:
				e.OverallWay = "worse"
			default:
				e.OverallWay = "same"
			}
		}
	}
	for _, cat := range col.Categories {
		excluded := cat.Excluded
		if excluded == nil {
			excluded = []PerfExcluded{}
		}
		category := perfExportCategory{Name: cat.Name, Figure: cat.Figure, Coverage: cat.Coverage, Excluded: excluded}
		if charts {
			category.Trend = cat.Trend
		}
		e.Categories = append(e.Categories, category)
	}
	for _, row := range col.Rows {
		e.Metrics = append(e.Metrics, perfExportMetric{Metric: row.Metric, Category: row.Category, Unit: row.Unit,
			HigherIsBetter: row.HigherIsBetter, Capacity: row.Capacity, Macs: row.Macs, Omarchy: row.Omarchy, MacOS: row.MacOS,
			Ratio: row.Ratio, Reason: reasonOrNil(row.Reason)})
		if charts && row.base != nil {
			e.Metrics[len(e.Metrics)-1].compareBase(row.macs, row.base.macs, *row.base.Omarchy)
		}
	}
	if only != nil {
		for _, row := range only.Rows {
			e.Metrics = append(e.Metrics, perfExportMetric{Metric: row.Metric, Category: sets.OmarchyOnly, Unit: row.Unit,
				HigherIsBetter: row.HigherIsBetter, Macs: row.Macs, Omarchy: row.Value, Reason: reasonOrNil(row.Reason)})
			if charts && row.base != nil {
				e.Metrics[len(e.Metrics)-1].compareBase(row.macs, row.base.macs, *row.base.Value)
			}
		}
	}
	return e
}

func (m *perfExportMetric) compareBase(macs, baseMacs []string, base float64) {
	m.Unlike = !slices.Equal(macs, baseMacs)
	if !m.Unlike && base != 0 {
		change := math.Round(1000*(*m.Omarchy/base-1)) / 10
		m.BaseChange = &change
	}
}

func reasonOrNil(reason string) *string {
	if reason == "" {
		return nil
	}
	return &reason
}
