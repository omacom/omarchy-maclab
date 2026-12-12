package agent

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

const candidateKG = "root=UUID=abcd rootflags=subvol=@,compress=zstd rd.luks.name=1111=root rd.luks.key=1111=/etc/cryptsetup-keys.d/root.key quiet splash"

type fakeCandidateMac struct {
	t     *testing.T
	h     *candidateHost
	calls [][]string
	envs  map[string][]string
	fail  map[string]error
	krel  string // the kernel the set's linux package installs
	// journal is what the candidate's journal holds when read back: "" is a
	// candidate that never ran.
	journal string
	// bootBin builds what update-m1n1 writes from its env's parts; nil
	// builds it as update-m1n1 does.
	bootBin func(m1n1, dtbs, uboot []byte) []byte
}

func newCandidateMac(t *testing.T) *fakeCandidateMac {
	t.Helper()
	dir := t.TempDir()
	top := filepath.Join(dir, "top")
	at := filepath.Join(top, "@")
	for _, d := range []string{"etc", "usr/lib/modules/7.2.11-kg/", "var/log"} {
		os.MkdirAll(filepath.Join(at, d), 0o755)
	}
	os.WriteFile(filepath.Join(at, "usr/lib/modules/7.2.11-kg/vmlinuz"), []byte("kg"), 0o644)
	os.WriteFile(filepath.Join(at, "etc/fstab"), []byte(
		"UUID=abcd / btrfs rw,relatime,compress=zstd,subvol=/@ 0 0\n"+
			"UUID=abcd /home btrfs rw,subvol=/@home 0 0\n"+
			"UUID=abcd /var/log btrfs rw,subvol=/@log 0 0\n"), 0o644)
	esp := filepath.Join(dir, "esp")
	os.MkdirAll(filepath.Join(esp, "m1n1"), 0o755)
	os.WriteFile(filepath.Join(esp, "m1n1", "boot.bin"), []byte("old boot.bin"), 0o644)
	f := &fakeCandidateMac{t: t, envs: map[string][]string{}, fail: map[string]error{}, krel: "7.3.0-cand", journal: "candidate journal line\n"}
	scratch := filepath.Join(dir, "scratch")
	os.MkdirAll(scratch, 0o700)
	f.h = &candidateHost{
		Top:        top,
		RootSource: "/dev/mapper/root[/@]",
		Lim:        testLimine(t),
		KnownGood:  &KnownGood{Kernel: "7.2.11-kg", Cmdline: candidateKG},
		GUIUser:    "volunteer",
		M1N1Dir:    filepath.Join(esp, "m1n1"),
		PacmanDB:   filepath.Join(dir, "pacman-local"),
		WorkDir:    filepath.Join(dir, "work"),
		DRMDir:     filepath.Join(dir, "drm"),
		Fetch: func(ctx context.Context, sha, dst string) error {
			return errors.New("no labd in this test")
		},
		UKI: ukiWriter{ScratchRoot: scratch,
			Lock: func() (func(), error) { return func() {}, nil },
			Space: func(p string) (ukiSpace, error) {
				dev := uint64(1)
				if strings.HasPrefix(p, scratch) {
					dev = 2
				}
				return ukiSpace{Available: 1 << 30, Allocation: 4096, Device: dev}, nil
			}},
		Run: f.run,
	}
	return f
}

func (f *fakeCandidateMac) run(ctx context.Context, env []string, name string, args ...string) ([]byte, error) {
	call := append([]string{name}, args...)
	f.calls = append(f.calls, call)
	f.envs[name] = env
	if err := f.fail[name]; err != nil {
		return []byte("it broke"), err
	}
	switch name {
	case "btrfs":
		switch {
		case args[1] == "snapshot":
			src, dst := args[2], args[3]
			return nil, copyTree(src, dst)
		case args[1] == "delete":
			return nil, os.RemoveAll(args[2])
		}
	case "pacman":
		root := args[slices.Index(args, "--sysroot")+1]
		mods := filepath.Join(root, "usr/lib/modules", f.krel)
		os.MkdirAll(mods, 0o755)
		os.WriteFile(filepath.Join(mods, "vmlinuz"), []byte("new kernel"), 0o644)
		os.WriteFile(filepath.Join(mods, "pkgbase"), []byte("linux-asahi\n"), 0o644)
		db := filepath.Join(root, "var/lib/pacman/local/linux-asahi-1")
		os.MkdirAll(db, 0o755)
		os.WriteFile(filepath.Join(db, "desc"), []byte("%NAME%\nlinux-asahi\n\n%VERSION%\n1\n\n"), 0o644)
		os.WriteFile(filepath.Join(db, "files"), []byte("%FILES%\nusr/\nusr/lib/\nusr/lib/modules/\nusr/lib/modules/"+f.krel+"/\nusr/lib/modules/"+f.krel+"/pkgbase\nusr/lib/modules/"+f.krel+"/vmlinuz\n\n"), 0o644)
		boot := filepath.Join(root, "usr/lib/asahi-boot")
		os.MkdirAll(boot, 0o755)
		os.WriteFile(filepath.Join(boot, "m1n1.bin"), testM1N1, 0o644)
		os.WriteFile(filepath.Join(boot, "u-boot-nodtb.bin"), testUBoot, 0o644)
		os.MkdirAll(filepath.Join(mods, "dtbs"), 0o755)
		os.WriteFile(filepath.Join(mods, "dtbs", "t6021-j416c.dtb"), testDTB(100), 0o644)
		os.WriteFile(filepath.Join(mods, "dtbs", "t6021-j414c.dtb"), testDTB(64), 0o644)
	case "mkinitcpio":
		out := args[slices.Index(args, "-U")+1]
		return nil, os.WriteFile(out, []byte("uki for "+strings.Join(args, " ")), 0o644)
	case "update-m1n1":
		get := func(k string) string {
			for _, e := range env {
				if v, ok := strings.CutPrefix(e, k+"="); ok {
					return v
				}
			}
			return ""
		}
		m, err := os.ReadFile(get("M1N1"))
		if err != nil {
			return nil, err
		}
		u, err := os.ReadFile(get("U_BOOT"))
		if err != nil {
			return nil, err
		}
		paths, _ := filepath.Glob(get("DTBS"))
		var dtbs []byte
		for _, p := range paths {
			b, _ := os.ReadFile(p)
			dtbs = append(dtbs, b...)
		}
		build := f.bootBin
		if build == nil {
			build = func(m, d, u []byte) []byte { return testBootBin(m, d, u, "chosen.foo=1\n") }
		}
		return nil, os.WriteFile(args[0], build(m, dtbs, u), 0o644)
	case "journalctl":
		if f.journal == "" {
			return []byte("-- No entries --\n"), nil
		}
		return []byte(f.journal), nil
	}
	return nil, nil
}

var (
	testM1N1  = bytes.Repeat([]byte{0x09, 0x06, 0x80, 0xd2}, 256)
	testUBoot = bytes.Repeat([]byte("u-boot "), 300)
)

// testDTB is a device tree of n bytes: its header's magic and totalsize.
func testDTB(n int) []byte {
	b := make([]byte, n)
	binary.BigEndian.PutUint32(b, 0xd00dfeed)
	binary.BigEndian.PutUint32(b[4:], uint32(n))
	return b
}

// testBootBin is update-m1n1's boot.bin: m1n1, the device trees, U-Boot
// gzipped and the m1n1.conf options.
func testBootBin(m1n1, dtbs, uboot []byte, conf string) []byte {
	var z bytes.Buffer
	w := gzip.NewWriter(&z)
	w.Write(uboot)
	w.Close()
	out := append(append(append([]byte{}, m1n1...), dtbs...), z.Bytes()...)
	return append(out, conf...)
}

func (f *fakeCandidateMac) ran(name string) []string {
	for _, c := range f.calls {
		if c[0] == name {
			return c
		}
	}
	return nil
}

func copyTree(src, dst string) error {
	return filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		out := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(out, 0o755)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		return os.WriteFile(out, b, info.Mode())
	})
}

func candidatePkg(t *testing.T, name, body string) api.CandidatePackage {
	t.Helper()
	p := filepath.Join(t.TempDir(), name+"-1-aarch64.pkg.tar.zst")
	os.WriteFile(p, []byte(body), 0o644)
	sum := sha256.Sum256([]byte(body))
	return api.CandidatePackage{Name: name, Version: "1", URL: p, SHA256: hex.EncodeToString(sum[:])}
}

func candidateArgs(t *testing.T, pkgs ...api.CandidatePackage) api.CandidateStageArgs {
	if len(pkgs) == 0 {
		pkgs = []api.CandidatePackage{candidatePkg(t, "linux-asahi", "kernel bytes"), candidatePkg(t, "mesa-aurora", "mesa bytes")}
	}
	return api.CandidateStageArgs{Set: api.CandidateSet{Name: "aurora-7.3", Packages: pkgs, GPUDriver: "aurora"}, BootTimeoutSec: 300}
}

