package modelkernel

import "github.com/omacom/omarchy-maclab/internal/api"

// SHA-256 of the entire signed envelope, verified against the installer's
// Release/trust-root.ed25519.pub. Sequence 1798740258 binds the installer,
// enabled boards, engine, installer_data.json and image. Any reissue needs
// review, including a different image offered by the same installer.
const (
	edgeCatalog     = "https://github.com/omacom/omarchy-mac-installer/releases/download/catalog-edge/catalog-edge.signed.json"
	reviewedCatalog = "97f225feb6937dd4207d3148a1a134089eedf1eadcd790a891cfac5572a596f3"
)

func reviewedPackages(c ChannelKernel) bool {
	// StartupRules already checks all three kernel and loader digests.
	return c.Channel == "edge" && !c.Stale && c.StartupRules &&
		c.Version == "7.3.0.aurora24-1" && c.Kernel == "7.3.0-24-1-ARCH" &&
		c.BootPackage == "20261231-1" && c.BootSHA256 == "febc778a35eb0f1b9d9e16834d2cba2aecad872723d6b32fac3fb665269b25bc" &&
		c.PolicyPackage == "0.2.14-8" && c.PolicySHA256 == "92c0558e63d121aef3f29ed6539308e1a00e0e4ee77e4b9cb9be9126145b10d5"
}

func installDefaults(c ChannelKernel, digest string) *api.InstallDefaults {
	if digest != reviewedCatalog || !reviewedPackages(c) {
		return nil
	}
	d := &api.InstallDefaults{
		Installer: "2.5.0", Image: "omarchy-mac-edge-2026.12.31-cde48cfd521b-6e0e9a2a2152",
		CatalogSHA256: digest, DeepSleep: make(map[string]api.SleepDefault),
	}
	for _, tree := range c.Trees {
		p := stockSleep(tree)
		if p.SoC == tree.SoC && p.Firmware != "" {
			d.DeepSleep[tree.Board] = p
		}
	}
	return d
}

// Reviewed outcomes of Installer v2.5.0 NativeInstallPlanner and the signed
// omarchy-mac sep-readonly sleep_models table, in first-match order on
// Aurora 24. These are stock profiles, never observations of a running Mac.
// Keep the system firmware floor separate from the installed startup image.
func stockSleep(tree BoardFile) api.SleepDefault {
	const (
		on      = "Enabled on a new installation with no manual overrides."
		charger = " Requires the MagSafe charger fix in the shipped tree. Without it, the policy falls back to opt-in."
		unready = "The package marks deep sleep as unfinished on this model."
		noRule  = "No matching deep sleep rule in the released package."
	)
	var p api.SleepDefault
	set := func(soc, fw, state, why string) {
		p = api.SleepDefault{SoC: soc, Firmware: fw, State: state, Reason: why}
	}
	switch tree.Board {
	case "j313", "j293":
		below := "Below that version, opt-in is available."
		if tree.Board == "j293" {
			below = "Below that version, deep sleep is blocked."
		}
		set("t8103", "13.5", "conditional", "Requires system firmware from macOS 27.0 or later (20457.1.29 or newer). "+below)
	case "j314s":
		set("t6000", "13.5", "varies", "8 CPU cores allow opt-in. Both 10-core variants are blocked due to restarts. Unknown CPU count is unresolved.")
		p.ByCPU = map[string]string{"8": "opt-in", "10": "off"}
	case "j316s":
		set("t6000", "13.5", "off", "Blocked due to restarts on 10-core M1 Pro Macs.")
	case "j314c", "j316c":
		set("t6001", "13.5", "default", on)
	case "j413", "j415":
		set("t8112", "13.5", "default", on+charger)
	case "j493":
		set("t8112", "13.5", "off", "The package marks deep sleep as untested.")
	case "j414s", "j416s":
		set("t6020", "13.5", "default", on)
	case "j414c", "j416c":
		set("t6021", "13.5", "default", on)
	case "j613", "j615", "j516s", "j516c":
		soc := map[string]string{"j613": "t8122", "j615": "t8122", "j516s": "t6030", "j516c": "t6031"}
		set(soc[tree.Board], "14.8.3", "off", "Blocked with shipped firmware. Opt-in on 27.2.")
	case "j504", "j514s", "j514c":
		soc := map[string]string{"j504": "t8122", "j514s": "t6030", "j514c": "t6031"}
		set(soc[tree.Board], "14.8.3", "off", unready)
	case "j514m", "j516m":
		set("t6034", "14.8.3", "off", unready+" Installer 2.5.0 blocks 27.2.")
	case "j604":
		set("t8132", "26.6.2", "default", on+" Also on by default with 27.2.")
	case "j713", "j715":
		set("t8132", "26.6.2", "default", on+" Switching to 27.2 requires opt-in.")
	case "j614s", "j616s":
		set("t6040", "26.6.2", "default", on+" Switching to 27.2 requires opt-in.")
	case "j614c", "j616c":
		set("t6041", "26.6.2", "opt-in", "Requires manual enablement. On by default with 27.2.")
	case "j700":
		set("t8140", "26.6.2", "opt-in", "Requires manual enablement.")
	case "j813", "j815":
		set("t8142", "27.2", "default", on+charger)
	case "j704":
		set("t8142", "27.2", "unknown", noRule)
	case "j714s", "j714c", "j716c", "k114s", "k116s":
		set("t6050", "27.2", "unknown", noRule)
	case "j804":
		set("t8152", "27.2", "unknown", noRule)
	case "j716s", "k114c", "k116c":
		set("t6050", "27.2", "absent", "No sleep controller in the shipped kernel.")
	}
	if p.State == "default" || p.State == "opt-in" || p.State == "conditional" || p.State == "varies" {
		if tree.Sleep != "listed" {
			return api.SleepDefault{}
		}
		p.Reason += " Requires a successful boot handoff with a sleep mailbox."
	}
	return p
}
