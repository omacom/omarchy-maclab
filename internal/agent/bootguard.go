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
	"sync"
	"time"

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

// savedFile is a saved regular file (its sha256 and mode) or link (where
// it points).
type savedFile struct {
	sum  [sha256.Size]byte
	mode fs.FileMode
	link string
}

// runPacman runs pacman in its own process group: at the put-back's
// deadline its hooks (mkinitcpio) end with it, and nothing they leave
// holds the output open.
func runPacman(ctx context.Context, args ...string) ([]byte, error) {
	return combinedGroup(exec.CommandContext(ctx, "pacman", args...))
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

// guardRuns are the script tests whose boot is guarded now. A reboot or a
// cleanup settles them first: it stops each script and waits for it to put
// the boot back, so the Mac never restarts on a boot half put back.
type guardRuns struct {
	mu   sync.Mutex
	runs map[*guardRun]bool
	// the last put-back's job and what it said, for labd to ask after a
	// cancel took the test's own result
	lastJob, lastSaid string
}

type guardRun struct {
	job  string
	stop context.CancelFunc
	done chan struct{}
}

// start is a guarded script test beginning: its script runs under the
// context it gives, which settle cancels.
func (r *guardRuns) start(ctx context.Context, job string) (context.Context, *guardRun) {
	ctx, cancel := context.WithCancel(ctx)
	run := &guardRun{job: job, stop: cancel, done: make(chan struct{})}
	r.mu.Lock()
	if r.runs == nil {
		r.runs = map[*guardRun]bool{}
	}
	r.runs[run] = true
	r.mu.Unlock()
	return ctx, run
}

// end is the test done, the boot put back; said is what the put-back said.
func (r *guardRuns) end(run *guardRun, said string) {
	r.mu.Lock()
	delete(r.runs, run)
	r.lastJob, r.lastSaid = run.job, said
	r.mu.Unlock()
	run.stop()
	close(run.done)
}

// settle stops every guarded script and waits, up to wait in all, for each
// to put the boot back.
func (r *guardRuns) settle(wait time.Duration) {
	r.mu.Lock()
	var runs []*guardRun
	for run := range r.runs {
		runs = append(runs, run)
	}
	r.mu.Unlock()
	if len(runs) == 0 {
		return
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	for _, run := range runs {
		run.stop()
		select {
		case <-run.done:
		case <-timer.C:
			return
		}
	}
}

// PutBackBoot stops job's guarded script, waits for it to put the boot
// back, and says what the put-back said: labd asks it of a job canceled
// during a script, whose test result it no longer waits for.
func (l *Linux) PutBackBoot(job string) string {
	l.guards.settle(settleWait)
	l.guards.mu.Lock()
	defer l.guards.mu.Unlock()
	if l.guards.lastJob != job {
		return ""
	}
	return l.guards.lastSaid
}

// settleWait is how long a reboot or a cleanup waits for a put-back.
const settleWait = api.BootPutBack + time.Minute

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

// walk calls f for each regular file and link under the roots, but the
// skipped trees. It follows no link.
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
			if !info.Mode().IsRegular() && info.Mode()&fs.ModeSymlink == 0 {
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

// take saves the files, the links and the packages' versions as they are now.
func (g *bootGuard) take(ctx context.Context) error {
	os.RemoveAll(g.save)
	pkgs, err := g.packages(ctx)
	if err != nil {
		return err
	}
	files := map[string]savedFile{}
	err = g.walk(func(path string, info fs.FileInfo) error {
		if info.Mode()&fs.ModeSymlink != 0 {
			to, err := os.Readlink(path)
			files[path] = savedFile{link: to}
			return err
		}
		sum, err := copyFileSum(path, filepath.Join(g.save, path), info.Mode().Perm())
		if err != nil {
			return err
		}
		files[path] = savedFile{sum: sum, mode: info.Mode().Perm()}
		return nil
	})
	if err != nil {
		os.RemoveAll(g.save)
		return err
	}
	g.files, g.pkgs = files, pkgs
	return nil
}

// copyFileSum copies src to a new file dst, making dst's dir, and gives
// src's sha256. dst must not exist: nothing is written through a link.
func copyFileSum(src, dst string, perm fs.FileMode) (sum [sha256.Size]byte, err error) {
	in, err := os.Open(src)
	if err != nil {
		return sum, err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return sum, err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, perm)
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

// same is whether path is still what f saved: the same link, or a regular
// file with the same bytes.
func (f savedFile) same(path string) bool {
	info, err := os.Lstat(path)
	switch {
	case err != nil:
		return false
	case f.link != "":
		to, err := os.Readlink(path)
		return info.Mode()&fs.ModeSymlink != 0 && err == nil && to == f.link
	case !info.Mode().IsRegular():
		return false
	}
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	h := sha256.New()
	if _, err := io.Copy(h, file); err != nil {
		return false
	}
	return bytes.Equal(h.Sum(nil), f.sum[:])
}

// realDirs makes every dir from root down to dir a real dir: a link, or a
// file, the script put in the place of one is removed first, so nothing
// put back lands outside the root.
func realDirs(root, dir string) error {
	rel, err := filepath.Rel(root, dir)
	if err != nil {
		return err
	}
	at := root
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		if part == "." {
			continue
		}
		at = filepath.Join(at, part)
		info, err := os.Lstat(at)
		if err == nil && info.IsDir() {
			continue
		}
		if err == nil {
			if err := os.Remove(at); err != nil {
				return err
			}
		}
		if err := os.Mkdir(at, 0o755); err != nil {
			return err
		}
	}
	return nil
}

// rootOf is the root path is under.
func (g *bootGuard) rootOf(path string) string {
	for _, r := range g.roots {
		if within(path, r) {
			return r
		}
	}
	return filepath.Dir(path)
}

// putOne puts path back as f saved it, replacing whatever is there now.
func (g *bootGuard) putOne(path string, f savedFile) error {
	if err := realDirs(g.rootOf(path), filepath.Dir(path)); err != nil {
		return err
	}
	if err := os.RemoveAll(path); err != nil {
		return err
	}
	if f.link != "" {
		return os.Symlink(f.link, path)
	}
	_, err := copyFileSum(filepath.Join(g.save, path), path, f.mode)
	return err
}

// putBack puts back what the script changed since take, and says what that
// was and what could not be put back; "" when it changed nothing. Packages
// go back first, from pacman's cache, as their hooks rebuild files under
// /boot; then every saved file and link goes back as it was, and a file or
// link the script added there is removed. A package the script added stays.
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
	err = g.walk(func(path string, info fs.FileInfo) error {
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
		if f.same(path) {
			continue
		}
		files++
		if err := g.putOne(path, f); err != nil {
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
