package agent

// An uploaded script runs as root on the Mac's own system, and may change
// what the job's restore reboot returns to: a package upgrade rebuilds the
// initramfs the Known-good kernel boots with (issue 89). Before a script
// test lab-agent saves every file under /boot and the ESP and the installed
// packages' versions; after it, it puts back what the script changed.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// bootGuard is one script test's save of the Mac's way back.
type bootGuard struct {
	roots []string // the trees saved: /boot and the ESP
	skip  []string // trees left alone: the lab's stage, wherever it is
	save  string   // where the saved files are kept, outside the roots
	cache string   // pacman's package cache
	// pacman runs pacman; replaced in tests.
	pacman func(ctx context.Context, args ...string) ([]byte, error)

	files map[string]savedFile // by path
	pkgs  map[string]string    // version by package name
}

type savedFile struct {
	sum  [sha256.Size]byte
	mode fs.FileMode
}

func runPacman(ctx context.Context, args ...string) ([]byte, error) {
	return exec.CommandContext(ctx, "pacman", args...).CombinedOutput()
}

// newBootGuard is the guard of a script test of job on this Mac: /boot and
// the ESP, but the lab's staged entries, saved under the job's own dir. nil
// on a system with no pacman, which is no Omarchy.
func (l *Linux) newBootGuard(job string) *bootGuard {
	if _, err := exec.LookPath("pacman"); err != nil {
		return nil
	}
	roots := []string{"/boot"}
	if esp, err := findESP(); err == nil && !within(esp.Target, "/boot") {
		roots = append(roots, esp.Target)
	}
	return &bootGuard{roots: roots, skip: []string{stageDir()}, save: filepath.Join(l.jobDir(job), "boot-save"), cache: "/var/cache/pacman/pkg", pacman: runPacman}
}

// guardFor is the guard of test t of job, or nil when t is no uploaded script.
func (l *Linux) guardFor(job string, t api.TestSpec) *bootGuard {
	if !t.GuardsBoot() {
		return nil
	}
	return l.newBootGuard(job)
}

// within is whether path is dir or under it.
func within(path, dir string) bool {
	rel, err := filepath.Rel(dir, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, "../")
}

// skipped is whether path is the lab's own, which the guard leaves alone:
// under its stage, or named maclab-something (its stage on the ESP, its
// entries, GRUB's maclab.env and maclab.cfg).
func (g *bootGuard) skipped(path string) bool {
	switch name := filepath.Base(path); {
	case strings.HasPrefix(name, entryPrefix), name == envName, name == maclabCfg, name == filepath.Base(defaultStage):
		return true
	}
	for _, s := range g.skip {
		if within(path, s) {
			return true
		}
	}
	return false
}