func TestACandidateStageSnapshotsInstallsAndStagesAOneShotEntry(t *testing.T) {
	f := newCandidateMac(t)
	// An old candidate is replaced.
	os.MkdirAll(filepath.Join(f.h.Top, api.CandidateSubvolume, "stale"), 0o755)
	res, err := f.h.stage(context.Background(), "j1", candidateArgs(t))
	if err != nil {
		t.Fatal(err)
	}
	cand := filepath.Join(f.h.Top, api.CandidateSubvolume)
	want := [][]string{
		{"mount", "-o", "subvolid=5", "/dev/mapper/root", f.h.Top},
		{"btrfs", "subvolume", "delete", cand},
		{"btrfs", "subvolume", "snapshot", filepath.Join(f.h.Top, "@"), cand},
	}
	for i, w := range want {
		if !slices.Equal(f.calls[i], w) {
			t.Fatalf("call %d = %q, want %q", i, f.calls[i], w)
		}
	}
	pac := f.ran("pacman")
	if !slices.Equal(pac[:5], []string{"pacman", "--sysroot", cand, "-U", "--noconfirm"}) || len(pac) != 7 {
		t.Fatalf("pacman = %q", pac)
	}
	if _, err := os.Stat(filepath.Join(f.h.Top, "@", "usr/lib/modules", f.krel)); err == nil {
		t.Fatal("pacman changed @")
	}
	mk := f.ran("mkinitcpio")
	if mk == nil || mk[slices.Index(mk, "-r")+1] != cand || mk[slices.Index(mk, "-k")+1] != f.krel ||
		mk[slices.Index(mk, "--kernelimage")+1] != filepath.Join(cand, "usr/lib/modules", f.krel, "vmlinuz") {
		t.Fatalf("mkinitcpio = %q", mk)
	}
	if res.KernelRelease != f.krel || res.Entry != entryPrefix+"j1" || res.BootLoader {
		t.Fatalf("res = %+v", res)
	}
	fields := strings.Fields(res.Cmdline)
	for _, w := range []string{"rootflags=subvol=@lab-candidate,compress=zstd", "rd.luks.name=1111=root", "rd.luks.key=1111=/etc/cryptsetup-keys.d/root.key", "maclab.job=j1", labBootMarker} {
		if !slices.Contains(fields, w) {
			t.Errorf("cmdline %q lacks %q", res.Cmdline, w)
		}
	}
	if strings.Contains(res.Cmdline, "subvol=@,") {
		t.Errorf("cmdline still boots @: %q", res.Cmdline)
	}
	if _, err := os.Stat(filepath.Join(f.h.Lim.Stage, "j1", "uki.efi")); err != nil {
		t.Fatal(err)
	}
	conf, _ := os.ReadFile(f.h.Lim.Conf)
	if !strings.Contains(string(conf), "/"+entryPrefix+"j1\n") {
		t.Fatalf("limine.conf has no entry:\n%s", conf)
	}
	if !strings.Contains(string(conf), "//linux-aurora") {
		t.Fatal("known-good entry lost")
	}
	if f.ran("umount") == nil {
		t.Fatal("top level left mounted")
	}
}

func TestACandidateIsMutedAndKeepsItsJournalInItsOwnSubvolume(t *testing.T) {
	f := newCandidateMac(t)
	if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
		t.Fatal(err)
	}
	cand := filepath.Join(f.h.Top, api.CandidateSubvolume)
	read := func(p string) string {
		b, err := os.ReadFile(filepath.Join(cand, p))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	if wp := read("etc/wireplumber/wireplumber.conf.d/90-lab-candidate-mute.conf"); !strings.Contains(wp, "device.routes.default-sink-volume = 0.0") || !strings.Contains(wp, "device.restore-routes = false") {
		t.Fatalf("wireplumber: %s", wp)
	}
	if u := read("etc/systemd/user/lab-candidate-mute.service"); !strings.Contains(u, "wpctl set-mute @DEFAULT_AUDIO_SINK@ 1") {
		t.Fatalf("mute unit: %s", u)
	}
	if _, err := os.Lstat(filepath.Join(cand, "etc/systemd/user/default.target.wants/lab-candidate-mute.service")); err != nil {
		t.Fatal("mute unit not enabled")
	}
	if a := read("etc/systemd/system/lab-candidate-alsa-mute.service"); !strings.Contains(a, "amixer") {
		t.Fatalf("alsa unit: %s", a)
	}
	if j := read("etc/systemd/journald.conf.d/90-lab-candidate.conf"); !strings.Contains(j, "Storage=persistent") {
		t.Fatal(j)
	}
	if _, err := os.Stat(filepath.Join(cand, "var/log/journal")); err != nil {
		t.Fatal(err)
	}
	fstab := read("etc/fstab")
	if !strings.Contains(fstab, "subvol=/@lab-candidate 0 0") || strings.Contains(fstab, "subvol=/@ 0") {
		t.Fatalf("fstab root: %s", fstab)
	}
	if !strings.Contains(fstab, "# lab candidate: UUID=abcd /var/log") || !strings.Contains(fstab, "\nUUID=abcd /home") {
		t.Fatalf("fstab /var/log: %s", fstab)
	}
	if strings.TrimSpace(read(candidateMarker)) != "aurora-7.3" {
		t.Fatal("no marker")
	}
	// @ itself is untouched.
	if _, err := os.Stat(filepath.Join(f.h.Top, "@/etc/wireplumber")); err == nil {
		t.Fatal("@ was muted")
	}
}

func TestACandidateFileWithTheWrongSHA256IsRefusedBeforeAnythingChanges(t *testing.T) {
	f := newCandidateMac(t)
	p := candidatePkg(t, "linux-asahi", "kernel bytes")
	p.SHA256 = strings.Repeat("0", 64)
	_, err := f.h.stage(context.Background(), "j1", candidateArgs(t, p))
	if err == nil || !strings.Contains(err.Error(), "sha256") {
		t.Fatalf("err = %v", err)
	}
	if len(f.calls) != 0 {
		t.Fatalf("ran %q", f.calls)
	}
}

func TestAFailedInstallLeavesNoCandidateBehind(t *testing.T) {
	f := newCandidateMac(t)
	f.fail["pacman"] = errors.New("exit 1")
	if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err == nil {
		t.Fatal("staged")
	}
	if _, err := os.Stat(filepath.Join(f.h.Top, api.CandidateSubvolume)); err == nil {
		t.Fatal("candidate left behind")
	}
	if _, err := os.Stat(filepath.Join(f.h.Lim.Stage, "j1")); err == nil {
		t.Fatal("stage dir left behind")
	}
}

func TestABootLoaderInASetNeedsASighting(t *testing.T) {
	for _, name := range []string{"m1n1", "m1n1-aurora", "aura", "aura-git", "uboot-asahi", "uboot-aurora"} {
		f := newCandidateMac(t)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, name, "b"))
		_, err := f.h.stage(context.Background(), "j1", a)
		if err == nil || !strings.Contains(err.Error(), "Sighting") || len(f.calls) != 0 {
			t.Fatalf("%s: err = %v, calls %q", name, err, f.calls)
		}
	}
}

func TestABootLoaderSwapKeepsTheOldBootBinAndSaysHowToRestoreIt(t *testing.T) {
	f := newCandidateMac(t)
	a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "m1n1", "b"))
	a.Sighting = true
	res, err := f.h.stage(context.Background(), "j1", a)
	if err != nil {
		t.Fatal(err)
	}
	prev, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot-prev.bin"))
	now, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin"))
	want := testBootBin(testM1N1, append(testDTB(64), testDTB(100)...), testUBoot, "chosen.foo=1\n")
	if string(prev) != "old boot.bin" || !bytes.Equal(now, want) {
		t.Fatalf("prev %q, now %d bytes, want %d", prev, len(now), len(want))
	}
	if _, err := os.Stat(filepath.Join(f.h.M1N1Dir, "boot-candidate.bin")); err == nil {
		t.Error("the staged boot.bin was left behind")
	}
	cand := filepath.Join(f.h.Top, api.CandidateSubvolume)
	env := strings.Join(f.envs["update-m1n1"], " ")
	for _, w := range []string{
		"M1N1=" + filepath.Join(cand, "usr/lib/asahi-boot/m1n1.bin"),
		"U_BOOT=" + filepath.Join(cand, "usr/lib/asahi-boot/u-boot-nodtb.bin"),
		"DTBS=" + filepath.Join(cand, "usr/lib/modules", f.krel, "dtbs", "*.dtb"),
		"CONFIG=" + filepath.Join(cand, "etc/m1n1.conf"),
	} {
		if !strings.Contains(env, w) {
			t.Errorf("update-m1n1 env has no %s: %q", w, env)
		}
	}
	if c := f.ran("update-m1n1"); len(c) != 2 || c[1] != filepath.Join(f.h.WorkDir, "candidate-boot", "j1.bin") {
		t.Errorf("update-m1n1 ran as %q: it builds in WorkDir, never over boot.bin", c)
	}
	if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
		t.Fatal(err)
	}
	if now, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); string(now) != "old boot.bin" {
		t.Errorf("candidate_cleanup left boot.bin %d bytes, not the known-good one", len(now))
	}
	if !res.BootLoader || !strings.Contains(res.RestoreSteps, "cp boot-prev.bin boot.bin") || !strings.Contains(res.RestoreSteps, "diskutil mount") {
		t.Fatalf("res = %+v", res)
	}
}

