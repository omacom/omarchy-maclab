package modelkernel

import "slices"

const (
	// Stage 2 b31fa7f6 and bddf4541. Only readChannel selects a profile.
	legacyAuraVersion       = "1.0.0b18.r20261203-2"
	startupRulesAuraVersion = "1.0.0b21.3-1"

	// startupRulesRevision bumps whenever startup.go, tree.go, or gaps.go
	// interpretation changes for the same aura version, invalidating stale
	// disk caches.
	startupRulesRevision = 6

	t6050GPUReservedAll = (1 << 6) - 1
)

// A rebuild can change a handoff without changing the package version.
// Compare all three archive digests from the package index. No bootloader
// archive is downloaded or executed by labd.
type startupProfile struct {
	kernel, aura, uboot          string
	kernelSHA, auraSHA, ubootSHA string
}

var auditedProfiles = [...]startupProfile{
	{kernel: "7.3.0.aurora23-1", aura: startupRulesAuraVersion, uboot: "2026.07.aurora13-1",
		kernelSHA: "85f4017f1a26cdb97db8f374c4bdb0fb68bb21aa3b913717d10aaae025f64365",
		auraSHA:   "fed8f2c675d99996cebd49d8ae98ef5b03ddbdc431f8d96e505de9b510c9baa6",
		ubootSHA:  "6b3b922530a644b39c31b98fcba3bb389866795f37b2ef46331ebf5ddca45bce",
	},
	{kernel: "7.3.0.aurora24-1", aura: startupRulesAuraVersion, uboot: "2026.07.aurora13-1",
		kernelSHA: "0cf930ff11385ad0e702f917c5b686bcc8d59ececc715ac9b3cd79ad0d810c90",
		auraSHA:   "fed8f2c675d99996cebd49d8ae98ef5b03ddbdc431f8d96e505de9b510c9baa6",
		ubootSHA:  "6b3b922530a644b39c31b98fcba3bb389866795f37b2ef46331ebf5ddca45bce",
	},
	{kernel: "7.3.0.aurora11-1", aura: legacyAuraVersion, uboot: "2026.07.aurora12-1",
		kernelSHA: "f5fae80793cca26efcf8a29b3aa31d2df1986c19f3c56bbf8a4e6ac7477689d6",
		auraSHA:   "dd0fabe896b1d55e0328b1e73484664c9d549133403610baa83202f70123c552",
		ubootSHA:  "efece48049f225beb263e3b600e39c19c6df3603ae06171cce161118926926b9",
	},
}

func (p startupProfile) audited() bool { return slices.Contains(auditedProfiles[:], p) }

// kernelAudited ignores the loaders. Hardware missing from the kernel package
// stays missing when only aura or U-Boot changes.
func (p startupProfile) kernelAudited() bool {
	return slices.ContainsFunc(auditedProfiles[:], func(a startupProfile) bool {
		return a.kernel == p.kernel && a.kernelSHA == p.kernelSHA
	})
}

