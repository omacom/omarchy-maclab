package modelkernel

import (
	"crypto/sha256"
	"fmt"
	"strings"
	"testing"
)

func TestReviewSeparatesUnreviewedBuildFromPossibleStartup(t *testing.T) {
	loader := auditedProfiles[0]
	tree := makeBoardDTB(boardSpec{model: "Apple MacBook Air", gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t8122"}})
	pkg := archiveEntries(t, map[string][]byte{
		"usr/lib/modules/next-ARCH/dtbs/t8122-j613.dtb": tree,
		".BUILDINFO": []byte("pkgbuild_sha256sum = " + strings.Repeat("c", 64) + "\n"),
	})
	db := func(auraSHA string) []byte {
		entries := map[string][]byte{}
		add := func(name, version, sha string) {
			entries[name+"-"+version+"/desc"] = []byte(fmt.Sprintf("%%NAME%%\n%s\n\n%%VERSION%%\n%s\n\n%%SHA256SUM%%\n%s\n\n%%FILENAME%%\n%s-%s-aarch64.pkg.tar.zst\n\n", name, version, sha, name, version))
		}
		add("linux-aurora", "next", fmt.Sprintf("%x", sha256.Sum256(pkg)))
		add("aura", loader.aura, auraSHA)
		add("uboot-aurora", loader.uboot, loader.ubootSHA)
		add("omarchy-mac-boot", "new", strings.Repeat("a", 64))
		return archiveEntries(t, entries)
	}
	index := db(loader.auraSHA)
	r, err := ReviewPackage(index, pkg)
	if err != nil || r.Channel.StartupRules || !r.KnownLoaders || len(r.Projected) != 1 || r.Projected[0].GPU != "startup" ||
		r.Channel.Trees[0].GPU != "disabled" || r.Raw[0].GPU != "disabled" || r.RecipeSHA != strings.Repeat("c", 64) {
		t.Fatalf("unreviewed kernel: %+v %v", r, err)
	}
	changed, err := ReviewPackage(db(strings.Repeat("b", 64)), pkg)
	if err != nil || changed.KnownLoaders || changed.Projected != nil || changed.Channel.StartupRules {
		t.Fatalf("changed loader digest: %+v %v", changed, err)
	}
	if _, err = ReviewPackage(index, append(pkg, 1)); err == nil {
		t.Error("accepted corrupt archive")
	}
}

func TestKernel24ReviewRequiresEveryPin(t *testing.T) {
	p := startupProfile{kernel: "7.3.0.aurora24-1", aura: startupRulesAuraVersion, uboot: "2026.07.aurora13-1",
		kernelSHA: "0cf930ff11385ad0e702f917c5b686bcc8d59ececc715ac9b3cd79ad0d810c90",
		auraSHA:   "fed8f2c675d99996cebd49d8ae98ef5b03ddbdc431f8d96e505de9b510c9baa6",
		ubootSHA:  "6b3b922530a644b39c31b98fcba3bb389866795f37b2ef46331ebf5ddca45bce"}
	if !p.audited() {
		t.Fatal("reviewed release missing")
	}
	for _, field := range []*string{&p.kernel, &p.aura, &p.uboot, &p.kernelSHA, &p.auraSHA, &p.ubootSHA} {
		original := *field
		*field = "unknown"
		if p.audited() {
			t.Error("unexpected matching profile")
		}
		*field = original
	}
}

func TestReviewVariantsAndCompiledPrerequisites(t *testing.T) {
	tree := func(remove bool, handle uint32) []byte {
		d := newDTB()
		d.begin("")
		d.begin("sleep-controller@1")
		d.propStrings("compatible", "apple,t6001-sleep")
		if !remove {
			d.propEmpty("apple,sleep-tested")
			d.propEmpty("apple,sleep-default-s2idle")
		}
		d.propU32s("apple,sep-dart", handle)
		d.end()
		for i := range 4 {
			d.begin(fmt.Sprintf("usb-pd@%d", i))
			if !remove {
				d.propEmpty("apple,sleep-ssps")
			}
			d.end()
		}
		d.begin("iommu@2")
		d.propU32s("phandle", handle)
		d.propStrings("status", "disabled")
		d.end()
		d.begin("dcp@3")
		d.propU32s("apple,sleep-power-args", 17)
		d.end()
		d.end()
		return d.bytes()
	}
	base := "usr/lib/modules/next-ARCH/dtbs/t6001-j316c"
	pkg := archiveEntries(t, map[string][]byte{
		base + ".dtb": tree(false, 1), base + "-fw27.dtb": tree(true, 2),
		base + "-25g83.dtb": tree(false, 3),
	})
	c := ChannelKernel{SHA256: fmt.Sprintf("%x", sha256.Sum256(pkg))}
	var r Review
	out, err := inspectPackage(c, startupProfile{}, pkg, &r)
	if err != nil || len(out.Trees) != 1 || len(r.Raw) != 1 || len(r.Compiled) != 3 {
		t.Fatalf("variant leaked or missing: %+v %v", r, err)
	}
	standard, variant := r.Compiled["j316c"], r.Compiled["j316c-fw27"]
	if r.Raw[0].Sleep != "listed" || variant["Sleep"][0] != "listed" ||
		len(standard["apple,sleep-ssps"]) != 4 || len(variant["apple,sleep-ssps"]) != 0 ||
		len(standard["apple,sleep-tested"]) != 1 || len(standard["apple,sleep-default-s2idle"]) != 1 ||
		len(variant["apple,sleep-tested"])+len(variant["apple,sleep-default-s2idle"]) != 0 {
		t.Fatalf("same controller status hid a property change: %+v", r.Compiled)
	}
	for _, props := range r.Compiled {
		if props["apple,sep-dart"][0] != "/sleep-controller@1=/iommu@2 [disabled]" ||
			props["apple,sleep-power-args"][0] != "/dcp@3=00000011" {
			t.Fatalf("lost target or argument bytes: %+v", props)
		}
	}
	if err := r.compare(tree(false, 4), &BoardFile{Board: "j316c-fw27"}); err == nil {
		t.Fatal("accepted duplicate variant")
	}
}