func TestACandidateBootIsConfirmedWithTheDesktopTheGPUDriverAndNoFailedUnits(t *testing.T) {
	f := newCandidateMac(t)
	f.h.Cmdline = "root=UUID=abcd rootflags=subvol=@lab-candidate maclab.job=j1"
	drv := filepath.Join(t.TempDir(), "aurora")
	os.MkdirAll(drv, 0o755)
	os.MkdirAll(filepath.Join(f.h.DRMDir, "renderD128", "device"), 0o755)
	os.Symlink(drv, filepath.Join(f.h.DRMDir, "renderD128", "device", "driver"))
	base := f.h.Run
	failed := ""
	f.h.Run = func(ctx context.Context, env []string, name string, args ...string) ([]byte, error) {
		base(ctx, env, name, args...)
		switch {
		case name == "systemctl" && slices.Contains(args, "--failed"):
			return []byte(failed), nil
		case name == "systemctl":
			return []byte("active\n"), nil
		}
		return nil, nil
	}
	c, err := f.h.check(context.Background(), api.CandidateCheckArgs{GPUDriver: "aurora"})
	if err != nil || c.State != api.CandidateConfirmed || !c.Desktop {
		t.Fatalf("%+v %v", c, err)
	}
	failed = "foo.service loaded failed failed Foo\n"
	c, _ = f.h.check(context.Background(), api.CandidateCheckArgs{GPUDriver: "aurora"})
	if c.State != api.CandidateNotYet || !slices.Equal(c.FailedUnits, []string{"foo.service"}) {
		t.Fatalf("%+v", c)
	}
	failed = ""
	c, _ = f.h.check(context.Background(), api.CandidateCheckArgs{GPUDriver: "asahi"})
	if c.State != api.CandidateNotYet || !strings.Contains(strings.Join(c.Problems, " "), "asahi") {
		t.Fatalf("%+v", c)
	}
	f.h.Cmdline = candidateKG
	if _, err := f.h.check(context.Background(), api.CandidateCheckArgs{}); err == nil {
		t.Fatal("checked a known-good boot as a candidate")
	}
}

func TestBackOnKnownGoodTheCandidatesJournalIsReadFromItsSubvolume(t *testing.T) {
	f := newCandidateMac(t)
	if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
		t.Fatal(err)
	}
	f.h.Cmdline = candidateKG
	r, err := f.h.result(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	jc := f.ran("journalctl")
	if r.State != api.CandidateBootFailed || !strings.Contains(r.Journal, "candidate journal line") ||
		jc[slices.Index(jc, "-D")+1] != filepath.Join(f.h.Top, api.CandidateSubvolume, "var/log/journal") {
		t.Fatalf("%+v %q", r, jc)
	}
}

func TestCandidateCleanupDeletesTheSubvolumeAndEntryUnlessKept(t *testing.T) {
	for _, keep := range []bool{false, true} {
		f := newCandidateMac(t)
		if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
			t.Fatal(err)
		}
		if err := f.h.cleanup(context.Background(), "j1", keep); err != nil {
			t.Fatal(err)
		}
		_, err := os.Stat(filepath.Join(f.h.Top, api.CandidateSubvolume))
		if kept := err == nil; kept != keep {
			t.Fatalf("keep %v: subvolume kept %v", keep, kept)
		}
		conf, _ := os.ReadFile(f.h.Lim.Conf)
		if strings.Contains(string(conf), entryPrefix+"j1") {
			t.Fatal("entry left")
		}
		if _, err := os.Stat(filepath.Join(f.h.Lim.Stage, "j1")); err == nil {
			t.Fatal("stage dir left")
		}
	}
}

func TestStagingACandidateNeedsFullAccess(t *testing.T) {
	b, _ := json.Marshal(api.CandidateStageArgs{})
	if !needsFull(api.Command{Kind: api.CmdCandidateStage, Args: b}) {
		t.Fatal("candidate_stage runs at Qualification")
	}
}

func TestTheAuditLogSaysWhatACandidateBootDoes(t *testing.T) {
	b, _ := json.Marshal(candidateArgs(t))
	if d := describe(api.Command{Kind: api.CmdCandidateStage, Args: b}); !strings.Contains(d, "Package set aurora-7.3 (2 packages)") {
		t.Fatal(d)
	}
	if windowGated(api.CmdCandidateCleanup) || windowGated(api.CmdCandidateResult) || !windowGated(api.CmdCandidateStage) {
		t.Fatal("window gating")
	}
}

// pacman's hooks keep the running kernel's modules through a kernel upgrade
// (kernel-modules-hook: uname -r, which in pacman's chroot is the Known-good
// kernel), so the candidate still holds the Known-good release, pkgbase and
// vmlinuz included, and it sorts before the set's. The candidate boots the
// kernel the set's package installed, as pacman's database lists it.
func TestACandidateBootsTheKernelItsSetInstalledNotTheOneKeptForTheRunningSystem(t *testing.T) {
	f := newCandidateMac(t)
	os.WriteFile(filepath.Join(f.h.Top, "@/usr/lib/modules/7.2.11-kg/pkgbase"), []byte("linux-asahi\n"), 0o644)
	res, err := f.h.stage(context.Background(), "j1", candidateArgs(t))
	if err != nil {
		t.Fatal(err)
	}
	mk := f.ran("mkinitcpio")
	if res.KernelRelease != f.krel || mk[slices.Index(mk, "-k")+1] != f.krel {
		t.Fatalf("the candidate boots %s (mkinitcpio %q), want the set's %s", res.KernelRelease, mk, f.krel)
	}
}

// A set without a kernel boots the Known-good kernel from the candidate.
func TestACandidateWithoutAKernelInItsSetBootsTheKnownGoodKernel(t *testing.T) {
	f := newCandidateMac(t)
	res, err := f.h.stage(context.Background(), "j1", candidateArgs(t, candidatePkg(t, "mesa-aurora", "mesa bytes")))
	if err != nil {
		t.Fatal(err)
	}
	if res.KernelRelease != "7.2.11-kg" {
		t.Fatalf("kernel %s", res.KernelRelease)
	}
}

// The candidate is a snapshot of @ taken before boot_once writes the Lab
// boot's record, so it holds the last Lab boot's: its early unit would see
// that record's deadlines long past and reboot the candidate as soon as it
// starts, back to the default entry. boot_once writes the record it arms
// into the candidate too, and forgets the last boot's contact and note there.
func TestArmingACandidateWritesItsLabBootRecordIntoTheCandidate(t *testing.T) {
	f := newCandidateMac(t)
	old := filepath.Join(f.h.Top, "@", f.h.WorkDir, labBootDir)
	os.MkdirAll(old, 0o755)
	stale := labBootDeadlines{Armed: time.Unix(1000, 0), NoContact: time.Unix(2000, 0), Ceiling: time.Unix(3000, 0)}
	writeLabBootDeadlines(filepath.Join(old, labBootDeadlineFile), stale)
	os.WriteFile(filepath.Join(old, labBootContactFile), []byte("old-boot\n"), 0o644)
	os.WriteFile(filepath.Join(old, labBootSeenFile), []byte(`{"boot_id":"old-boot","deadline":"ceiling"}`), 0o644)
	if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Truncate(time.Second)
	d := newLabBootDeadlines(now, 5*time.Minute, now.Add(time.Hour))
	f.calls = nil
	if err := f.h.armLabBoot(context.Background(), "j1", func(dir string) error { return writeLabBootRecord(dir, d) }); err != nil {
		t.Fatal(err)
	}
	in := filepath.Join(f.h.Top, api.CandidateSubvolume, f.h.WorkDir, labBootDir)
	got, err := readLabBootDeadlines(filepath.Join(in, labBootDeadlineFile))
	if err != nil || !got.Ceiling.Equal(d.Ceiling) || !got.NoContact.Equal(d.NoContact) {
		t.Fatalf("the candidate's record is %+v (%v), want %+v", got, err, d)
	}
	for _, n := range []string{labBootContactFile, labBootSeenFile} {
		if _, err := os.Stat(filepath.Join(in, n)); err == nil {
			t.Errorf("the candidate keeps the last Lab boot's %s", n)
		}
	}
	if f.ran("mount") == nil || f.ran("umount") == nil {
		t.Fatalf("calls %q", f.calls)
	}
	// Another job's entry is no candidate: nothing is mounted or written.
	f.calls = nil
	called := false
	if err := f.h.armLabBoot(context.Background(), "j2", func(string) error { called = true; return nil }); err != nil || called || len(f.calls) != 0 {
		t.Fatalf("armed j2: %v, wrote %v, calls %q", err, called, f.calls)
	}
}

// Back on known-good, a candidate whose journal is empty and whose Lab boot
// record no early unit ever noted never ran: the result says so.
func TestACandidateThatNeverRanIsReadBackAsNotBooted(t *testing.T) {
	f := newCandidateMac(t)
	f.journal = ""
	if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
		t.Fatal(err)
	}
	f.h.Cmdline = candidateKG
	r, err := f.h.result(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !r.NotBooted || r.State != api.CandidateBootFailed {
		t.Fatalf("%+v", r)
	}
}

// A candidate that ran but was rebooted by its early unit says which
// deadline did it.
func TestACandidateRebootedAtADeadlineSaysWhich(t *testing.T) {
	f := newCandidateMac(t)
	f.journal = ""
	if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
		t.Fatal(err)
	}
	in := filepath.Join(f.h.Top, api.CandidateSubvolume, f.h.WorkDir, labBootDir)
	os.MkdirAll(in, 0o755)
	os.WriteFile(filepath.Join(in, labBootSeenFile), []byte(`{"boot_id":"cand-boot","deadline":"no_contact"}`), 0o644)
	f.h.Cmdline = candidateKG
	r, err := f.h.result(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if r.NotBooted || r.Deadline != api.DeadlineNoContact || r.BootID != "cand-boot" {
		t.Fatalf("%+v", r)
	}
}

// candidateArmSystem is a Sim whose staged entry is a Candidate boot with
// its Lab boot directory at dir.
type candidateArmSystem struct {
	*Sim
	dir   string
	entry string
	err   error
}

func (s *candidateArmSystem) ArmCandidateLabBoot(ctx context.Context, entry string, write func(string) error) error {
	s.entry = entry
	if s.err != nil {
		return s.err
	}
	return write(s.dir)
}

