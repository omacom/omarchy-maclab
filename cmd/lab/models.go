package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/client"
)

type modelArgs struct {
	Configurations bool   `json:"configurations,omitempty" jsonschema:"Split Testing by CPU/GPU pair, including untested pairs. Unknown rows keep unmatched reports and are excluded from configuration totals."`
	CPUCores       int    `json:"cpu_cores,omitempty" jsonschema:"Filter by CPU core count (implies configurations)"`
	GPUCores       int    `json:"gpu_cores,omitempty" jsonschema:"Filter by GPU core count (implies configurations)"`
	Channel        string `json:"channel,omitempty" jsonschema:"edge (default), stable, rc, or all for testing across kernels"`
	Board          string `json:"board,omitempty" jsonschema:"Board ID, e.g. j313"`
	Family         string `json:"family,omitempty" jsonschema:"macbook or desktop, default both"`
	Bin            string `json:"bin,omitempty" jsonschema:"binned, full, mixed (both sold) or unknown"`
	Date           string `json:"date,omitempty" jsonschema:"Include reports through YYYY-MM-DD UTC, default today. Packages and board inventory stay current."`
	Feature        string `json:"feature,omitempty" jsonschema:"gpu, dcp, wifi, speakers, bluetooth, microphones, usb4-displays, touch-id, s2idle, deep, sleep.lid-suspend, sleep.wifi-after-resume, sleep.thunderbolt-after-resume, sleep.clamshell, power.sleep-drain, or sleep (kernel node only)"`
	Gap            string `json:"gap,omitempty" jsonschema:"untested (no report or no result for feature), issue (partial, missing, failure or regression), unconfirmed, or kernel (absent, disabled, or conditional startup-14 / startup-hdmi / startup-25g83 node)"`
	Details        bool   `json:"details,omitempty" jsonschema:"Include public sources, measurements and build details. Narrow with board or feature for smaller results."`
}

type modelExport struct {
	Configurations   bool          `json:"configurations,omitempty"`
	UnmatchedReports int           `json:"unmatched_reports,omitempty" jsonschema:"Reports without an exact match in scope before filtering by gap"`
	Channel          string        `json:"channel"`
	Date             string        `json:"date"`
	Release          *modelRelease `json:"release,omitempty"`
	Agreement        int           `json:"agreement"`
	Total            int           `json:"total" jsonschema:"Boards or known configurations in scope before filtering by gap"`
	WithReports      int           `json:"with_reports"`
	Count            int           `json:"count" jsonschema:"Rows returned after filtering by gap"`
	Models           []modelRow    `json:"models"`
}

type modelRelease struct {
	PolicyPackage string `json:"policy_package,omitempty"`
	PolicySHA256  string `json:"policy_sha256,omitempty"`
	Installer     string `json:"installer,omitempty"`
	Image         string `json:"image,omitempty"`
	CatalogSHA256 string `json:"catalog_sha256,omitempty"`
	Version       string `json:"version"`
	Kernel        string `json:"kernel"`
	SHA256        string `json:"sha256"`
	Checked       string `json:"checked"`
	Aura          string `json:"aura,omitempty"`
	UBoot         string `json:"uboot,omitempty"`
	BootPackage   string `json:"boot_package,omitempty"`
	StartupRules  bool   `json:"startup_rules"`
	Stale         bool   `json:"stale"`
}

type modelDefault struct {
	State    string `json:"state" jsonschema:"default, conditional, varies, opt-in, off, absent or unknown. Only default means enabled on a stock installation."`
	Firmware string `json:"startup_firmware"`
	Reason   string `json:"reason"`
}