// Only disabled nodes can have a predicted startup path. A handoff
// depends on runtime checks even without a specific firmware, HDMI
// or opt-in condition. Never infer that a driver bound or a test passed.
func applyStartup(file *BoardFile, facts treeFacts, aura string) {
	if file.GPU == "disabled" {
		if state := startupGPUState(file.SoC, file.Board, facts); state != "" {
			// b18 admits the T6031 14.8.3 image only. Its G17S lookup
			// also lacks b21's generic apple,agx-t6050 fallback.
			if aura == legacyAuraVersion {
				switch file.SoC {
				case "t6031":
					state = "startup-14"
				case "t6050":
					if !hasAny(facts.gpuCompat, "apple,agx-g17s", "apple,agx-g17c") {
						state = "disabled"
					}
				}
			}
			file.GPU = state
		}
	}
	if file.Display == "disabled" {
		if state := startupDisplayState(file.SoC, file.Board, facts); state != "" {
			// b18 has no HDMI scanout selector or native T8152 panel handoff.
			if aura != legacyAuraVersion || (state != "startup-hdmi" && file.SoC != "t8152") {
				file.Display = state
				if !facts.hasPanel {
					file.DisplayEndpoint = "external"
				}
			}
		}
	}
	// Both loaders prefer the firmware-specific 25G83 tree. J615
	// needs an explicit opt-in on that profile (src/t8122_25g83.h).
	if file.Board == "j615" && file.SoC == "t8122" {
		if file.GPU == "startup" {
			file.GPU = "startup-25g83"
		}
		if file.Display == "startup" {
			file.Display = "startup-25g83"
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
//   - t8122 (all boards, including Airs j613/j615, MBP j504, and iMacs j433/j434):
//     aura b21.3 sets m3_air_switches with boards=NULL (src/kboot.c:458,476,528-547);
//     14.8.3 uses dt_set_gpu_t8122_select/g15_soc_t8122_standin (src/kboot_gpu.c:2188-2204,
//     2811-2833,5596-5606; powered identity at src/kboot_gpu_t8122_power.c:73-86) and
//     27.2 uses dt_set_gpu_t8122_26/t8122_target (src/kboot_gpu26.c:112-122,880-895),
//     all matching apple,agx-t8122 with no board list.
//   - t6030 (j514s, j516s): apple,agx-t6030 on 14.8.3 / 27.2
//   - t6031 (j514c, j516c): apple,agx-t6031 on 14.8.3 / 27.2
//   - t6034 (j514m, j516m): apple,agx-t6034 on 14.8.3 only ("startup-14"; stays off on 27.x;
//     src/kboot.c:468,480, src/kboot_t6031.c:27-30, src/kboot_gpu.c:2267-2286,3049-3061)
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
//   - t8122 (all boards, including j433/j434 iMacs): aura dcp_soc_t8122 has boards=NULL
//     (src/kboot_display_handoff.c:337-379,2359-2367; PMP facts at src/kboot_pmp_t8122.c:49-50,
//     303-306) and display-gate.c gate_t8122 (drivers/soc/apple/display-gate.c:277-298)
//     enables apple,t8122-dcp on both 14.x and 27.2 with no board list.
//   - t6030, t6031, t6040, t6041: aura publishes the handoff marker
//     (kboot_display_handoff.c) and linux-aurora's early display gate
//     (drivers/soc/apple/display-gate.c) sets status = "okay".
//   - t6034 (j514m, j516m): 14.8.3 firmware only ("startup-14"); both shipped DTBs
//     use apple,t6034-dcp, matching dcp_soc_t6034 (src/kboot_display_handoff.c:466-486,
//     boards=NULL, 14.7 row only) and gate_t6034 (drivers/soc/apple/display-gate.c:337-357).
//     On 27.x aura does not publish the handoff and dcp.c refuses apple,t6034-dcp.
//   - t8140 (dt_set_display_t8140), t8142 (ESP Stage 2 dt_set_display_t8142),
//     t6050 (t6050_handoff), t8152 (dt_set_t8152_dcp_handoff with aurora,minimal-boot
//     and dcp, disp0, and disp0-piodma/disp0_piodma aliases; aura b31fa7f6
//     src/kboot.c:10263-10267,10305-10307,10334-10336,10343-10349,16009-16018 and
//     src/kboot_display_t8142.c:28-39): aura sets status = "okay" directly on the
//     panel DCP, display-subsystem, disp0-piodma, and their DART nodes.
//   - Panel-less desktop external DCP nodes (!facts.hasPanel):
//   - t6050 desktops (j775c, j775d): requires chassis-type = "desktop", no
//     dcp+disp0 aliases (which take the internal panel path), and a disabled
//     apple,display-subsystem node with a valid non-empty iommus list (len >= 8,
//     len % 8 == 0; excludes j873s, which has no display-subsystem, and non-desktop
//     or malformed trees). aura t6050_headless_handoff() + t6050_ext_one() set
//     status = "okay" on apple,t6050-dcpext. Desktops whose display-subsystem lists
//     a single stream-0 IOMMU (8 bytes, e.g. j775d) match t6050_headless_engine()
//     (kboot_display_handoff.c:6941-6944) and get "startup". Multi-IOMMU desktops
//     (j775c, 16 bytes) fail t6050_headless_engine() and only enter
//     t6050_headless_handoff() when aura drove HDMI at boot (t6050_scanout_engine(),
//     kboot_display_handoff.c:6971-6983,7133-7136), so they get "startup-hdmi".
//   - t6040/t6041 desktops (j773s, j575c): aura t6041_ext_handoffs() + display-gate.c
//     enable apple,t6041-dcpext (internal apple,t6041-dcp stays off on desktops).
//   - t8132 desktop (j773g; excludes all-in-one iMacs j623/j624): aura dt_set_dcpext_handoff()
//     and display-gate.c gate_t8132_run() enable apple,t8132-dcpext.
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
			if facts.minimalBoot && facts.hasDCPAlias && facts.hasDisp0Alias && facts.hasDisp0PiodmaAlias &&
				hasAny(compat, "apple,t8152-dcp") {
				return "startup"
			}
		}
		return ""
	}

	compat := facts.extDisplayCompat
	switch soc {
	case "t6050":
		if facts.chassisType == "desktop" &&
			!(facts.hasDCPAlias && facts.hasDisp0Alias) &&
			facts.disabledDisplaySubsystem &&
			hasAny(compat, "apple,t6050-dcpext") {
			if facts.singleDisplaySubsystemIOMMU {
				return "startup"
			}
			return "startup-hdmi"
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
