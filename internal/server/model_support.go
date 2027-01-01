package server

import (
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/detect"
	"github.com/omacom/omarchy-maclab/internal/modelkernel"
	"github.com/omacom/omarchy-maclab/internal/reports"
)

// These boards are already sold and in the installer's MacModelNames.swift,
// ahead of the feature catalogue. Catalogue names win as soon as they land.
// An inventory entry carries no feature or hardware assumptions.
var installerBoards = []struct{ board, name, soc string }{
	{"k114s", "MacBook Pro (14-inch OLED, M5 Pro, 2026)", "t6050"},
	{"k116s", "MacBook Pro (16-inch OLED, M5 Pro, 2026)", "t6050"},
	{"k114c", "MacBook Pro (14-inch OLED, M5 Max, 2026)", "t6050"},
	{"k116c", "MacBook Pro (16-inch OLED, M5 Max, 2026)", "t6050"},
	{"j804", "MacBook Pro (14-inch, M6, 2026)", "t8152"},
	{"j833ct", "iMac (M6, 2026)", "t8152"},
}

func matchesKernel(r *reports.Run, c modelkernel.ChannelKernel) bool {
	if r.Kernel() != c.Kernel || r.ModelKernelVersion() != c.Version || c.Version == "" || c.Kernel == "" {
		return false
	}
	return packageChecked(r)
}

func packageChecked(r *reports.Run) bool {
	found := false
	for _, check := range r.Checks() {
		if check.ID == "boot.kernel-package" {
			if found || check.AnsweredByDefault || check.Status != "pass" {
				return false
			}
			found = true
		}
	}
	return found
}

func modelInventory(p *reports.Published, channels []modelkernel.ChannelKernel) []api.ModelSupport {
	var list []api.ModelSupport
	index := map[string]int{}
	add := func(board, name, soc string) int {
		if n, ok := index[board]; ok {
			return n
		}
		index[board] = len(list)
		list = append(list, api.ModelSupport{Board: board, Name: name, SoC: soc, Installer: installerTier(board), Bin: detect.ChipBin(board)})
		return len(list) - 1
	}
	if boards := p.Catalogue().Boards(); boards != nil {
		for _, id := range boards.Keys() {
			add(id, words(member(boards, id, "name")), words(member(boards, id, "soc")))
		}
	}
	for _, m := range installerBoards {
		add(m.board, m.name, m.soc)
	}
	// A package can ship support ahead of both catalogues. Its DTBs also
	// include iPhones and Intel T2 controllers, which are not Apple Silicon Macs.
	for _, c := range channels {
		for _, tree := range c.Trees {
			if strings.HasPrefix(tree.Model, "MacBook ") || strings.HasPrefix(tree.Model, "Mac ") || strings.HasPrefix(tree.Model, "iMac (") {
				add(tree.Board, tree.Model, tree.SoC)
			}
		}
	}
	eligible := map[string][]*reports.Run{}
	for _, r := range p.Runs() {
		idx := add(r.Board(), r.ShortModel(), r.SoC())
		m := &list[idx]
		date := r.CreatedAt.UTC().Format(time.DateOnly)
		if r.Stack() == "reference" {
			if m.ReferenceSince == "" {
				m.ReferenceSince = date
			}
			continue
		}
		eligible[m.Board] = append(eligible[m.Board], r)
		m.Runs = append(m.Runs, api.ModelRun{CoreEvidence: r.CoreEvidence(), ID: r.PublicID, Day: date, Kernel: r.Kernel(), Package: r.ModelKernelVersion(),
			StartupFirmware: r.ModelStartupFirmware(), Aura: r.ModelPackageVersion("aura"), UBoot: r.ModelPackageVersion("uboot-aurora"), BootPackage: r.ModelPackageVersion("omarchy-mac-boot"),
			Omarchy: r.OmarchyVersion(), Tool: r.ToolVersion(), Verified: r.Verified})
	}
	for i := range list {
		m := &list[i]
		runs := eligible[m.Board]
		m.History, m.Packages = modelHistories(runs, channels)
		m.Configurations = configurationHistory(m.Board, runs, channels)
	}
	return list
}

// Partition before computing agreement, regressions or measurements. A
// shared board needs a unique match, with no contradictory evidence.
func configurationHistory(board string, runs []*reports.Run, channels []modelkernel.ChannelKernel) []api.ModelConfiguration {
	choices := detect.Configurations(board)
	if len(choices) == 0 {
		// No known pair to count. The UI and MCP show the unknown group
		// only when there is a report in the selected channel and period.
		return []api.ModelConfiguration{{Bin: "unknown", BoardHistory: true}}
	}
	groups := make([][]*reports.Run, len(choices)+1)
	for _, r := range runs {
		e := r.CoreEvidence()
		idx := len(choices)
		for i, c := range choices {
			if !e.CoreConflict && e.CPUCores == c.CPU && e.GPUCores == c.GPU {
				idx = i
				break
			}
		}
		groups[idx] = append(groups[idx], r)
	}
	var out []api.ModelConfiguration
	for i, group := range groups {
		v := api.ModelConfiguration{Bin: "unknown"}
		if i < len(choices) {
			c := choices[i]
			v.CPUCores, v.GPUCores, v.Bin = c.CPU, c.GPU, c.Bin
		} else if len(group) == 0 {
			continue
		}
		if len(group) > 0 && len(group) == len(runs) {
			v.BoardHistory = true
		} else if len(group) > 0 {
			v.History, v.Packages = modelHistories(group, channels)
		}
		out = append(out, v)
	}
	return out
}

func modelHistories(runs []*reports.Run, channels []modelkernel.ChannelKernel) ([]api.ModelPoint, []api.ModelPackage) {
	var packages []api.ModelPackage
	var eligible []*reports.Run
	for _, r := range runs {
		if r.Kernel() != "" && r.ModelKernelVersion() != "" && packageChecked(r) {
			eligible = append(eligible, r)
		}
	}
	seen := map[[2]string]bool{}
	for _, c := range channels {
		key := [2]string{c.Version, c.Kernel}
		if seen[key] {
			continue
		}
		seen[key] = true
		var exact []*reports.Run
		for _, r := range runs {
			if matchesKernel(r, c) {
				exact = append(exact, r)
			}
		}
		if len(exact) > 0 {
			packages = append(packages, api.ModelPackage{Version: c.Version, Kernel: c.Kernel, History: reports.ModelPackageHistory(exact, eligible)})
		}
	}
	return reports.ModelHistory(runs), packages
}

// Installer inventory from omacom/omarchy-mac-installer@3e1fe29a88b0,
// scripts/supported-models.json. This is context for comparing test results,
// never permission to install or change the Known-good kernel.
func installerTier(board string) string {
	switch board {
	case "j274", "j293", "j313", "j456", "j457", "j314s", "j314c",
		"j316s", "j316c", "j375c", "j375d", "j413", "j415", "j473",
		"j493", "j414s", "j414c", "j416s", "j416c", "j474s", "j475c",
		"j475d", "j180d", "j433", "j434", "j504", "j613", "j615",
		"j514s", "j514c", "j514m", "j516s", "j516c", "j516m", "j700":
		return "stable"
	case "j604", "j623", "j624", "j713", "j715", "j773g", "j614s",
		"j616s", "j773s", "j614c", "j616c", "j575c", "j575d", "j704",
		"j813", "j815", "j714s", "j714c", "j716s", "j716c", "k114s",
		"k114c", "k116s", "k116c", "j873s", "j775c", "j775d", "j873g",
		"j804":
		return "edge"
	case "j833ct":
		return "developer"
	}
	return ""
}
