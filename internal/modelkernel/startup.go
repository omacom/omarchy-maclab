package modelkernel

import "slices"

// startupRulesAuraVersion is the shipped aura package version these rules were
// audited against (commit b31fa7f6, tag aura-1.0.0b21.3-1). U-Boot 2026.07.aurora12-1
// does not enable any GPU, display, Wi-Fi, or sleep nodes on its own.
const startupRulesAuraVersion = "1.0.0b21.3-1"

// applyStartup upgrades nodes that ship "disabled" in the kernel DTB to "startup"
// when aura (or aura's handoff marker together with linux-aurora's early display
// gate) switches them on at startup on the default edge firmware for that board.
// Absent nodes and sleep controllers are never upgraded.
func applyStartup(file *BoardFile, facts treeFacts) {
	if file.GPU == "disabled" && startupGPU(file.SoC, file.Board, facts.gpuCompat) {
		file.GPU = "startup"
	}
	if file.Display == "disabled" && facts.hasPanel && startupPanelDisplay(file.SoC, file.Board, facts) {
		file.Display = "startup"
	}
	if file.WiFi == "disabled" && startupWiFi(file.SoC, facts) {
		file.WiFi = "startup"
	}
}

func hasAny(list []string, targets ...string) bool {
	for _, t := range targets {
		if slices.Contains(list, t) {
			return true
		}
	}
	return false
}

// GPU nodes enabled by aura at startup (src/kboot.c dt_set_m3_defaults,
// src/kboot_gpu.c, src/kboot_gpu26.c):
//   - t8122 (all boards): apple,agx-t8122 on 14.8.3 / 27.2
//   - t6030 (j514s, j516s): apple,agx-t6030 on 14.8.3 / 27.2
//   - t6031 (j514c, j516c): apple,agx-t6031 on 14.8.3 / 27.2
//   - t6034 (j514m, j516m): apple,agx-t6034 on 14.8.3 (edge firmware; stays off on 27.2)
//   - t6050 (single-die g17s/g17c; excludes two-die g17d): apple,agx-g17s / g17c / t6050
func startupGPU(soc, board string, compat []string) bool {
	switch soc {
	case "t8122":
		return hasAny(compat, "apple,agx-t8122")
	case "t6030":
		return (board == "j514s" || board == "j516s") && hasAny(compat, "apple,agx-t6030")
	case "t6031":
		return (board == "j514c" || board == "j516c") && hasAny(compat, "apple,agx-t6031")
	case "t6034":
		return (board == "j514m" || board == "j516m") && hasAny(compat, "apple,agx-t6034")
	case "t6050":
		if hasAny(compat, "apple,agx-g17d") {
			return false
		}
		return hasAny(compat, "apple,agx-g17s", "apple,agx-g17c", "apple,agx-t6050")
	default:
		return false
	}
}

// Built-in panel DCP nodes enabled at startup:
//   - t8122, t6030, t6031, t6034, t6040, t6041: aura publishes the handoff marker
//     (kboot_display_handoff.c) and linux-aurora's early display gate
//     (drivers/soc/apple/display-gate.c) sets status = "okay".
//     Note: on t6034 this applies to 14.8.3 (edge firmware); on 27.x aura does not
//     publish the handoff and dcp.c refuses apple,t6034-dcp.
//   - t8140 (dt_set_display_t8140), t8142 (ESP Stage 2 dt_set_display_t8142),
//     t6050 (t6050_handoff), t8152 (dt_set_t8152_dcp_handoff with aurora,minimal-boot):
//     aura sets status = "okay" directly on the panel DCP node.
func startupPanelDisplay(soc, board string, facts treeFacts) bool {
	compat := facts.panelDisplayCompat
	switch soc {
	case "t8122":
		return hasAny(compat, "apple,t8122-dcp")
	case "t6030":
		return (board == "j514s" || board == "j516s") && hasAny(compat, "apple,t6030-dcp")
	case "t6031":
		return (board == "j514c" || board == "j516c") && hasAny(compat, "apple,t6031-dcp")
	case "t6034":
		return (board == "j514m" || board == "j516m") && hasAny(compat, "apple,t6034-dcp")
	case "t6040", "t6041":
		return hasAny(compat, "apple,t6041-dcp")
	case "t8140":
		return hasAny(compat, "apple,t8140-dcp")
	case "t8142":
		return hasAny(compat, "apple,t8142-dcp")
	case "t6050":
		return hasAny(compat, "apple,t6050-dcp")
	case "t8152":
		return facts.minimalBoot && hasAny(compat, "apple,t8152-dcp")
	default:
		return false
	}
}

// Wi-Fi nodes enabled by aura at startup:
//   - t6050: Stage 2 pcie_t6050_init trains port 0 (N1 Wi-Fi/BT) and
//     pcie_t6050_handoff_fdt sets pci@0,0 status = "okay".
func startupWiFi(soc string, facts treeFacts) bool {
	return soc == "t6050" && facts.wifiDisabledByPort0
}
