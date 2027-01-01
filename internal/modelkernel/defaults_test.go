package modelkernel

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func stockChannel() ChannelKernel {
	return ChannelKernel{
		Channel: "edge", StartupRules: true, Kernel: "7.3.0-24-1-ARCH",
		Version: "7.3.0.aurora24-1", SHA256: auditedProfiles[1].kernelSHA,
		Aura: auditedProfiles[1].aura, UBoot: auditedProfiles[1].uboot,
		BootPackage: "20261231-1", BootSHA256: "febc778a35eb0f1b9d9e16834d2cba2aecad872723d6b32fac3fb665269b25bc",
		PolicyPackage: "0.2.14-8", PolicySHA256: "92c0558e63d121aef3f29ed6539308e1a00e0e4ee77e4b9cb9be9126145b10d5",
	}
}

func TestStockSleepProfiles(t *testing.T) {
	c := stockChannel()
	for _, group := range []struct{ chip, boards string }{
		{"t8103", "j313 j293 j274"}, {"t6000", "j314s j316s"}, {"t6001", "j314c j316c"},
		{"t8112", "j413 j415 j493"}, {"t6020", "j414s j416s"}, {"t6021", "j414c j416c"},
		{"t8122", "j613 j615 j504"}, {"t6030", "j514s j516s"}, {"t6031", "j514c j516c"}, {"t6034", "j514m j516m"},
		{"t8132", "j604 j713 j715"}, {"t6040", "j614s j616s"}, {"t6041", "j614c j616c"}, {"t8140", "j700"},
		{"t8142", "j813 j815 j704"}, {"t6050", "j714s j714c j716c k114s k116s j716s k114c k116c"}, {"t8152", "j804"},
	} {
		for _, b := range strings.Fields(group.boards) {
			sleep := "listed"
			switch b {
			case "j514c", "j514m", "j516m":
				sleep = "disabled"
			case "j716s", "k114c", "k116c":
				sleep = ""
			}
			c.Trees = append(c.Trees, BoardFile{Board: b, SoC: group.chip, Sleep: sleep})
		}
	}
	got := installDefaults(c, reviewedCatalog).DeepSleep
	if cpu := got["j314s"].ByCPU; len(cpu) != 2 || cpu["8"] != "opt-in" || cpu["10"] != "off" {
		t.Errorf("wrong J314S policy: %v", cpu)
	}
	if len(got) != 42 {
		t.Fatalf("expected 42 MacBook profiles, got %d", len(got))
	}
	for _, g := range []struct{ fw, state, boards string }{
		{"13.5", "conditional", "j313 j293"}, {"13.5", "varies", "j314s"}, {"13.5", "off", "j316s j493"},
		{"13.5", "default", "j314c j316c j413 j415 j414s j414c j416s j416c"},
		{"14.8.3", "off", "j613 j615 j504 j514s j516s j514c j514m j516c j516m"},
		{"26.6.2", "default", "j604 j713 j715 j614s j616s"}, {"26.6.2", "opt-in", "j614c j616c j700"},
		{"27.2", "default", "j813 j815"}, {"27.2", "unknown", "j704 j714s j714c j716c k114s k116s j804"},
		{"27.2", "absent", "j716s k114c k116c"},
	} {
		for _, b := range strings.Fields(g.boards) {
			p := got[b]
			if p.Firmware != g.fw || p.State != g.state || p.Reason == "" {
				t.Errorf("%s: %+v", b, p)
			}
		}
	}
	for b, text := range map[string]string{"j413": "MagSafe", "j815": "MagSafe", "j614s": "27.2 requires opt-in", "j614c": "default with 27.2", "j314s": "10-core", "j313": "opt-in", "j293": "blocked"} {
		if !strings.Contains(got[b].Reason, text) {
			t.Errorf("%s: %s", b, got[b].Reason)
		}
	}
}

func TestStockSleepRequiresReviewedRelease(t *testing.T) {
	c := stockChannel()
	c.Trees = []BoardFile{{Board: "j614s", SoC: "t6040", Sleep: "listed"}}
	c.Defaults = installDefaults(c, reviewedCatalog)
	if installDefaults(c, "new installer or image") != nil {
		t.Fatal("accepted a different catalog")
	}
	for _, change := range []func(*ChannelKernel){
		func(c *ChannelKernel) { c.Channel = "stable" }, func(c *ChannelKernel) { c.Channel = "rc" },
		func(c *ChannelKernel) { c.Stale = true }, func(c *ChannelKernel) { c.StartupRules = false },
		func(c *ChannelKernel) { c.Kernel = "7.3.0-23-1-ARCH" }, func(c *ChannelKernel) { c.PolicySHA256 = "rebuilt" },
		func(c *ChannelKernel) { c.BootSHA256 = "rebuilt" }, func(c *ChannelKernel) { c.PolicyPackage = "next" },
	} {
		other := c
		change(&other)
		if installDefaults(other, reviewedCatalog) != nil {
			t.Errorf("unreviewed release %+v", other)
		}
	}
	path := filepath.Join(t.TempDir(), "cache")
	if err := saveDiskCache(path, []ChannelKernel{c}); err != nil {
		t.Fatal(err)
	}
	if saved, ok := loadDiskCache(path); !ok || saved[0].Defaults != nil {
		t.Fatal("stale defaults at restart")
	}
	c.Trees = []BoardFile{{Board: "j614s", SoC: "t6041", Sleep: "listed"}, {Board: "j413", SoC: "t8112", Sleep: "disabled"}}
	if len(installDefaults(c, reviewedCatalog).DeepSleep) != 0 {
		t.Fatal("mismatched chip or controller")
	}
}

func TestPolicyOnlyRefresh(t *testing.T) {
	c := stockChannel()
	c.Trees = []BoardFile{{Board: "j614s", Model: "MacBook Pro", SoC: "t6040", Sleep: "listed"}}
	c.Defaults = installDefaults(c, reviewedCatalog)
	files := map[string][]byte{}
	entry := func(name, version, sha string) {
		files[name+"-"+version+"/desc"] = []byte("%NAME%\n" + name + "\n\n%VERSION%\n" + version + "\n\n%SHA256SUM%\n" + sha + "\n\n%FILENAME%\n" + name + "-" + version + "-aarch64.pkg.tar.zst\n\n")
	}
	entry("linux-aurora", c.Version, c.SHA256)
	entry("aura", c.Aura, auditedProfiles[1].auraSHA)
	entry("uboot-aurora", c.UBoot, auditedProfiles[1].ubootSHA)
	entry("omarchy-mac-boot", c.BootPackage, c.BootSHA256)
	entry("omarchy-mac", "next", "changed")
	db := archiveEntries(t, files)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/omarchy.db" {
			t.Errorf("unexpected download %s", r.URL.Path)
		}
		w.Write(db)
	}))
	defer srv.Close()
	got, err := readChannel(t.Context(), srv.Client(), srv.URL+"/", map[cacheKey]ChannelKernel{treeCacheKey(c): c})
	if err != nil || got.Defaults != nil || got.PolicyPackage != "next" || got.PolicySHA256 != "changed" || got.BootSHA256 != c.BootSHA256 || !got.StartupRules || len(got.Trees) != 1 {
		t.Fatalf("policy-only refresh: %+v, %v", got, err)
	}
}