type modelRow struct {
	Defaults        map[string]modelDefault `json:"defaults,omitempty" jsonschema:"Reviewed new-install policy by feature. Missing values are unknown. Independent of kernel settings and test outcomes."`
	CPUCores        int                     `json:"cpu_cores,omitempty" jsonschema:"Catalogue CPU cores for this configuration"`
	GPUCores        int                     `json:"gpu_cores,omitempty" jsonschema:"Catalogue GPU cores for this configuration"`
	Board           string                  `json:"board"`
	Name            string                  `json:"name"`
	SoC             string                  `json:"soc"`
	Bin             string                  `json:"bin"`
	Installer       string                  `json:"installer,omitempty"`
	DisplayEndpoint string                  `json:"display_endpoint,omitempty"`
	BoardFile       *bool                   `json:"board_file,omitempty"`
	Kernel          map[string]string       `json:"kernel,omitempty" jsonschema:"Per-node status in the selected channel package: enabled, startup (may enable at startup), startup-14 (requires 14.8.3 firmware), startup-hdmi (requires HDMI at boot), startup-25g83 (requires opt-in on 25G83), disabled, absent (node missing), or unknown (no matching board file)"`
	KnownGaps       []modelGap              `json:"known_gaps,omitempty" jsonschema:"Reviewed hardware gaps for this board in the selected channel package"`
	Reports         int                     `json:"reports"`
	Verified        int                     `json:"verified"`
	Latest          string                  `json:"latest,omitempty"`
	ReferenceOnly   bool                    `json:"reference_only,omitempty"`
	Tests           map[string]modelCheck   `json:"tests"`
	Runs            []modelSource           `json:"runs,omitempty"`
}

type modelSource struct {
	StartupFirmware string `json:"startup_firmware,omitempty"`
	CPUCores        int    `json:"cpu_cores,omitempty" jsonschema:"CPU count if known. Check cpu_source for provenance"`
	GPUCores        int    `json:"gpu_cores,omitempty" jsonschema:"Active GPU count if known. Check gpu_source for provenance"`
	CPUSource       string `json:"cpu_source,omitempty" jsonschema:"report, kernel-log, frequency-scaling, fleet or catalogue"`
	GPUSource       string `json:"gpu_source,omitempty" jsonschema:"report, kernel-log, fleet or catalogue"`
	CoreConflict    bool   `json:"core_conflict,omitempty" jsonschema:"Counts disagree or do not match a sold configuration"`
	ID              string `json:"id"`
	Path            string `json:"path"`
	Day             string `json:"day"`
	Kernel          string `json:"kernel"`
	Package         string `json:"package"`
	Aura            string `json:"aura,omitempty"`
	UBoot           string `json:"uboot,omitempty"`
	BootPackage     string `json:"boot_package,omitempty"`
	Omarchy         string `json:"omarchy"`
	Tool            string `json:"tool"`
	Verified        bool   `json:"verified"`
}

type modelGap struct {
	Area   string `json:"area"`
	Detail string `json:"detail"`
	Source string `json:"source,omitempty"`
}

type modelCheck struct {
	State       string   `json:"state"`
	Tentative   string   `json:"tentative,omitempty"`
	Verified    bool     `json:"verified"`
	Measurement string   `json:"measurement,omitempty"`
	Sources     []string `json:"sources,omitempty"`
}

func modelsCmd(ctx context.Context, c *client.Client, fs *flag.FlagSet, args []string) error {
	var a modelArgs
	fs.BoolVar(&a.Configurations, "configurations", false, "split testing by CPU/GPU pair")
	fs.IntVar(&a.CPUCores, "cpu-cores", 0, "filter by CPU cores")
	fs.IntVar(&a.GPUCores, "gpu-cores", 0, "filter by GPU cores")
	fs.StringVar(&a.Channel, "channel", "edge", "edge, stable, rc or all")
	fs.StringVar(&a.Board, "board", "", "board ID")
	fs.StringVar(&a.Family, "family", "", "macbook or desktop")
	fs.StringVar(&a.Bin, "bin", "", "binned, full, mixed or unknown")
	fs.StringVar(&a.Date, "date", "", "reports through YYYY-MM-DD (UTC)")
	fs.StringVar(&a.Feature, "feature", "", "feature ID, e.g. gpu, deep or sleep.lid-suspend")
	fs.StringVar(&a.Gap, "gap", "", "untested, unconfirmed, issue or kernel")
	fs.BoolVar(&a.Details, "details", false, "include evidence and source reports")
	if pos := parse(fs, args); len(pos) != 0 {
		return fmt.Errorf("lab models takes flags only, use --board %s for a board", pos[0])
	}
	out, err := queryModels(ctx, c, a)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(out)
}