// boot_once writes the same Lab boot record into the candidate as its own,
// and fails, as a failed arm does, if it cannot.
func TestBootOnceGivesACandidateTheLabBootRecordItArms(t *testing.T) {
	work := t.TempDir()
	sys := &candidateArmSystem{Sim: NewSim(t.TempDir()), dir: filepath.Join(t.TempDir(), "cand", labBootDir)}
	os.MkdirAll(sys.dir, 0o755)
	os.WriteFile(filepath.Join(sys.dir, labBootContactFile), []byte("old-boot\n"), 0o644)
	a := New(&Config{Server: "http://127.0.0.1:1", Secret: "test", WorkDir: work}, sys, log.New(io.Discard, "", 0))
	args := api.BootOnceArgs{Entry: entryPrefix + "j1", BootTimeoutSec: 300, JobSec: 3600}
	if err := a.armLabBoot(context.Background(), args); err != nil {
		t.Fatal(err)
	}
	mine, _ := os.ReadFile(filepath.Join(work, labBootDir, labBootDeadlineFile))
	theirs, _ := os.ReadFile(filepath.Join(sys.dir, labBootDeadlineFile))
	if len(mine) == 0 || string(mine) != string(theirs) || sys.entry != args.Entry {
		t.Fatalf("own record %s, candidate's %s, entry %q", mine, theirs, sys.entry)
	}
	if _, err := os.Stat(filepath.Join(sys.dir, labBootContactFile)); err == nil {
		t.Fatal("the candidate keeps the last Lab boot's contact")
	}
	sys.err = errors.New("the candidate subvolume is gone")
	if err := a.armLabBoot(context.Background(), args); err == nil || !strings.Contains(err.Error(), "the candidate subvolume is gone") {
		t.Fatalf("arm: %v", err)
	}
}

// candidate_result keeps the candidate's journal with the job, as a job file
// under the name labd gives (one per side of a Compare).
func TestCandidateResultKeepsTheJournalWithTheJob(t *testing.T) {
	var (
		mu    sync.Mutex
		files = map[string]string{}
	)
	hs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		if r.URL.Path == "/api/agent/upload" && r.URL.Query().Get("job") == "j1" {
			mu.Lock()
			files[r.URL.Query().Get("name")] = string(b)
			mu.Unlock()
		}
		w.Write([]byte("ok"))
	}))
	t.Cleanup(hs.Close)
	a := New(&Config{Server: hs.URL, Secret: "test", WorkDir: t.TempDir()}, NewSim(t.TempDir()), log.New(io.Discard, "", 0))
	args, _ := json.Marshal(api.CandidateResultArgs{Name: "candidate-b"})
	out, err := a.candidate(context.Background(), api.Command{ID: "c1", Kind: api.CmdCandidateResult, JobID: "j1", Args: args})
	if err != nil {
		t.Fatal(err)
	}
	f := out.(api.CandidateFailure)
	mu.Lock()
	got := files["candidate-b/journal.txt"]
	mu.Unlock()
	if !slices.Equal(f.Files, []string{"candidate-b/journal.txt"}) || !strings.Contains(got, "gdm: no session") {
		t.Fatalf("files %q, uploaded %q", f.Files, got)
	}
	// A name that is no plain file name keeps the journal under "candidate".
	args, _ = json.Marshal(api.CandidateResultArgs{Name: "../x"})
	out, _ = a.candidate(context.Background(), api.Command{ID: "c2", Kind: api.CmdCandidateResult, JobID: "j1", Args: args})
	if f := out.(api.CandidateFailure); !slices.Equal(f.Files, []string{"candidate/journal.txt"}) {
		t.Fatalf("files %q", f.Files)
	}
}

func TestASetAtTheInstalledBootLoaderVersionDoesNotChangeTheBootLoader(t *testing.T) {
	for _, name := range []string{"m1n1-aurora", "aura"} {
		t.Run(name, func(t *testing.T) {
			f := newCandidateMac(t)
			os.MkdirAll(filepath.Join(f.h.PacmanDB, name+"-1"), 0o755)
			os.WriteFile(filepath.Join(f.h.PacmanDB, name+"-1", "desc"), []byte("%NAME%\n"+name+"\n"), 0o644)
			a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, name, "b"))
			res, err := f.h.stage(context.Background(), "j1", a)
			if err != nil {
				t.Fatal(err)
			}
			if res.BootLoader || f.ran("update-m1n1") != nil {
				t.Fatalf("a captured set's own %s changed the boot loader: %+v", name, res)
			}
		})
	}
}

func TestBootCtxrSwapBackupAndRestore(t *testing.T) {
	f := newCandidateMac(t)
	if err := os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644); err != nil {
		t.Fatal(err)
	}
	a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
	a.Sighting = true
	res, err := f.h.stage(context.Background(), "j1", a)
	if err != nil {
		t.Fatal(err)
	}
	want := testBootBin(testM1N1, append(testDTB(64), testDTB(100)...), testUBoot, "chosen.foo=1\n")
	for name, expected := range map[string][]byte{
		"boot.bin":    want,
		bootCtxr:      want,
		bootBinPrev:   []byte("old boot.bin"),
		bootCtxrPrev:  []byte("old boot-ctxr.bin"),
	} {
		got, err := os.ReadFile(filepath.Join(f.h.M1N1Dir, name))
		if err != nil || !bytes.Equal(got, expected) {
			t.Fatalf("%s: err=%v, got %d bytes, want %d", name, err, len(got), len(expected))
		}
	}
	for _, leftover := range []string{bootBinStaged, bootCtxrStaged} {
		if _, err := os.Stat(filepath.Join(f.h.M1N1Dir, leftover)); err == nil {
			t.Errorf("staged leftover %s remained after swap", leftover)
		}
	}
	if !res.BootLoader || !strings.Contains(res.RestoreSteps, "cp boot-prev.bin boot.bin") ||
		!strings.Contains(res.RestoreSteps, "cp boot-ctxr-prev.bin boot-ctxr.bin") {
		t.Fatalf("RestoreSteps missing dual-file restore: %+v", res)
	}

	if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); string(got) != "old boot.bin" {
		t.Errorf("boot.bin not restored: %q", got)
	}
	if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); string(got) != "old boot-ctxr.bin" {
		t.Errorf("boot-ctxr.bin not restored: %q", got)
	}
	if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("candidate state left behind after cleanup: %v", err)
	}
}

func sizedBootBin(target int) func(m, d, u []byte) []byte {
	return func(m, d, u []byte) []byte {
		base := testBootBin(m, d, u, "")
		pad := target - len(base)
		if pad < 0 {
			panic("target smaller than base boot image")
		}
		if pad == 0 {
			return base
		}
		// Pad with valid m1n1.conf chosen.* option line ending in '\n'.
		prefix := "chosen.pad="
		if pad <= len(prefix) {
			panic("pad too small for valid option line")
		}
		return append(base, []byte(prefix+strings.Repeat("a", pad-len(prefix)-1)+"\n")...)
	}
}

func TestBootCtxrAllowsExact16MiBAndRefusesOversizeWithoutESPMutation(t *testing.T) {
	t.Run("exact 16 MiB succeeds", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		f.bootBin = sizedBootBin(maxBootCtxrBytes)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		if _, err := f.h.stage(context.Background(), "j1", a); err != nil {
			t.Fatalf("exact 16 MiB refused: %v", err)
		}
		if st, err := os.Stat(filepath.Join(f.h.M1N1Dir, bootCtxr)); err != nil || st.Size() != maxBootCtxrBytes {
			t.Fatalf("boot-ctxr.bin stat = %v %v", st, err)
		}
		if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
			t.Fatal(err)
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); string(got) != "old boot-ctxr.bin" {
			t.Fatalf("boot-ctxr.bin not restored after exact 16 MiB swap")
		}
	})

	t.Run("1 byte over 16 MiB refused with no ESP mutation", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		// Pre-existing staged files from an interrupted run must also remain untouched.
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootBinStaged), []byte("prior staged boot"), 0o644)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxrStaged), []byte("prior staged ctxr"), 0o644)
		limBefore, _ := os.ReadFile(f.h.Lim.Conf)
		f.bootBin = sizedBootBin(maxBootCtxrBytes + 1)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		_, err := f.h.stage(context.Background(), "j1", a)
		if err == nil || !strings.Contains(err.Error(), "16 MiB") || !strings.Contains(err.Error(), "boot-ctxr.bin") || !errors.Is(err, errStageUnchanged) {
			t.Fatalf("err = %v, want unchanged 16 MiB boot-ctxr.bin refusal", err)
		}
		// Server calls cleanup after every staging error; it must also leave limine.conf untouched.
		if cerr := f.h.cleanup(context.Background(), "j1", false); cerr != nil {
			t.Fatalf("cleanup after oversize refusal: %v", cerr)
		}
		if f.ran("mkinitcpio") != nil {
			t.Errorf("mkinitcpio should not run when boot image exceeds 16 MiB")
		}
		if limAfter, _ := os.ReadFile(f.h.Lim.Conf); !bytes.Equal(limAfter, limBefore) {
			t.Errorf("limine.conf changed on oversize refusal or post-refusal cleanup")
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); string(got) != "old boot.bin" {
			t.Errorf("boot.bin mutated on oversize refusal")
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); string(got) != "old boot-ctxr.bin" {
			t.Errorf("boot-ctxr.bin mutated on oversize refusal")
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootBinStaged)); string(got) != "prior staged boot" {
			t.Errorf("prior %s altered on oversize refusal: %q", bootBinStaged, got)
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxrStaged)); string(got) != "prior staged ctxr" {
			t.Errorf("prior %s altered on oversize refusal: %q", bootCtxrStaged, got)
		}
		for _, absent := range []string{bootBinPrev, bootCtxrPrev} {
			if _, err := os.Stat(filepath.Join(f.h.M1N1Dir, absent)); !errors.Is(err, os.ErrNotExist) {
				t.Errorf("%s created on oversize refusal: %v", absent, err)
			}
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("candidate state created on oversize refusal: %v", err)
		}
		if _, err := os.Stat(filepath.Join(f.h.Lim.Stage, "j1")); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("staged limine dir left behind on oversize refusal: %v", err)
		}
	})

	t.Run("oversize refusal after deleting orphan subvolume does not claim unchanged", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		// Seed an orphan @lab-candidate subvolume with no candidate.json.
		if err := os.MkdirAll(f.h.cand(), 0o755); err != nil {
			t.Fatal(err)
		}
		f.bootBin = sizedBootBin(maxBootCtxrBytes + 1)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		_, err := f.h.stage(context.Background(), "j1", a)
		if err == nil || !strings.Contains(err.Error(), "16 MiB") {
			t.Fatalf("err = %v, want 16 MiB refusal", err)
		}
		if errors.Is(err, errStageUnchanged) {
			t.Fatalf("oversize refusal falsely claimed errStageUnchanged after deleting orphan @lab-candidate")
		}
	})

	t.Run("oversize retry after interrupted stage with pre-existing UKI and Limine entry preserves ESP", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		if err := os.MkdirAll(f.h.cand(), 0o755); err != nil {
			t.Fatal(err)
		}
		bootDir := filepath.Join(f.h.Lim.Stage, "j1")
		if err := os.MkdirAll(bootDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(bootDir, "uki.efi"), []byte("prior-uki"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(bootDir, limineEntry), []byte(f.h.Lim.entryText("j1", "prior")), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := f.h.Lim.writeEntries(); err != nil {
			t.Fatal(err)
		}
		confBefore, _ := os.ReadFile(f.h.Lim.Conf)
		f.bootBin = sizedBootBin(maxBootCtxrBytes + 1)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		_, err := f.h.stage(context.Background(), "j1", a)
		if err == nil || !errors.Is(err, errStageUnchanged) {
			t.Fatalf("err = %v, want errStageUnchanged refusal", err)
		}
		if got, _ := os.ReadFile(filepath.Join(bootDir, "uki.efi")); string(got) != "prior-uki" {
			t.Errorf("prior UKI changed: %q", got)
		}
		if got, _ := os.ReadFile(f.h.Lim.Conf); !bytes.Equal(got, confBefore) {
			t.Errorf("limine.conf mutated on refused retry")
		}
		if _, err := os.Stat(f.h.cand()); err != nil {
			t.Errorf("orphan subvolume deleted before preflight refusal: %v", err)
		}
	})
}