// walk calls f for each regular file under the roots, but the skipped trees.
func (g *bootGuard) walk(f func(path string, info fs.FileInfo) error) error {
	for _, root := range g.roots {
		err := filepath.Walk(root, func(path string, info fs.FileInfo, err error) error {
			if err != nil {
				if errors.Is(err, fs.ErrNotExist) {
					return nil
				}
				return err
			}
			if g.skipped(path) {
				if info.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if !info.Mode().IsRegular() {
				return nil
			}
			return f(path, info)
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// packages is pacman's list of installed packages and their versions.
func (g *bootGuard) packages(ctx context.Context) (map[string]string, error) {
	out, err := g.pacman(ctx, "-Q")
	if err != nil {
		return nil, fmt.Errorf("pacman -Q: %v: %s", err, bytes.TrimSpace(out))
	}
	pkgs := map[string]string{}
	for _, line := range strings.Split(string(out), "\n") {
		if name, ver, ok := strings.Cut(strings.TrimSpace(line), " "); ok {
			pkgs[name] = ver
		}
	}
	return pkgs, nil
}

// take saves the files and the packages' versions as they are now.
func (g *bootGuard) take(ctx context.Context) error {
	os.RemoveAll(g.save)
	pkgs, err := g.packages(ctx)
	if err != nil {
		return err
	}
	files := map[string]savedFile{}
	err = g.walk(func(path string, info fs.FileInfo) error {
		sum, err := copyFileSum(path, filepath.Join(g.save, path), info.Mode().Perm())
		if err != nil {
			return err
		}
		files[path] = savedFile{sum, info.Mode().Perm()}
		return nil
	})
	if err != nil {
		os.RemoveAll(g.save)
		return err
	}
	g.files, g.pkgs = files, pkgs
	return nil
}

// copyFileSum copies src to dst, making dst's dir, and gives src's sha256.
func copyFileSum(src, dst string, perm fs.FileMode) (sum [sha256.Size]byte, err error) {
	in, err := os.Open(src)
	if err != nil {
		return sum, err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return sum, err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, perm)
	if err != nil {
		return sum, err
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(out, h), in)
	if err == nil {
		err = out.Sync()
	}
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	copy(sum[:], h.Sum(nil))
	return sum, err
}

func fileSum(path string) (sum [sha256.Size]byte, err error) {
	f, err := os.Open(path)
	if err != nil {
		return sum, err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return sum, err
	}
	copy(sum[:], h.Sum(nil))
	return sum, nil
}

// putBack puts back what the script changed since take, and says what that
// was and what could not be put back; "" when it changed nothing. Packages
// go back first, from pacman's cache, as their hooks rebuild files under
// /boot; then every saved file goes back as it was, and a file the script
// added there is removed. A package the script added stays.
func (g *bootGuard) putBack(ctx context.Context) string {
	defer os.RemoveAll(g.save)
	if g.files == nil {
		return ""
	}
	var changed, notBack []string

	now, err := g.packages(ctx)
	if err != nil {
		notBack = append(notBack, "the packages: "+err.Error())
	}
	var reinstall []string
	for _, name := range sortedKeys(g.pkgs) {
		was, is := g.pkgs[name], now[name]
		if now == nil || was == is {
			continue
		}
		if is == "" {
			changed = append(changed, fmt.Sprintf("%s %s removed", name, was))
		} else {
			changed = append(changed, fmt.Sprintf("%s %s to %s", name, was, is))
		}
		file := g.cached(name, was)
		if file == "" {
			notBack = append(notBack, fmt.Sprintf("%s %s is not in pacman's cache", name, was))
			continue
		}
		reinstall = append(reinstall, file)
	}
	if len(reinstall) > 0 {
		if out, err := g.pacman(ctx, append([]string{"-U", "--noconfirm"}, reinstall...)...); err != nil {
			notBack = append(notBack, fmt.Sprintf("pacman -U: %v: %s", err, lastLine(out)))
		}
	}

	var files int
	seen := map[string]bool{}
	err = g.walk(func(path string, info fs.FileInfo) error {
		seen[path] = true
		if _, ok := g.files[path]; !ok {
			files++
			if err := os.Remove(path); err != nil {
				notBack = append(notBack, err.Error())
			}
		}
		return nil
	})
	if err != nil {
		notBack = append(notBack, err.Error())
	}
	for _, path := range sortedKeys(g.files) {
		f := g.files[path]
		if seen[path] {
			if sum, err := fileSum(path); err == nil && sum == f.sum {
				continue
			}
		}
		files++
		if _, err := copyFileSum(filepath.Join(g.save, path), path, f.mode); err != nil {
			notBack = append(notBack, err.Error())
		}
	}
	if files > 0 {
		changed = append(changed, fmt.Sprintf("%d %s under %s", files, plural(files, "file", "files"), strings.Join(g.roots, " and ")))
	}
	if len(changed) == 0 && len(notBack) == 0 {
		return ""
	}
	say := "the script changed the Mac's boot (" + strings.Join(changed, "; ") + ")"
	if len(notBack) == 0 {
		return say + ": lab-agent put it back before the restore reboot"
	}
	return say + ": lab-agent put back what it could; not put back: " + strings.Join(notBack, "; ")
}

// cached is pacman's cached file of name at version, or "".
func (g *bootGuard) cached(name, version string) string {
	matches, _ := filepath.Glob(filepath.Join(g.cache, name+"-"+version+"-*.pkg.tar.*"))
	for _, m := range matches {
		if !strings.HasSuffix(m, ".sig") {
			return m
		}
	}
	return ""
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func plural(n int, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

func lastLine(b []byte) string {
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	return lines[len(lines)-1]
}