var kernelNodes = []string{"gpu", "dcp", "wifi", "sleep"}
var hardwareChecks = []string{"gpu", "dcp", "wifi", "speakers", "bluetooth", "microphones", "usb4-displays", "touch-id"}
var sleepChecks = []string{"s2idle", "deep", "sleep.lid-suspend", "sleep.wifi-after-resume", "sleep.thunderbolt-after-resume", "sleep.clamshell", "power.sleep-drain"}

func (a *modelArgs) validate() error {
	if a.Channel == "" {
		a.Channel = "edge"
	}
	for _, f := range []struct {
		name    string
		value   *string
		options []string
	}{
		{"channel", &a.Channel, []string{"edge", "stable", "rc", "all"}},
		{"family", &a.Family, []string{"macbook", "desktop"}},
		{"bin", &a.Bin, []string{"binned", "full", "mixed", "unknown"}},
		{"gap", &a.Gap, []string{"untested", "issue", "unconfirmed", "kernel"}},
	} {
		*f.value = strings.ToLower(*f.value)
		if *f.value != "" && !slices.Contains(f.options, *f.value) {
			return fmt.Errorf("%s must be one of %s", f.name, strings.Join(f.options, ", "))
		}
	}
	a.Board = strings.ToLower(a.Board)
	a.Feature = strings.ToLower(a.Feature)
	if a.CPUCores < 0 || a.CPUCores > 256 || a.GPUCores < 0 || a.GPUCores > 256 {
		return fmt.Errorf("core counts must be between 1 and 256")
	}
	a.Configurations = a.Configurations || a.CPUCores != 0 || a.GPUCores != 0
	if a.Gap == "kernel" || a.Feature == "sleep" {
		if a.Configurations {
			return fmt.Errorf("kernel nodes apply to the whole board, omit configuration filters")
		}
		if a.Channel == "all" {
			return fmt.Errorf("kernel nodes require an edge, stable or rc package")
		}
		if a.Feature != "" && !slices.Contains(kernelNodes, a.Feature) {
			return fmt.Errorf("kernel features are %s", strings.Join(kernelNodes, ", "))
		}
		if a.Feature == "sleep" && a.Gap != "" && a.Gap != "kernel" {
			return fmt.Errorf("sleep is a kernel node, use deep or s2idle for sleep tests")
		}
	} else if a.Feature != "" && !slices.Contains(hardwareChecks, a.Feature) && !slices.Contains(sleepChecks, a.Feature) {
		return fmt.Errorf("unrecognized Models feature %q", a.Feature)
	}
	if a.Date != "" {
		if _, err := time.Parse(time.DateOnly, a.Date); err != nil || a.Date < "0001-01-01" {
			return fmt.Errorf("date must be a UTC day in YYYY-MM-DD format")
		}
	}
	return nil
}