func TestOverlappingStagesPreserveKnownGoodBackup(t *testing.T) {
	f := newCandidateMac(t)
	os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("original known-good ctxr"), 0o644)
	a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
	a.Sighting = true
	bySHA := map[string]string{}
	for i := range a.Set.Packages {
		bySHA[a.Set.Packages[i].SHA256] = a.Set.Packages[i].URL
		a.Set.Packages[i].URL = ""
	}
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	f.h.Fetch = func(ctx context.Context, sha, dst string) error {
		once.Do(func() {
			close(entered)
			<-release
		})
		return copyFile(bySHA[sha], dst)
	}

	errA := make(chan error, 1)
	go func() {
		_, err := f.h.stage(context.Background(), "jA", a)
		errA <- err
	}()
	<-entered

	_, errB := f.h.stage(context.Background(), "jB", a)
	if errB == nil || !errors.Is(errB, errStageUnchanged) {
		close(release)
		t.Fatalf("overlapping stage B err = %v, want errStageUnchanged refusal", errB)
	}
	close(release)
	if err := <-errA; err != nil {
		t.Fatalf("stage A failed: %v", err)
	}
	if err := f.h.cleanup(context.Background(), "jA", false); err != nil {
		t.Fatalf("cleanup jA: %v", err)
	}
	if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); string(got) != "original known-good ctxr" {
		t.Fatalf("restored boot-ctxr.bin = %q, want original known-good ctxr", got)
	}
}

