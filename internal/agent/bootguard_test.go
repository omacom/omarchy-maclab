package agent

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// fakePacman plays pacman over a package list: -Q lists it, -U installs
// the cached files it is given, whose names say package and version.
type fakePacman struct {
	pkgs map[string]string
	ran  [][]string
	// onU is what a package's install hook does, as mkinitcpio's rebuilds
	// the initramfs.
	onU func()
}

func (p *fakePacman) run(_ context.Context, args ...string) ([]byte, error) {
	p.ran = append(p.ran, args)
	switch args[0] {
	case "-Q":
		var b strings.Builder
		for _, name := range sortedKeys(p.pkgs) {
			b.WriteString(name + " " + p.pkgs[name] + "\n")
		}
		return []byte(b.String()), nil
	case "-U":
		for _, f := range args[2:] {
			base := strings.TrimSuffix(filepath.Base(f), "-aarch64.pkg.tar.zst")
			i := strings.LastIndex(base, "-")
			i = strings.LastIndex(base[:i], "-")
			p.pkgs[base[:i]] = base[i+1:]
		}
		if p.onU != nil {
			p.onU()
		}
	}
	return nil, nil
}

func writeBootFile(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func readBootFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// A script that upgrades a boot package and rebuilds the initramfs (issue
// 89) has both put back before the restore reboot: the package from
// pacman's cache, then every file under /boot as it was. The lab's own
// staged entries are left alone, and a package the script added stays.
func TestAScriptsChangesToTheBootArePutBack(t *testing.T) {
	dir := t.TempDir()
	boot, esp, cache := filepath.Join(dir, "boot"), filepath.Join(dir, "esp"), filepath.Join(dir, "cache")
	writeBootFile(t, filepath.Join(boot, "initramfs-linux-aurora.img"), "known-good initramfs")
	writeBootFile(t, filepath.Join(boot, "vmlinuz-linux-aurora"), "kernel")
	writeBootFile(t, filepath.Join(boot, "maclab", "j1", "uki.efi"), "staged")
	writeBootFile(t, filepath.Join(esp, "EFI", "BOOT", "limine.conf"), "entries")
	writeBootFile(t, filepath.Join(cache, "omarchy-mac-boot-20261121-1-aarch64.pkg.tar.zst"), "old pkg")
	writeBootFile(t, filepath.Join(cache, "omarchy-mac-boot-20261121-1-aarch64.pkg.tar.zst.sig"), "sig")

	pm := &fakePacman{pkgs: map[string]string{"omarchy-mac-boot": "20261121-1", "linux-aurora": "7.3.0-1"}}
	writeBootFile(t, filepath.Join(esp, "maclab.env"), "maclab_next=j1")
	g := &bootGuard{roots: []string{boot, esp}, save: filepath.Join(dir, "save"), cache: cache, pacman: pm.run}
	if err := g.take(context.Background()); err != nil {
		t.Fatal(err)
	}

	// The script: pacman -Syu, which rebuilds the initramfs, and more.
	pm.pkgs["omarchy-mac-boot"] = "20261129-3"
	pm.pkgs["stress-ng"] = "0.18-1"
	writeBootFile(t, filepath.Join(boot, "initramfs-linux-aurora.img"), "new initramfs")
	writeBootFile(t, filepath.Join(boot, "initramfs-linux-aurora-fallback.img"), "added")
	writeBootFile(t, filepath.Join(boot, "maclab", "j1", "uki.efi"), "the lab's, changed")
	os.Remove(filepath.Join(esp, "EFI", "BOOT", "limine.conf"))
	writeBootFile(t, filepath.Join(esp, "maclab.env"), "maclab_next=")
	// Putting the package back runs its hook, which rebuilds the image again.
	pm.onU = func() { writeBootFile(t, filepath.Join(boot, "initramfs-linux-aurora.img"), "rebuilt by the hook") }

	said := g.putBack(context.Background())
	for _, want := range []string{"omarchy-mac-boot 20261121-1 to 20261129-3", "3 files under", "put it back before the restore reboot"} {
		if !strings.Contains(said, want) {
			t.Errorf("putBack says %q, without %q", said, want)
		}
	}
	if pm.pkgs["omarchy-mac-boot"] != "20261121-1" || pm.pkgs["stress-ng"] != "0.18-1" {
		t.Errorf("packages after: %v", pm.pkgs)
	}
	u := pm.ran[len(pm.ran)-1]
	if u[0] != "-U" || len(u) != 3 || slices.ContainsFunc(u, func(a string) bool { return strings.HasSuffix(a, ".sig") }) {
		t.Errorf("pacman ran %v", u)
	}
	if got := readBootFile(t, filepath.Join(boot, "initramfs-linux-aurora.img")); got != "known-good initramfs" {
		t.Errorf("the initramfs is %q", got)
	}
	if got := readBootFile(t, filepath.Join(esp, "EFI", "BOOT", "limine.conf")); got != "entries" {
		t.Errorf("limine.conf is %q", got)
	}
	if _, err := os.Stat(filepath.Join(boot, "initramfs-linux-aurora-fallback.img")); !os.IsNotExist(err) {
		t.Errorf("the file the script added is still there: %v", err)
	}
	if got := readBootFile(t, filepath.Join(boot, "maclab", "j1", "uki.efi")); got != "the lab's, changed" {
		t.Errorf("the lab's staged entry was touched: %q", got)
	}
	if got := readBootFile(t, filepath.Join(esp, "maclab.env")); got != "maclab_next=" {
		t.Errorf("the lab's GRUB variables were touched: %q", got)
	}
	if _, err := os.Stat(g.save); !os.IsNotExist(err) {
		t.Errorf("the save is left behind: %v", err)
	}
}

// A script that changes nothing of the boot is not mentioned; one whose old
// package is gone from pacman's cache has the files put back and says what
// stays new.
func TestAScriptThatChangesNothingSaysNothingAndAnUncachedPackageIsNamed(t *testing.T) {
	dir := t.TempDir()
	boot := filepath.Join(dir, "boot")
	writeBootFile(t, filepath.Join(boot, "initramfs.img"), "known-good")
	pm := &fakePacman{pkgs: map[string]string{"linux-aurora": "7.3.0-1"}}
	guard := func() *bootGuard {
		g := &bootGuard{roots: []string{boot}, save: filepath.Join(dir, "save"), cache: filepath.Join(dir, "cache"), pacman: pm.run}
		if err := g.take(context.Background()); err != nil {
			t.Fatal(err)
		}
		return g
	}

	if said := guard().putBack(context.Background()); said != "" {
		t.Fatalf("nothing changed, yet putBack says %q", said)
	}

	g := guard()
	pm.pkgs["linux-aurora"] = "7.4.0-1"
	writeBootFile(t, filepath.Join(boot, "initramfs.img"), "new")
	said := g.putBack(context.Background())
	if !strings.Contains(said, "linux-aurora 7.3.0-1 is not in pacman's cache") || !strings.Contains(said, "not put back") {
		t.Errorf("putBack says %q", said)
	}
	if got := readBootFile(t, filepath.Join(boot, "initramfs.img")); got != "known-good" {
		t.Errorf("the initramfs is %q", got)
	}
}

// A script that puts links where saved files and dirs were does not have
// their targets written through: the links go, the saved files come back
// in real dirs, and a link /boot had is put back as a link.
func TestPuttingTheBootBackFollowsNoLink(t *testing.T) {
	dir := t.TempDir()
	boot, outside := filepath.Join(dir, "boot"), filepath.Join(dir, "etc")
	writeBootFile(t, filepath.Join(boot, "initramfs.img"), "known-good")
	writeBootFile(t, filepath.Join(boot, "EFI", "BOOT", "BOOTAA64.EFI"), "loader")
	writeBootFile(t, filepath.Join(outside, "passwd"), "keep me")
	writeBootFile(t, filepath.Join(outside, "BOOT", "BOOTAA64.EFI"), "keep me too")
	if err := os.Symlink("initramfs.img", filepath.Join(boot, "initramfs-current.img")); err != nil {
		t.Fatal(err)
	}
	pm := &fakePacman{pkgs: map[string]string{}}
	g := &bootGuard{roots: []string{boot}, save: filepath.Join(dir, "save"), cache: filepath.Join(dir, "cache"), pacman: pm.run}
	if err := g.take(context.Background()); err != nil {
		t.Fatal(err)
	}

	// The script: links in place of a saved file and of a saved dir, and the
	// saved link pointed elsewhere.
	os.Remove(filepath.Join(boot, "initramfs.img"))
	os.Symlink(filepath.Join(outside, "passwd"), filepath.Join(boot, "initramfs.img"))
	os.RemoveAll(filepath.Join(boot, "EFI"))
	os.Symlink(outside, filepath.Join(boot, "EFI"))
	os.Remove(filepath.Join(boot, "initramfs-current.img"))
	os.Symlink(filepath.Join(outside, "passwd"), filepath.Join(boot, "initramfs-current.img"))

	if said := g.putBack(context.Background()); !strings.Contains(said, "put it back") {
		t.Fatalf("putBack says %q", said)
	}
	if got := readBootFile(t, filepath.Join(outside, "passwd")); got != "keep me" {
		t.Errorf("a file outside /boot was written through a link: %q", got)
	}
	if got := readBootFile(t, filepath.Join(outside, "BOOT", "BOOTAA64.EFI")); got != "keep me too" {
		t.Errorf("a dir outside /boot was written through a link: %q", got)
	}
	for path, want := range map[string]string{"initramfs.img": "known-good", "EFI/BOOT/BOOTAA64.EFI": "loader"} {
		p := filepath.Join(boot, path)
		if info, err := os.Lstat(p); err != nil || !info.Mode().IsRegular() {
			t.Errorf("%s is not a regular file again: %v", path, err)
		} else if got := readBootFile(t, p); got != want {
			t.Errorf("%s is %q", path, got)
		}
	}
	if info, err := os.Lstat(filepath.Join(boot, "EFI")); err != nil || !info.IsDir() {
		t.Errorf("EFI is not a real dir again: %v", err)
	}
	if to, err := os.Readlink(filepath.Join(boot, "initramfs-current.img")); err != nil || to != "initramfs.img" {
		t.Errorf("the saved link points to %q: %v", to, err)
	}
}

// A reboot or a cleanup settles the guarded scripts first: each script is
// stopped, and the reboot waits until its boot is put back. labd, having
// canceled the job, hears what the put-back said.
func TestARebootWaitsForTheBootToBePutBack(t *testing.T) {
	l := &Linux{}
	runs := &l.guards
	ctx, run := runs.start(context.Background(), "j1")
	settled := make(chan struct{})
	go func() {
		runs.settle(time.Minute)
		close(settled)
	}()
	select {
	case <-ctx.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("settling did not stop the script")
	}
	select {
	case <-settled:
		t.Fatal("the reboot went ahead before the boot was put back")
	case <-time.After(50 * time.Millisecond):
	}
	runs.end(run, "the script changed the Mac's boot")
	select {
	case <-settled:
	case <-time.After(5 * time.Second):
		t.Fatal("the reboot still waits after the boot was put back")
	}
	if got := l.PutBackBoot("j1"); got != "the script changed the Mac's boot" {
		t.Errorf("labd hears %q of the canceled job's put-back", got)
	}
	if got := l.PutBackBoot("j2"); got != "" {
		t.Errorf("another job hears %q", got)
	}

	// With nothing guarded, a reboot does not wait.
	done := make(chan struct{})
	go func() { runs.settle(time.Minute); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("a reboot waits with no script running")
	}
}