func queryModels(ctx context.Context, c *client.Client, a modelArgs) (modelExport, error) {
	var out modelExport
	if err := a.validate(); err != nil {
		return out, err
	}
	data, err := c.Models(ctx)
	if err != nil {
		return out, err
	}
	if a.Date == "" {
		a.Date = data.Today
	}
	if a.Date > data.Today {
		return out, fmt.Errorf("date must be on or before %s", data.Today)
	}
	out = modelExport{Configurations: a.Configurations, Channel: a.Channel, Date: a.Date, Agreement: data.Agreement, Models: []modelRow{}}
	var release *api.ChannelKernel
	if a.Channel != "all" {
		for _, c := range data.Channels {
			if c.Channel == a.Channel && c.Version != "" && c.Kernel != "" {
				release = &c
				d := c.Defaults
				if c.Stale || !c.StartupRules || a.Date != data.Today || c.PolicyPackage == "" || c.PolicySHA256 == "" ||
					d == nil || d.CatalogSHA256 == "" || d.Installer == "" || d.Image == "" {
					release.Defaults = nil
				}
				out.Release = &modelRelease{
					Version: c.Version, Kernel: c.Kernel, SHA256: c.SHA256, Checked: c.Checked,
					Aura: c.Aura, UBoot: c.UBoot, BootPackage: c.BootPackage,
					PolicyPackage: c.PolicyPackage, PolicySHA256: c.PolicySHA256,
					StartupRules: c.StartupRules, Stale: c.Stale,
				}
				if d := release.Defaults; d != nil {
					out.Release.Installer, out.Release.Image, out.Release.CatalogSHA256 = d.Installer, d.Image, d.CatalogSHA256
				}
				break
			}
		}
		if release == nil {
			return out, fmt.Errorf("%s package data unavailable, use channel all for testing across kernels", a.Channel)
		}
	}
	for _, m := range data.Support {
		family := "desktop"
		if strings.Contains(m.Name, "MacBook") {
			family = "macbook"
		}
		if m.Bin == "" {
			m.Bin = "unknown"
		}
		if (a.Board != "" && a.Board != m.Board) || (a.Bin == "mixed" && m.Bin != "mixed") || (a.Family != "" && a.Family != family) {
			continue
		}
		// The page only measures lid, sleep and wake checks on MacBooks.
		if family == "desktop" && slices.Contains(sleepChecks, a.Feature) {
			continue
		}
		if a.Configurations && m.Bin == "mixed" && len(m.Configurations) == 0 {
			return out, fmt.Errorf("this labd does not export configurations for %s", m.Board)
		}
		if !a.Configurations || len(m.Configurations) == 0 {
			out.addRow(a, a.modelRow(m, family == "macbook", release, 0), false)
			continue
		}
		for _, config := range m.Configurations {
			// labd scored each group independently, before applying channel and date.
			subset := m
			subset.Bin = config.Bin
			subset.ReferenceSince = ""
			if !config.BoardHistory {
				subset.History, subset.Packages = config.History, config.Packages
			}
			row := a.modelRow(subset, family == "macbook", release, config.CPUCores)
			row.CPUCores, row.GPUCores = config.CPUCores, config.GPUCores
			out.addRow(a, row, config.Bin == "unknown")
		}
	}
	out.Count = len(out.Models)
	return out, nil
}

func (out *modelExport) addRow(a modelArgs, row modelRow, unmatched bool) {
	if (a.Bin != "" && a.Bin != "mixed" && a.Bin != row.Bin) ||
		(a.CPUCores != 0 && a.CPUCores != row.CPUCores) || (a.GPUCores != 0 && a.GPUCores != row.GPUCores) {
		return
	}
	if unmatched {
		if row.Reports == 0 {
			return
		}
		out.UnmatchedReports += row.Reports
		if a.Gap != "" {
			return
		}
	} else {
		out.Total++
		if row.Reports > 0 {
			out.WithReports++
		}
	}
	if row.matches(a) {
		out.Models = append(out.Models, row)
	}
}