func TestVolunteerPreflightRefusalsMarkStageUnchanged(t *testing.T) {
	// Closed Availability window refuses candidate_stage with both WindowClosed and Unchanged.
	workClosed := t.TempDir()
	aClosed := New(&Config{Server: "http://127.0.0.1:1", Secret: "test", WorkDir: workClosed, Enrollment: api.AgentEnrollment{Kind: api.KindVolunteer}}, NewSim(t.TempDir()), log.New(io.Discard, "", 0))
	if _, _, err := aClosed.exec(context.Background(), api.Command{ID: "c1", Kind: api.CmdCandidateStage, JobID: "j1"}); !errors.Is(err, errRefusedOutsideWindow) || !errors.Is(err, errStageUnchanged) {
		t.Fatalf("closed window err = %v, want both errRefusedOutsideWindow and errStageUnchanged", err)
	}

	// Open Availability window at Qualification access refuses candidate_stage with both AccessLevel and Unchanged.
	workQual := t.TempDir()
	if err := os.WriteFile(filepath.Join(workQual, windowFile), []byte(`{"open_until":"2099-01-01T00:00:00Z"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	aQual := New(&Config{Server: "http://127.0.0.1:1", Secret: "test", WorkDir: workQual, Enrollment: api.AgentEnrollment{Kind: api.KindVolunteer}}, NewSim(t.TempDir()), log.New(io.Discard, "", 0))
	if _, _, err := aQual.exec(context.Background(), api.Command{ID: "c2", Kind: api.CmdCandidateStage, JobID: "j1"}); !errors.Is(err, errAccessLevel) || !errors.Is(err, errStageUnchanged) {
		t.Fatalf("qualification err = %v, want both errAccessLevel and errStageUnchanged", err)
	}

	// Audit write failure during preflight still preserves both the refusal flag and Unchanged, including through Agent.start.
	workBadAudit := t.TempDir()
	if err := os.WriteFile(filepath.Join(workBadAudit, windowFile), []byte(`{"open_until":"2099-01-01T00:00:00Z"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(workBadAudit, "audit.log"), 0o755); err != nil {
		t.Fatal(err)
	}
	aAudit := New(&Config{Server: "http://127.0.0.1:1", Secret: "test", WorkDir: workBadAudit, Enrollment: api.AgentEnrollment{Kind: api.KindVolunteer}}, NewSim(t.TempDir()), log.New(io.Discard, "", 0))
	aAudit.start(context.Background(), api.Command{ID: "c3", Kind: api.CmdCandidateStage, JobID: "j1"})
	aAudit.commands.Wait()
	if len(aAudit.results) != 1 {
		t.Fatalf("audit-failure dispatched results = %+v, want 1", aAudit.results)
	}
	if res := aAudit.results[0]; res.OK || !res.AccessLevel || !res.Unchanged {
		t.Fatalf("audit failure during qualification dispatched = %+v, want OK=false AccessLevel=true Unchanged=true", res)
	}

	// Dispatcher-level CommandResult keeps AccessLevel=true and Unchanged=true even if access watcher cancels ctx before exec.
	workDispatch := t.TempDir()
	if err := os.WriteFile(filepath.Join(workDispatch, windowFile), []byte(`{"open_until":"2099-01-01T00:00:00Z"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	aDisp := New(&Config{Server: "http://127.0.0.1:1", Secret: "test", WorkDir: workDispatch, Enrollment: api.AgentEnrollment{Kind: api.KindVolunteer}}, NewSim(t.TempDir()), log.New(io.Discard, "", 0))
	cmdCtx, cancel := context.WithCancelCause(context.Background())
	cancel(errAccessLevel)
	aDisp.start(cmdCtx, api.Command{ID: "c4", Kind: api.CmdCandidateStage, JobID: "j1"})
	aDisp.commands.Wait()
	if len(aDisp.results) != 1 {
		t.Fatalf("dispatched results = %+v, want 1", aDisp.results)
	}
	if res := aDisp.results[0]; res.OK || !res.AccessLevel || !res.Unchanged {
		t.Fatalf("dispatched preflight refusal = %+v, want OK=false AccessLevel=true Unchanged=true", res)
	}
}

type blockingStageSys struct {
	*Sim
	h *candidateHost
}

func (b *blockingStageSys) StageCandidate(ctx context.Context, job string, a api.CandidateStageArgs, _ Fetcher) (api.CandidateStageResult, error) {
	return b.h.stage(ctx, job, a)
}

func TestWatcherStoppingActiveStagePreservesReasonAndUnchanged(t *testing.T) {
	for _, tc := range []struct {
		name             string
		cause            error
		wantWindowClosed bool
		wantAccessLevel  bool
	}{
		{"window close during pacman", errStoppedAtWindowClose, true, false},
		{"access downgrade during pacman", errAccessLevel, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newCandidateMac(t)
			baseRun := f.h.Run
			inPacman := make(chan struct{})
			f.h.Run = func(ctx context.Context, env []string, name string, args ...string) ([]byte, error) {
				if name == "pacman" {
					close(inPacman)
					<-ctx.Done()
					return []byte("killed"), ctx.Err()
				}
				return baseRun(ctx, env, name, args...)
			}
			work := t.TempDir()
			if err := os.WriteFile(filepath.Join(work, windowFile), []byte(`{"open_until":"2099-01-01T00:00:00Z"}`), 0o644); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(work, accessFile), []byte(`{"access_level":"full"}`), 0o644); err != nil {
				t.Fatal(err)
			}
			sys := &blockingStageSys{Sim: NewSim(t.TempDir()), h: f.h}
			a := New(&Config{Server: "http://127.0.0.1:1", Secret: "test", WorkDir: work, Enrollment: api.AgentEnrollment{Kind: api.KindVolunteer}}, sys, log.New(io.Discard, "", 0))
			rawArgs, err := json.Marshal(candidateArgs(t))
			if err != nil {
				t.Fatal(err)
			}
			cmdCtx, cancel := context.WithCancelCause(context.Background())
			a.start(cmdCtx, api.Command{ID: "c-stop", Kind: api.CmdCandidateStage, JobID: "j1", Args: rawArgs})
			select {
			case <-inPacman:
			case <-time.After(5 * time.Second):
				cancel(errors.New("timeout waiting for pacman"))
				a.commands.Wait()
				t.Fatalf("stage did not reach pacman; results=%+v", a.results)
			}
			cancel(tc.cause)
			a.commands.Wait()
			if len(a.results) != 1 {
				t.Fatalf("results = %+v, want 1", a.results)
			}
			res := a.results[0]
			if res.OK || !res.Unchanged || res.WindowClosed != tc.wantWindowClosed || res.AccessLevel != tc.wantAccessLevel {
				t.Fatalf("result = %+v, want OK=false Unchanged=true WindowClosed=%v AccessLevel=%v", res, tc.wantWindowClosed, tc.wantAccessLevel)
			}
		})
	}
}

func TestBootBinOnlyMacUnaffectedWhenBootCtxrAbsent(t *testing.T) {
	f := newCandidateMac(t)
	f.bootBin = sizedBootBin(maxBootCtxrBytes + 1)
	a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
	a.Sighting = true
	res, err := f.h.stage(context.Background(), "j1", a)
	if err != nil {
		t.Fatalf("boot.bin-only Mac failed when boot-ctxr.bin absent: %v", err)
	}
	if strings.Contains(res.RestoreSteps, bootCtxrPrev) {
		t.Errorf("boot.bin-only RestoreSteps mentioned %s", bootCtxrPrev)
	}
	for _, absent := range []string{bootCtxr, bootCtxrPrev, bootCtxrStaged} {
		if _, err := os.Stat(filepath.Join(f.h.M1N1Dir, absent)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s created on boot.bin-only Mac: %v", absent, err)
		}
	}
	if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); string(got) != "old boot.bin" {
		t.Errorf("boot.bin not restored")
	}
	if _, err := os.Stat(filepath.Join(f.h.M1N1Dir, bootCtxr)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("boot-ctxr.bin appeared after cleanup")
	}

	t.Run("backup failure on boot.bin-only Mac preserves pre-existing boot-ctxr-candidate.bin", func(t *testing.T) {
		f := newCandidateMac(t)
		preexisting := filepath.Join(f.h.M1N1Dir, bootCtxrStaged)
		if err := os.WriteFile(preexisting, []byte("keep-me"), 0o644); err != nil {
			t.Fatal(err)
		}
		// Force boot-prev.bin backup to fail via a directory at boot-prev.bin.
		if err := os.Mkdir(filepath.Join(f.h.M1N1Dir, bootBinPrev), 0o755); err != nil {
			t.Fatal(err)
		}
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		if _, err := f.h.stage(context.Background(), "j1", a); err == nil {
			t.Fatal("expected boot-prev.bin backup failure")
		}
		if got, err := os.ReadFile(preexisting); err != nil || string(got) != "keep-me" {
			t.Fatalf("pre-existing %s = %q (%v), want keep-me", bootCtxrStaged, got, err)
		}
	})
}

func TestBootCtxrSymlinkRefusedWithoutESPMutation(t *testing.T) {
	t.Run("live boot-ctxr.bin symlink", func(t *testing.T) {
		f := newCandidateMac(t)
		if err := os.Symlink("boot.bin", filepath.Join(f.h.M1N1Dir, bootCtxr)); err != nil {
			t.Fatal(err)
		}
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		_, err := f.h.stage(context.Background(), "j1", a)
		if err == nil || !strings.Contains(err.Error(), "not a regular file") || f.ran("update-m1n1") != nil {
			t.Fatalf("err = %v, update-m1n1 = %q", err, f.ran("update-m1n1"))
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); string(got) != "old boot.bin" {
			t.Errorf("boot.bin changed when boot-ctxr.bin was a symlink")
		}
	})

	t.Run("backup destination symlink refused", func(t *testing.T) {
		f := newCandidateMac(t)
		target := filepath.Join(t.TempDir(), "victim")
		os.WriteFile(target, []byte("keep"), 0o644)
		os.Symlink(target, filepath.Join(f.h.M1N1Dir, bootBinPrev))
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		if _, err := f.h.stage(context.Background(), "j1", a); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("expected symlink refusal for boot-prev.bin, got %v", err)
		}
		if got, _ := os.ReadFile(target); string(got) != "keep" {
			t.Errorf("symlink target overwritten: %q", got)
		}
	})

	t.Run("restore source symlink refused", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		if _, err := f.h.stage(context.Background(), "j1", a); err != nil {
			t.Fatal(err)
		}
		outside := filepath.Join(t.TempDir(), "outside")
		os.WriteFile(outside, []byte("evil"), 0o644)
		os.Remove(filepath.Join(f.h.M1N1Dir, bootCtxrPrev))
		os.Symlink(outside, filepath.Join(f.h.M1N1Dir, bootCtxrPrev))
		if err := f.h.cleanup(context.Background(), "j1", false); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("expected symlink refusal on restore, got %v", err)
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); string(got) == "evil" {
			t.Errorf("restore followed symlink into %s", bootCtxr)
		}
	})
}

func TestBootCtxrSyncDurabilityAndPartialSwapRollback(t *testing.T) {
	t.Run("syncs files and parent directories on swap", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		var synced []string
		f.h.Sync = func(p string) error {
			synced = append(synced, p)
			return syncFile(p)
		}
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		if _, err := f.h.stage(context.Background(), "j1", a); err != nil {
			t.Fatal(err)
		}
		for _, want := range []string{
			filepath.Join(f.h.WorkDir, candidateState),
			f.h.WorkDir,
			filepath.Join(f.h.M1N1Dir, bootBinPrev),
			filepath.Join(f.h.M1N1Dir, bootCtxrPrev),
			filepath.Join(f.h.M1N1Dir, "boot.bin"),
			filepath.Join(f.h.M1N1Dir, bootCtxr),
			f.h.M1N1Dir,
		} {
			if !slices.Contains(synced, want) {
				t.Errorf("missing fsync on %s; synced=%q", want, synced)
			}
		}
	})

	t.Run("sync failure after boot.bin rename rolls back boot.bin immediately", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		bootBinPath := filepath.Join(f.h.M1N1Dir, "boot.bin")
		failedOnce := false
		f.h.Sync = func(p string) error {
			if p == bootBinPath && !failedOnce {
				failedOnce = true
				return errors.New("injected sync failure")
			}
			return syncFile(p)
		}
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		_, err := f.h.stage(context.Background(), "j1", a)
		if err == nil || !strings.Contains(err.Error(), "injected sync failure") || !strings.Contains(err.Error(), "boot.bin restored") {
			t.Fatalf("err = %v, want rollback after sync failure", err)
		}
		if got, _ := os.ReadFile(bootBinPath); string(got) != "old boot.bin" {
			t.Errorf("boot.bin not rolled back: %q", got)
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); string(got) != "old boot-ctxr.bin" {
			t.Errorf("boot-ctxr.bin unexpectedly mutated: %q", got)
		}
		if _, err := os.Stat(filepath.Join(f.h.M1N1Dir, bootCtxrStaged)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s left behind after rollback", bootCtxrStaged)
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("candidate state left behind after full rollback: %v", err)
		}
	})

	t.Run("rollback reports WorkDir sync durability error on single and dual restore", func(t *testing.T) {
		for _, tc := range []struct {
			name    string
			failKey string
		}{
			{"boot.bin rollback", "boot.bin"},
			{"boot-ctxr.bin dual rollback", bootCtxr},
		} {
			t.Run(tc.name, func(t *testing.T) {
				f := newCandidateMac(t)
				os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
				target := filepath.Join(f.h.M1N1Dir, tc.failKey)
				failedTarget := false
				f.h.Sync = func(p string) error {
					if p == target && !failedTarget {
						failedTarget = true
						return errors.New("injected live sync failure")
					}
					if failedTarget && p == f.h.WorkDir {
						return errors.New("injected workdir sync failure")
					}
					return syncFile(p)
				}
				a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
				a.Sighting = true
				_, err := f.h.stage(context.Background(), "j1", a)
				if err == nil || !strings.Contains(err.Error(), "injected live sync failure") || !strings.Contains(err.Error(), "injected workdir sync failure") {
					t.Fatalf("err = %v, want both live sync failure and workdir sync durability failure", err)
				}
			})
		}
	})

	t.Run("failed subvolume deletion keeps candidate.json so another job cannot delete surviving snapshot", func(t *testing.T) {
		f := newCandidateMac(t)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"))
		if _, err := f.h.stage(context.Background(), "jA", a); err != nil {
			t.Fatal(err)
		}
		baseRun := f.h.Run
		failDelete := true
		f.h.Run = func(ctx context.Context, env []string, name string, args ...string) ([]byte, error) {
			if failDelete && name == "btrfs" && len(args) >= 2 && args[0] == "subvolume" && args[1] == "delete" {
				return []byte("busy"), errors.New("subvolume busy")
			}
			return baseRun(ctx, env, name, args...)
		}
		if err := f.h.cleanup(context.Background(), "jA", false); err == nil || !strings.Contains(err.Error(), "subvolume busy") {
			t.Fatalf("cleanup jA err = %v, want subvolume delete failure", err)
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); err != nil {
			t.Fatalf("candidate.json removed despite failed subvolume delete: %v", err)
		}
		// Now deleting succeeds if called, so verify cleanup for a different job jB respects jA's ownership.
		failDelete = false
		if err := f.h.cleanup(context.Background(), "jB", false); err != nil {
			t.Fatalf("cleanup jB err = %v", err)
		}
		if _, err := os.Stat(f.h.cand()); err != nil {
			t.Fatalf("cleanup jB deleted jA's surviving @lab-candidate subvolume: %v", err)
		}
		// Cleanup for jA now deletes the snapshot and removes candidate.json.
		if err := f.h.cleanup(context.Background(), "jA", false); err != nil {
			t.Fatalf("retry cleanup jA err = %v", err)
		}
		if _, err := os.Stat(f.h.cand()); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("jA snapshot still present after retry cleanup: %v", err)
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("candidate.json still present after retry cleanup: %v", err)
		}
	})

	t.Run("cleanup retry still fails until WorkDir sync confirms candidate.json deletion durable", func(t *testing.T) {
		f := newCandidateMac(t)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"))
		if _, err := f.h.stage(context.Background(), "j1", a); err != nil {
			t.Fatal(err)
		}
		workDirSyncFails := true
		workDirSyncCalls := 0
		f.h.Sync = func(p string) error {
			if p == f.h.WorkDir {
				workDirSyncCalls++
				if workDirSyncFails {
					return errors.New("workdir sync EIO")
				}
			}
			return syncFile(p)
		}
		if err := f.h.cleanup(context.Background(), "j1", false); err == nil || !strings.Contains(err.Error(), "workdir sync EIO") {
			t.Fatalf("first cleanup err = %v, want workdir sync EIO", err)
		}
		callsAfterFirst := workDirSyncCalls
		if err := f.h.cleanup(context.Background(), "j1", false); err == nil || !strings.Contains(err.Error(), "workdir sync EIO") {
			t.Fatalf("retry cleanup err = %v, want workdir sync EIO until confirmed durable", err)
		}
		if workDirSyncCalls <= callsAfterFirst {
			t.Fatalf("retry cleanup skipped WorkDir sync (%d -> %d)", callsAfterFirst, workDirSyncCalls)
		}
		workDirSyncFails = false
		if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
			t.Fatalf("cleanup after sync recovers err = %v", err)
		}
	})

	t.Run("cleanup refuses to run while booted on candidate", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		if _, err := f.h.stage(context.Background(), "j1", a); err != nil {
			t.Fatal(err)
		}
		f.h.Cmdline = "root=UUID=abcd rootflags=subvol=" + api.CandidateSubvolume + " maclab.job=j1"
		if err := f.h.cleanup(context.Background(), "j1", false); err == nil || !strings.Contains(err.Error(), "booted on a candidate") {
			t.Fatalf("cleanup on candidate err = %v, want candidate refusal", err)
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); err != nil {
			t.Fatalf("candidate.json removed while on candidate boot: %v", err)
		}
	})

	t.Run("linux host discovery and bad stage JSON report errStageUnchanged", func(t *testing.T) {
		// Linux.StageCandidate failing before stage() starts marks errStageUnchanged.
		l := &Linux{WorkDir: t.TempDir()}
		if _, err := l.StageCandidate(context.Background(), "j1", api.CandidateStageArgs{}, nil); err == nil || !errors.Is(err, errStageUnchanged) {
			t.Fatalf("Linux.StageCandidate host-discovery err = %v, want errStageUnchanged", err)
		}
		// Malformed CmdCandidateStage JSON marks errStageUnchanged.
		a := New(&Config{Server: "http://127.0.0.1:1", Secret: "test", WorkDir: t.TempDir()}, NewSim(t.TempDir()), log.New(io.Discard, "", 0))
		if _, err := a.candidate(context.Background(), api.Command{ID: "c-bad", Kind: api.CmdCandidateStage, JobID: "j1", Args: []byte("{bad")}); err == nil || !errors.Is(err, errStageUnchanged) {
			t.Fatalf("malformed CmdCandidateStage err = %v, want errStageUnchanged", err)
		}
	})
}

func TestCleanupRespectsJobOwnershipAndPreservesCorruptState(t *testing.T) {
	t.Run("cleanup for another job leaves active record and ESP alone", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		if _, err := f.h.stage(context.Background(), "j1", a); err != nil {
			t.Fatal(err)
		}
		candBoot, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin"))
		candCtxr, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr))

		if err := f.h.cleanup(context.Background(), "j2", false); err != nil {
			t.Fatalf("cleanup for j2: %v", err)
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); !bytes.Equal(got, candBoot) {
			t.Errorf("cleanup(j2) clobbered j1's boot.bin")
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); !bytes.Equal(got, candCtxr) {
			t.Errorf("cleanup(j2) clobbered j1's boot-ctxr.bin")
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); err != nil {
			t.Errorf("cleanup(j2) deleted j1's candidate.json: %v", err)
		}
		if _, err := os.Stat(f.h.cand()); err != nil {
			t.Errorf("cleanup(j2) deleted j1's candidate subvolume: %v", err)
		}
		// Now j1's own cleanup restores both and clears candidate.json.
		if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
			t.Fatalf("cleanup(j1): %v", err)
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); string(got) != "old boot-ctxr.bin" {
			t.Errorf("cleanup(j1) did not restore boot-ctxr.bin")
		}
	})

	t.Run("malformed or incomplete candidate.json returns error and is not deleted", func(t *testing.T) {
		for name, body := range map[string]string{
			"malformed":  "{corrupt",
			"incomplete": "{}",
		} {
			t.Run(name, func(t *testing.T) {
				f := newCandidateMac(t)
				os.MkdirAll(f.h.WorkDir, 0o755)
				statePath := filepath.Join(f.h.WorkDir, candidateState)
				os.WriteFile(statePath, []byte(body), 0o644)
				if err := f.h.cleanup(context.Background(), "j1", false); err == nil {
					t.Fatalf("expected error for %s candidate.json", name)
				}
				if _, err := os.Stat(statePath); err != nil {
					t.Errorf("%s candidate.json was deleted: %v", name, err)
				}
			})
		}
	})

	t.Run("restaging while a prior boot loader swap is pending is refused before mutating backups", func(t *testing.T) {
		f := newCandidateMac(t)
		os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		if _, err := f.h.stage(context.Background(), "j1", a); err != nil {
			t.Fatal(err)
		}
		if _, err := f.h.stage(context.Background(), "j2", a); err == nil || !strings.Contains(err.Error(), "active boot loader swap") {
			t.Fatalf("expected active boot loader swap refusal on j2, got %v", err)
		}
		if prev, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxrPrev)); string(prev) != "old boot-ctxr.bin" {
			t.Errorf("known-good backup overwritten on refused restage: %d bytes", len(prev))
		}
		if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
			t.Fatal(err)
		}
		if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, bootCtxr)); string(got) != "old boot-ctxr.bin" {
			t.Errorf("known-good boot-ctxr.bin lost after j1 cleanup: %q", got)
		}
	})

	t.Run("restaging while a prior non-bootloader candidate is active is refused before mutating subvolume", func(t *testing.T) {
		f := newCandidateMac(t)
		if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
			t.Fatal(err)
		}
		f.bootBin = sizedBootBin(maxBootCtxrBytes + 1)
		a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
		a.Sighting = true
		f.calls = nil
		if _, err := f.h.stage(context.Background(), "j1", a); err == nil || !strings.Contains(err.Error(), "active candidate") || !errors.Is(err, errStageUnchanged) {
			t.Fatalf("expected active candidate unchanged refusal, got %v", err)
		}
		if len(f.calls) != 0 {
			t.Errorf("refused restage ran commands: %q", f.calls)
		}
		if _, err := os.Stat(f.h.cand()); err != nil {
			t.Errorf("prior candidate subvolume deleted on refused restage: %v", err)
		}
		if _, err := os.Stat(filepath.Join(f.h.Lim.Stage, "j1")); err != nil {
			t.Errorf("prior limine stage dir deleted on refused restage: %v", err)
		}
	})

	t.Run("cleanup retry removes stale limine entry after transient limine.conf error", func(t *testing.T) {
		f := newCandidateMac(t)
		if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
			t.Fatal(err)
		}
		confBefore, err := os.ReadFile(f.h.Lim.Conf)
		if err != nil || !bytes.Contains(confBefore, []byte("/maclab-j1\n")) {
			t.Fatalf("expected /maclab-j1 in limine.conf, err=%v", err)
		}
		// Make limine.conf temporarily unavailable during first cleanup.
		savedConf := f.h.Lim.Conf + ".gone"
		if err := os.Rename(f.h.Lim.Conf, savedConf); err != nil {
			t.Fatal(err)
		}
		if err := f.h.cleanup(context.Background(), "j1", false); err == nil {
			t.Fatal("expected cleanup error when limine.conf is missing")
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); err != nil {
			t.Errorf("candidate.json should remain after failed limine.conf update: %v", err)
		}
		// Restore limine.conf and retry cleanup: stale /maclab-j1 must be removed.
		if err := os.Rename(savedConf, f.h.Lim.Conf); err != nil {
			t.Fatal(err)
		}
		if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
			t.Fatalf("cleanup retry failed: %v", err)
		}
		confAfter, err := os.ReadFile(f.h.Lim.Conf)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(confAfter, []byte("/maclab-j1\n")) {
			t.Errorf("stale /maclab-j1 remained in limine.conf after cleanup retry:\n%s", confAfter)
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("candidate.json should be removed after successful cleanup retry: %v", err)
		}
	})

	t.Run("cleanup retry keeps failing until limine.conf parent directory sync succeeds", func(t *testing.T) {
		f := newCandidateMac(t)
		if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
			t.Fatal(err)
		}
		limDir := filepath.Dir(f.h.Lim.Conf)
		failLimDir := true
		f.h.Sync = func(p string) error {
			if p == limDir && failLimDir {
				return errors.New("limine dir sync failed")
			}
			return syncFile(p)
		}
		// First cleanup removes stage dir and rewrites limine.conf, then fails dir sync.
		if err := f.h.cleanup(context.Background(), "j1", false); err == nil || !strings.Contains(err.Error(), "limine dir sync failed") {
			t.Fatalf("expected limine dir sync failure on first cleanup, got %v", err)
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); err != nil {
			t.Errorf("candidate.json removed before limine dir sync succeeded: %v", err)
		}
		// Retry while dir sync still fails: entry is already gone, yet cleanup must still fail and keep candidate.json.
		if err := f.h.cleanup(context.Background(), "j1", false); err == nil || !strings.Contains(err.Error(), "limine dir sync failed") {
			t.Fatalf("expected limine dir sync failure on retry, got %v", err)
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); err != nil {
			t.Errorf("candidate.json removed on failed retry: %v", err)
		}
		// Once dir sync succeeds, cleanup completes and removes candidate.json.
		failLimDir = false
		if err := f.h.cleanup(context.Background(), "j1", false); err != nil {
			t.Fatalf("cleanup after dir sync recovery failed: %v", err)
		}
		if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("candidate.json left behind after successful dir sync: %v", err)
		}
	})

	t.Run("cleanup propagates WorkDir sync error after unlinking candidate.json", func(t *testing.T) {
		f := newCandidateMac(t)
		if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
			t.Fatal(err)
		}
		f.h.Sync = func(p string) error {
			if p == f.h.WorkDir {
				return errors.New("workdir sync failed")
			}
			return syncFile(p)
		}
		if err := f.h.cleanup(context.Background(), "j1", false); err == nil || !strings.Contains(err.Error(), "workdir sync failed") {
			t.Fatalf("expected workdir sync error from cleanup, got %v", err)
		}
	})
}

func TestBootCtxrCleanupRestoresBootBinWhenCtxrBackupMissing(t *testing.T) {
	f := newCandidateMac(t)
	os.WriteFile(filepath.Join(f.h.M1N1Dir, bootCtxr), []byte("old boot-ctxr.bin"), 0o644)
	a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "aura", "b"))
	a.Sighting = true
	if _, err := f.h.stage(context.Background(), "j1", a); err != nil {
		t.Fatal(err)
	}
	os.Remove(filepath.Join(f.h.M1N1Dir, bootCtxrPrev))
	err := f.h.cleanup(context.Background(), "j1", false)
	if err == nil || !strings.Contains(err.Error(), bootCtxr) {
		t.Fatalf("expected error restoring missing %s backup, got %v", bootCtxr, err)
	}
	if got, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); string(got) != "old boot.bin" {
		t.Errorf("boot.bin was not restored when %s backup was missing", bootCtxr)
	}
	if _, err := os.Stat(filepath.Join(f.h.WorkDir, candidateState)); err != nil {
		t.Errorf("candidate state should remain when restore partially failed: %v", err)
	}
}

func TestANewBootBinThatIsNotSoundIsRefusedAndBootBinStays(t *testing.T) {
	gz := func(u []byte) []byte {
		var z bytes.Buffer
		w := gzip.NewWriter(&z)
		w.Write(u)
		w.Close()
		return z.Bytes()
	}
	for _, c := range []struct {
		name, want string
		build      func(m, d, u []byte) []byte
	}{
		{"empty", "it is empty", func(m, d, u []byte) []byte { return nil }},
		{"cut in m1n1", "does not start with the candidate's m1n1", func(m, d, u []byte) []byte { return m[:100] }},
		{"another m1n1", "does not start with the candidate's m1n1", func(m, d, u []byte) []byte {
			return testBootBin(append([]byte("x"), m[1:]...), d, u, "")
		}},
		{"no device tree", "no device tree follows m1n1", func(m, d, u []byte) []byte { return testBootBin(m, nil, u, "") }},
		{"cut in a device tree", "device tree 2 is cut short", func(m, d, u []byte) []byte { return append(append([]byte{}, m...), d[:100]...) }},
		{"no U-Boot", "no gzipped U-Boot", func(m, d, u []byte) []byte { return append(append([]byte{}, m...), d...) }},
		{"cut in U-Boot", "U-Boot is cut short", func(m, d, u []byte) []byte {
			b := testBootBin(m, d, u, "")
			return b[:len(b)-10]
		}},
		{"another U-Boot", "U-Boot is not the candidate's", func(m, d, u []byte) []byte { return testBootBin(m, d, u[:10], "") }},
		{"junk after U-Boot", "unexpected bytes after U-Boot", func(m, d, u []byte) []byte {
			return append(append(append([]byte{}, m...), d...), append(gz(u), "rm -rf /\n"...)...)
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newCandidateMac(t)
			f.bootBin = c.build
			a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "m1n1-aurora", "b"))
			a.Sighting = true
			_, err := f.h.stage(context.Background(), "j1", a)
			if err == nil || !strings.Contains(err.Error(), c.want) || !strings.Contains(err.Error(), "boot.bin is unchanged") {
				t.Fatalf("err = %v, want %q", err, c.want)
			}
			if now, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); string(now) != "old boot.bin" {
				t.Errorf("boot.bin changed: %d bytes", len(now))
			}
			if _, err := os.Stat(filepath.Join(f.h.M1N1Dir, "boot-candidate.bin")); err == nil {
				t.Error("the refused boot.bin was left behind")
			}
		})
	}
}

func TestACandidateWithoutUBootIsRefusedBeforeBuildingABootBin(t *testing.T) {
	f := newCandidateMac(t)
	a := candidateArgs(t, candidatePkg(t, "linux-asahi", "k"), candidatePkg(t, "uboot-aurora", "b"))
	a.Sighting = true
	orig := f.h.Run
	f.h.Run = func(ctx context.Context, env []string, name string, args ...string) ([]byte, error) {
		out, err := orig(ctx, env, name, args...)
		if name == "pacman" {
			os.Remove(filepath.Join(args[slices.Index(args, "--sysroot")+1], "usr/lib/asahi-boot/u-boot-nodtb.bin"))
		}
		return out, err
	}
	_, err := f.h.stage(context.Background(), "j1", a)
	if err == nil || !strings.Contains(err.Error(), "no usr/lib/asahi-boot/u-boot-nodtb.bin") || f.ran("update-m1n1") != nil {
		t.Fatalf("err = %v, update-m1n1 %q", err, f.ran("update-m1n1"))
	}
	if now, _ := os.ReadFile(filepath.Join(f.h.M1N1Dir, "boot.bin")); string(now) != "old boot.bin" {
		t.Errorf("boot.bin changed")
	}
}

// On a Candidate boot the running root is @lab-candidate, whose kernels are
// the set's: preflight must not call the known-good kernel gone, nor send
// anyone to lab baseline, which would make the candidate's kernel known-good.
func TestPreflightOnACandidateBootDoesNotCallTheKnownGoodKernelGone(t *testing.T) {
	kg := &KnownGood{Kernel: "7.2.11-15-1-ARCH"}
	none := func(string) bool { return false }
	cand := "root=UUID=abcd rootflags=subvol=@lab-candidate,compress=zstd maclab.job=j1"
	problem, note := knownGoodCheck(cand, "kernel-aurora16", kg, nil, none)
	if problem != "" || api.StaleKnownGood(problem) {
		t.Errorf("problem %q on a Candidate boot", problem)
	}
	if note != "Candidate boot of set kernel-aurora16: the known-good system is untouched in @ (known-good kernel 7.2.11-15-1-ARCH)" {
		t.Errorf("note %q", note)
	}
	problem, note = knownGoodCheck(candidateKG, "", kg, nil, none)
	if !api.StaleKnownGood(problem) || note != "" {
		t.Errorf("on @: problem %q, note %q", problem, note)
	}
	if problem, _ = knownGoodCheck(candidateKG, "", kg, nil, func(string) bool { return true }); problem != "" {
		t.Errorf("installed known-good: %q", problem)
	}
	if problem, _ = knownGoodCheck(candidateKG, "", nil, errors.New("no known-good.json"), none); problem != "no known-good.json" {
		t.Errorf("unreadable known-good: %q", problem)
	}
}

// snapper's units would fail in the candidate, whose /.snapshots is an empty
// directory, and count as the set's failed units: they are masked there, and
// @ is untouched.
func TestSnapperIsMaskedInTheCandidateOnly(t *testing.T) {
	f := newCandidateMac(t)
	at := filepath.Join(f.h.Top, "@")
	if _, err := f.h.stage(context.Background(), "j1", candidateArgs(t)); err != nil {
		t.Fatal(err)
	}
	cand := filepath.Join(f.h.Top, api.CandidateSubvolume)
	for _, u := range []string{"snapper-cleanup.service", "snapper-cleanup.timer", "snapper-timeline.service", "snapper-timeline.timer"} {
		if l, err := os.Readlink(filepath.Join(cand, "etc/systemd/system", u)); err != nil || l != "/dev/null" {
			t.Errorf("%s in the candidate: %q %v, want masked", u, l, err)
		}
		if _, err := os.Lstat(filepath.Join(at, "etc/systemd/system", u)); err == nil {
			t.Errorf("%s masked in @", u)
		}
	}
}
