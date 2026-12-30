package modelkernel

import "slices"

const (
	// startupRulesAuraVersion is the shipped aura package version these rules
	// were audited against (commit b31fa7f6, tag aura-1.0.0b21.3-1). U-Boot
	// 2026.07.aurora12-1 does not enable any GPU, display, Wi-Fi, or sleep
	// nodes on its own.
	startupRulesAuraVersion = "1.0.0b21.3-1"

	// startupRulesRevision bumps whenever startup.go or tree.go interpretation
	// changes for the same aura version, invalidating stale disk caches.
	startupRulesRevision = 2

	t6050GPUReservedAll = (1 << 6) - 1
)

// applyStartup upgrades nodes that ship "disabled" in the kernel DTB to
// "startup" (or "startup-14" when restricted to 14.8.3 firmware) when aura
// (or aura's handoff marker together with linux-aurora's early display gate)
// switches them on at startup. Absent nodes and sleep controllers are never
// upgraded.
func applyStartup(file *BoardFile, facts treeFacts) {
	if file.GPU == "disabled" {
		if state := startupGPUState(file.SoC, file.Board, facts); state != "" {
			file.GPU = state
		}
	}
	if file.Display == "disabled" {
		if state := startupDisplayState(file.SoC, file.Board, facts); state != "" {
			file.Display = state
		}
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
//   - t6034 (j514m, j516m): apple,agx-t6034 on 14.8.3 only ("startup-14"; stays off on 27.x)
//   - t6050: requires the six /reserved-memory/ UAT + firmware placeholders;
//     t6050_g17c_node() matches apple,agx-g17c without a gpu alias (j714c, j716c, j775c),
//     while t6050_gpu_check() matches apple,agx-g17s / apple,agx-t6050 via alias "gpu"
//     (j714s, j716s, k114*, k116*, and j775d g17d/g17s; excludes j873s stub).
func startupGPUState(soc, board string, facts treeFacts) string {
	compat := facts.gpuCompat
	switch soc {
	case "t8122":
		if hasAny(compat, "apple,agx-t8122") {
			return "startup"
		}
	case "t6030":
		if (board == "j514s" || board == "j516s") && hasAny(compat, "apple,agx-t6030") {
			return "startup"
		}
	case "t6031":
		if (board == "j514c" || board == "j516c") && hasAny(compat, "apple,agx-t6031") {
			return "startup"
		}
	case "t6034":
		if (board == "j514m" || board == "j516m") && hasAny(compat, "apple,agx-t6034") {
			return "startup-14"
		}
	case "t6050":
		if facts.gpuReserved != t6050GPUReservedAll {
			return ""
		}
		if hasAny(compat, "apple,agx-g17c") {
			return "startup"
		}
		if facts.hasGPUAlias && hasAny(compat, "apple,agx-g17s", "apple,agx-t6050") {
			return "startup"
		}
	}
	return ""
}

// Display controllers enabled at startup:
//   - Built-in panel DCP nodes (facts.hasPanel):
//   - t8122, t6030, t6031, t6040, t6041: aura publishes the handoff marker
//     (kboot_display_handoff.c) and linux-aurora's early display gate
//     (drivers/soc/apple/display-gate.c) sets status = "okay".
//   - t6034 (j514m, j516m): 14.8.3 firmware only ("startup-14"); on 27.x aura
//     does not publish the handoff and dcp.c refuses apple,t6034-dcp.
//   - t8140 (dt_set_display_t8140), t8142 (ESP Stage 2 dt_set_display_t8142),
//     t6050 (t6050_handoff), t8152 (dt_set_t8152_dcp_handoff with aurora,minimal-boot):
//     aura sets status = "okay" directly on the panel DCP node.
//   - Panel-less desktop external DCP nodes (!facts.hasPanel):
//   - t6050 (j775c, j775d): requires an apple,display-subsystem node (excludes j873s,
//     which lacks one so t6050_headless_check/t6050_headless_engine refuse handoff);
//     aura t6050_headless_handoff() + t6050_ext_one() set status = "okay" on
//     apple,t6050-dcpext. Note: j775c's two-IOMMU display-subsystem fails
//     t6050_headless_engine() (which requires len == 8), so j775c only enters
//     t6050_headless_handoff() when aura drove HDMI at boot (t6050_scanout_engine()).
//   - t6040/t6041 (j773s, j575c): aura t6041_ext_handoffs() + display-gate.c enable apple,t6041-dcpext.
//   - t8132 desktop (j773g; excludes all-in-one iMacs j623/j624): aura dt_set_dcpext_handoff()
//   - display-gate.c gate_t8132_run() enable apple,t8132-dcpext.
func startupDisplayState(soc, board string, facts treeFacts) string {
	if facts.hasPanel {
		compat := facts.panelDisplayCompat
		switch soc {
		case "t8122":
			if hasAny(compat, "apple,t8122-dcp") {
				return "startup"
			}
		case "t6030":
			if (board == "j514s" || board == "j516s") && hasAny(compat, "apple,t6030-dcp") {
				return "startup"
			}
		case "t6031":
			if (board == "j514c" || board == "j516c") && hasAny(compat, "apple,t6031-dcp") {
				return "startup"
			}
		case "t6034":
			if (board == "j514m" || board == "j516m") && hasAny(compat, "apple,t6034-dcp") {
				return "startup-14"
			}
		case "t6040", "t6041":
			if hasAny(compat, "apple,t6041-dcp") {
				return "startup"
			}
		case "t8140":
			if hasAny(compat, "apple,t8140-dcp") {
				return "startup"
			}
		case "t8142":
			if hasAny(compat, "apple,t8142-dcp") {
				return "startup"
			}
		case "t6050":
			if hasAny(compat, "apple,t6050-dcp") {
				return "startup"
			}
		case "t8152":
			if facts.minimalBoot && hasAny(compat, "apple,t8152-dcp") {
				return "startup"
			}
		}
		return ""
	}

	compat := facts.extDisplayCompat
	switch soc {
	case "t6050":
		if facts.hasDisplaySubsystem && hasAny(compat, "apple,t6050-dcpext") {
			return "startup"
		}
	case "t6040", "t6041":
		if hasAny(compat, "apple,t6041-dcpext") {
			return "startup"
		}
	case "t8132":
		if facts.chassisType == "desktop" && hasAny(compat, "apple,t8132-dcpext") {
			return "startup"
		}
	}
	return ""
}

// Wi-Fi nodes enabled by aura at startup:
//   - t6050: Stage 2 pcie_t6050_init trains port 0 (N1 Wi-Fi/BT) and
//     pcie_t6050_handoff_fdt sets pci@0,0 status = "okay".
func startupWiFi(soc string, facts treeFacts) bool {
	return soc == "t6050" && facts.wifiDisabledByPort0
}