// Mirror the Models page: package history is already qualified by labd.
// Never combine a channel's current DTBs with other packages' passes.
func (a modelArgs) modelRow(m api.ModelSupport, book bool, release *api.ChannelKernel, cpu int) modelRow {
	row := modelRow{Board: m.Board, Installer: m.Installer, Name: m.Name, SoC: m.SoC, Bin: m.Bin, Tests: map[string]modelCheck{}}
	history := m.History
	if release != nil {
		history = nil
		for _, p := range m.Packages {
			if p.Kernel == release.Kernel && p.Version == release.Version {
				history = p.History
				break
			}
		}
		var tree api.BoardFile
		for _, t := range release.Trees {
			if t.Board == m.Board && t.SoC == m.SoC {
				tree = t
				break
			}
		}
		found := tree.Board != ""
		if d := release.Defaults; d != nil && book && found && (a.Feature == "" || a.Feature == "deep" || a.Feature == "sleep") {
			p := d.DeepSleep[m.Board]
			if a.Configurations && p.State == "varies" {
				p.State = p.ByCPU[strconv.Itoa(cpu)]
			}
			if p.SoC == tree.SoC && p.State != "" && p.Firmware != "" && p.Reason != "" && (p.State != "default" || tree.Sleep == "listed") {
				row.Defaults = map[string]modelDefault{"deep": {State: p.State, Firmware: p.Firmware, Reason: p.Reason}}
			}
		}
		if !a.Configurations {
			row.BoardFile = &found
			row.DisplayEndpoint = tree.DisplayEndpoint
			if len(tree.KnownGaps) > 0 {
				row.KnownGaps = make([]modelGap, len(tree.KnownGaps))
				for i, g := range tree.KnownGaps {
					row.KnownGaps[i] = modelGap{Area: g.Area, Detail: g.Detail, Source: g.Source}
				}
			}
			row.Kernel = map[string]string{}
			for k, v := range map[string]string{"gpu": tree.GPU, "dcp": tree.Display, "wifi": tree.WiFi, "sleep": tree.Sleep} {
				if a.Feature != "" && k != a.Feature {
					continue
				}
				if !found {
					v = "unknown"
				} else if v == "listed" {
					v = "enabled"
				} else if v == "" {
					v = "absent"
				}
				row.Kernel[k] = v
			}
		}
	} else {
		row.ReferenceOnly = m.ReferenceSince != "" && m.ReferenceSince <= a.Date
	}
	var point api.ModelPoint
	for i := len(history) - 1; i >= 0; i-- {
		if history[i].Day <= a.Date {
			point = history[i]
			row.ReferenceOnly = false
			break
		}
	}
	row.Reports, row.Verified, row.Latest = point.Reports, point.Verified, point.Latest
	wanted := map[string]bool{point.Latest: true}
	for _, e := range point.Evidence {
		if (a.Feature != "" && a.Feature != e.Feature) || (!book && slices.Contains(sleepChecks, e.Feature)) {
			continue
		}
		check := modelCheck{State: e.State, Tentative: e.Tentative, Verified: e.Verified}
		if a.Details {
			check.Measurement, check.Sources = e.Measurement, e.Sources
			for _, id := range e.Sources {
				wanted[id] = true
			}
		}
		row.Tests[e.Feature] = check
	}
	if a.Details {
		for _, r := range m.Runs {
			if wanted[r.ID] && r.Day <= a.Date {
				row.Runs = append(row.Runs, modelSource{
					CPUCores: r.CPUCores, GPUCores: r.GPUCores,
					CPUSource: r.CPUSource, GPUSource: r.GPUSource, CoreConflict: r.CoreConflict,
					ID: r.ID, Path: "/results/reports/" + url.PathEscape(r.ID), Day: r.Day,
					StartupFirmware: r.StartupFirmware, Kernel: r.Kernel, Package: r.Package, Aura: r.Aura, UBoot: r.UBoot, BootPackage: r.BootPackage, Omarchy: r.Omarchy, Tool: r.Tool, Verified: r.Verified,
				})
			}
		}
	}
	return row
}

func (r modelRow) matches(a modelArgs) bool {
	switch a.Gap {
	case "untested":
		if a.Feature == "" {
			return r.Reports == 0
		}
		state := r.Tests[a.Feature].State
		return state == "" || state == "not-tested"
	case "kernel":
		for _, v := range r.Kernel {
			if v == "absent" || v == "disabled" || strings.HasPrefix(v, "startup-") {
				return true
			}
		}
	case "unconfirmed", "issue":
		for _, t := range r.Tests {
			if a.Gap == "unconfirmed" && t.State == "unconfirmed" {
				return true
			}
			if a.Gap == "issue" && slices.Contains([]string{"partial", "missing", "fails", "regression"}, t.State) {
				return true
			}
		}
	default:
		return true
	}
	return false
}
