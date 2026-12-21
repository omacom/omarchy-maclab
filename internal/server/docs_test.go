package server

import (
	"archive/tar"
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/githubtest"
)

// The docs hook (docs.go), tested against the stand-in for GitHub: no test
// here calls GitHub.

const docsSecret = "the-docs-hook-secret"

type docsLab struct {
	t      *testing.T
	s      *Server
	url    string
	gh     *githubtest.Server
	dir    string
	logs   *logBuf
	cfg    Config
	cancel context.CancelFunc
	n      int
}

// newDocsLab is a labd with the docs hook: its secret in a file only its
// account reads, its folder there, and GitHub played by the stand-in.
func newDocsLab(t *testing.T, config func(*Config)) *docsLab {
	t.Helper()
	gh := githubtest.New("the-client-id", "the-client-secret")
	ghs := httptest.NewServer(gh)
	t.Cleanup(ghs.Close)
	secret := filepath.Join(t.TempDir(), "docs-hook-secret")
	if err := os.WriteFile(secret, []byte(docsSecret+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), "docs")
	if err := os.Mkdir(dir, 0o750); err != nil {
		t.Fatal(err)
	}
	cfg := Config{DataDir: t.TempDir(), Admins: []int64{testAccount(harnessAdmin)},
		Docs: DocsConfig{Dir: dir, Secret: secret, API: ghs.URL}}
	if config != nil {
		config(&cfg)
	}
	l := &docsLab{t: t, gh: gh, dir: cfg.Docs.Dir, cfg: cfg}
	l.start()
	return l
}

// start starts labd on the lab's data, as a restart does.
func (l *docsLab) start() {
	l.t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	l.logs = &logBuf{}
	s, err := newWith(harnessMaintainer, harnessToken, ctx, l.cfg, log.New(l.logs, "labd: ", 0))
	if err != nil {
		cancel()
		l.t.Fatal(err)
	}
	seeded(l.t, s, harnessAdmin, "lab_hedy")
	hs := httptest.NewServer(s.Handler())
	l.s, l.url, l.cancel = s, hs.URL, cancel
	l.t.Cleanup(func() {
		cancel()
		hs.Close()
		waitServer(l.t, s)
	})
}

// restart stops labd and starts it again on the same data.
func (l *docsLab) restart() {
	l.t.Helper()
	l.cancel()
	waitServer(l.t, l.s)
	l.start()
}

// commit adds a commit to the stand-in's repository, following parent ("" for
// none), whose tarball holds entries; the pages of version when none.
func (l *docsLab) commit(parent string, entries ...githubtest.TarEntry) string {
	l.n++
	sum := sha1.Sum(fmt.Appendf(nil, "commit %d", l.n))
	sha := hex.EncodeToString(sum[:])
	if entries == nil {
		entries = pages(fmt.Sprintf("version %d", l.n))
	}
	entries = append([]githubtest.TarEntry{{Name: "README.md", Body: "the repository"}}, entries...)
	var parents []string
	if parent != "" {
		parents = []string{parent}
	}
	l.gh.AddCommit(sha, githubtest.Tar("omacom-omarchy-maclab-"+sha[:7], sha, entries...), parents...)
	return sha
}

// pages are a docs set whose front page says what.
func pages(what string) []githubtest.TarEntry {
	return []githubtest.TarEntry{
		{Name: "docs/", Type: tar.TypeDir},
		{Name: "docs/site/", Type: tar.TypeDir},
		{Name: "docs/site/index.html", Body: "<h1>" + what + "</h1>"},
		{Name: "docs/site/lab/power-ladder.html", Body: "<p>" + what + "</p>"},
		{Name: "docs/site/nav.json", Body: "{}"},
	}
}

func pushBody(sha, ref, repo string) []byte {
	b, _ := json.Marshal(map[string]any{"ref": ref, "before": strings.Repeat("0", 40), "after": sha, "deleted": false,
		"repository": map[string]any{"full_name": repo}})
	return b
}

func sign(secret string, body []byte) string {
	m := hmac.New(sha256.New, []byte(secret))
	m.Write(body)
	return "sha256=" + hex.EncodeToString(m.Sum(nil))
}

// deliver posts a delivery as GitHub does; signature "" sends none.
func (l *docsLab) deliver(event, id string, body []byte, signature string) (int, string) {
	l.t.Helper()
	req, _ := http.NewRequest("POST", l.url+"/api/docs/hook", strings.NewReader(string(body)))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "GitHub-Hookshot/test")
	req.Header.Set("X-GitHub-Event", event)
	if id != "" {
		req.Header.Set("X-GitHub-Delivery", id)
	}
	if signature != "" {
		req.Header.Set("X-Hub-Signature-256", signature)
	}
	res, err := apiClient.Do(req)
	if err != nil {
		l.t.Fatal(err)
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(out)
}

// push delivers a signed push of sha to main, which labd takes at once.
func (l *docsLab) push(id, sha string) {
	l.t.Helper()
	body := pushBody(sha, "refs/heads/main", githubtest.Repository)
	if code, said := l.deliver("push", id, body, sign(docsSecret, body)); code != http.StatusAccepted {
		l.t.Fatalf("delivery %s of %s: %d %s", id, sha, code, said)
	}
}

// current is the commit whose pages the web reads, "" for none.
func (l *docsLab) current() string {
	target, err := os.Readlink(filepath.Join(l.dir, "current"))
	if err != nil {
		return ""
	}
	return target
}

// sets is every entry of the docs folder but current.
func (l *docsLab) sets() []string {
	l.t.Helper()
	entries, err := os.ReadDir(l.dir)
	if err != nil {
		l.t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		if e.Name() != "current" {
			names = append(names, e.Name())
		}
	}
	slices.Sort(names)
	return names
}

// said waits for labd's log to say want.
func (l *docsLab) said(want string) {
	l.t.Helper()
	for deadline := time.Now().Add(10 * time.Second); !strings.Contains(l.logs.String(), want); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			l.t.Fatalf("labd's log lacks %q:\n%s", want, l.logs.String())
		}
	}
}

func (l *docsLab) published(sha string) {
	l.t.Helper()
	l.said("docs: published " + sha)
	if got := l.current(); got != sha {
		l.t.Fatalf("current is %q, want %s", got, sha)
	}
}

// A signed delivery for main publishes that commit's pages under its id,
// for the web to read, and current moves to them in one step: a reader of
// current finds a whole set at every moment.
func TestASignedDeliveryForMainPublishesThatCommitsPages(t *testing.T) {
	l := newDocsLab(t, nil)
	a := l.commit("")
	l.push("delivery-1", a)
	l.published(a)
	page, err := os.ReadFile(filepath.Join(l.dir, "current", "lab", "power-ladder.html"))
	if err != nil || string(page) != "<p>version 1</p>" {
		t.Fatalf("the published page: %q %v", page, err)
	}
	if _, err := os.Stat(filepath.Join(l.dir, "current", "README.md")); err == nil {
		t.Error("a file outside docs/site/ was published")
	}
	// labd writes them; the web's group reads them, whatever labd's umask.
	filepath.WalkDir(filepath.Join(l.dir, a), func(path string, d os.DirEntry, err error) error {
		info, _ := os.Lstat(path)
		want := os.FileMode(0o640)
		if d.IsDir() {
			want = os.ModeDir | 0o750
		}
		if info.Mode() != want {
			t.Errorf("%s is %v, want %v", path, info.Mode(), want)
		}
		// The web shows a file's time as the day the page last changed.
		if commitTime := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC); !d.IsDir() && !info.ModTime().Equal(commitTime) {
			t.Errorf("%s has the time %v, want the commit's %v", path, info.ModTime(), commitTime)
		}
		return nil
	})
	if got := l.sets(); !slices.Equal(got, []string{a}) {
		t.Errorf("the docs folder holds %v", got)
	}

	// Two readers of current while sets are swapped in. One reads as the
	// web does (web/lib/docs/folder.ts readDocs): it follows the link once
	// and reads the files of the set it found. The other opens each file
	// through the link. On macOS a lookup that meets the link as it is
	// renamed over can fail with EINVAL (seen once in 3,021 reads on CI's
	// macOS runners); there, and only a few times, a reader may try again.
	// Nothing else may fail.
	mayRetry := func(err error) bool { return runtime.GOOS == "darwin" && errors.Is(err, syscall.EINVAL) }
	const retriesAllowed = 10
	type reader struct {
		reads, misses, retries atomic.Int64
		missed                 atomic.Value
	}
	whole := regexp.MustCompile(`^<h1>version [1-4]</h1>$`)
	read := func(r *reader, followOnce bool, stop <-chan struct{}) {
		for {
			select {
			case <-stop:
				return
			default:
			}
			from := filepath.Join(l.dir, "current")
			if followOnce {
				set, err := filepath.EvalSymlinks(from)
				if mayRetry(err) {
					r.retries.Add(1)
					continue
				}
				if err != nil {
					r.reads.Add(1)
					r.misses.Add(1)
					r.missed.CompareAndSwap(nil, err.Error())
					continue
				}
				from = set
			}
			b, err := os.ReadFile(filepath.Join(from, "index.html"))
			if !followOnce && mayRetry(err) {
				r.retries.Add(1)
				continue
			}
			if err != nil || !whole.Match(b) {
				r.misses.Add(1)
				r.missed.CompareAndSwap(nil, fmt.Sprintf("%q %v", b, err))
			}
			r.reads.Add(1)
		}
	}
	var asTheWeb, throughTheLink reader
	stop := make(chan struct{})
	var readers sync.WaitGroup
	for _, r := range []struct {
		*reader
		followOnce bool
	}{{&asTheWeb, true}, {&throughTheLink, false}} {
		readers.Go(func() { read(r.reader, r.followOnce, stop) })
	}
	stopReaders := sync.OnceFunc(func() { close(stop); readers.Wait() })
	defer stopReaders()
	prev := a
	for i := range 3 {
		next := l.commit(prev)
		l.push(fmt.Sprintf("delivery-swap-%d", i), next)
		l.published(next)
		prev = next
	}
	stopReaders()
	for _, r := range []struct {
		*reader
		how string
	}{{&asTheWeb, "following current once"}, {&throughTheLink, "through current"}} {
		if r.misses.Load() != 0 || r.reads.Load() == 0 || r.retries.Load() > retriesAllowed {
			t.Errorf("a reader %s missed %d times and tried again %d in %d reads, first miss: %v", r.how, r.misses.Load(), r.retries.Load(), r.reads.Load(), r.missed.Load())
		}
		t.Logf("a reader %s: %d reads, %d tried again on EINVAL", r.how, r.reads.Load(), r.retries.Load())
	}
	if b, _ := os.ReadFile(filepath.Join(l.dir, "current", "index.html")); string(b) != "<h1>version 4</h1>" {
		t.Errorf("current serves %q", b)
	}
}

// What is not GitHub's signed push to main of this repository, or was
// delivered before, changes nothing and fetches nothing: no secret on the
// lab, no signature, a wrong one, another repository, another branch, and
// a delivery seen before, by this labd or the one before a restart.
func TestADeliveryThatIsNotTrustedChangesNothing(t *testing.T) {
	l := newDocsLab(t, nil)
	a := l.commit("")
	l.push("seen-before", a)
	l.published(a)
	b := l.commit(a)
	main := pushBody(b, "refs/heads/main", githubtest.Repository)
	for _, c := range []struct {
		why       string
		id        string
		body      []byte
		signature string
		code      int
	}{
		{"no signature", "d-1", main, "", http.StatusForbidden},
		{"a wrong signature", "d-2", main, sign("another-secret", main), http.StatusForbidden},
		{"a signature of another body", "d-3", main, sign(docsSecret, pushBody(a, "refs/heads/main", githubtest.Repository)), http.StatusForbidden},
		{"a signature that is no hex", "d-4", main, "sha256=zz", http.StatusForbidden},
		{"another repository", "d-5", pushBody(b, "refs/heads/main", "someone/omarchy-maclab"), "", http.StatusForbidden},
		{"another branch", "d-6", pushBody(b, "refs/heads/next", githubtest.Repository), "", http.StatusAccepted},
		{"a tag", "d-7", pushBody(b, "refs/tags/main", githubtest.Repository), "", http.StatusAccepted},
		{"a delivery seen before", "seen-before", main, "", http.StatusConflict},
		{"no delivery id", "", main, "", http.StatusBadRequest},
	} {
		sig := c.signature
		if sig == "" && c.why != "no signature" {
			sig = sign(docsSecret, c.body)
		}
		if code, said := l.deliver("push", c.id, c.body, sig); code != c.code {
			t.Errorf("%s: %d %s, want %d", c.why, code, said, c.code)
		}
	}
	l.restart()
	if code, said := l.deliver("push", "seen-before", main, sign(docsSecret, main)); code != http.StatusConflict {
		t.Errorf("a delivery seen before labd restarted: %d %s", code, said)
	}
	// The next good delivery is the first thing done since: nothing above
	// was fetched or published.
	c := l.commit(b)
	l.push("d-8", c)
	l.published(c)
	if got := l.gh.Fetched(); !slices.Equal(got, []string{a, c}) {
		t.Errorf("the tarballs fetched: %v, want %v", got, []string{a, c})
	}

	// A lab with no secret refuses every delivery, signed with anything.
	none := newDocsLab(t, func(c *Config) { c.Docs.Secret = filepath.Join(t.TempDir(), "no-such-file") })
	d := none.commit("")
	body := pushBody(d, "refs/heads/main", githubtest.Repository)
	for _, sig := range []string{"", sign("", body), sign(docsSecret, body)} {
		if code, said := none.deliver("push", "d-9", body, sig); code != http.StatusForbidden {
			t.Errorf("with no secret on the lab, signed %q: %d %s", sig, code, said)
		}
	}
	// A secret others can read is no secret.
	open := newDocsLab(t, nil)
	if err := os.Chmod(open.cfg.Docs.Secret, 0o644); err != nil {
		t.Fatal(err)
	}
	if code, said := open.deliver("push", "d-10", body, sign(docsSecret, body)); code != http.StatusForbidden {
		t.Errorf("with a secret others can read: %d %s", code, said)
	}
	time.Sleep(200 * time.Millisecond)
	if len(none.gh.Fetched()) != 0 || len(open.gh.Fetched()) != 0 || none.current() != "" || open.current() != "" {
		t.Errorf("a lab with no secret fetched %v %v", none.gh.Fetched(), open.gh.Fetched())
	}
	// A push as large as GitHub sends one is read whole.
	d2 := l.commit(c)
	large, _ := json.Marshal(map[string]any{"ref": "refs/heads/main", "after": d2, "repository": map[string]any{"full_name": githubtest.Repository},
		"commits": []map[string]string{{"message": strings.Repeat("x", 20<<20)}}})
	if code, said := l.deliver("push", "d-large", large, sign(docsSecret, large)); code != http.StatusAccepted {
		t.Errorf("a 20 MB push: %d %s", code, said)
	}
	l.published(d2)
	// GitHub's ping when the webhook is made is answered, and does nothing.
	ping := []byte(`{"zen":"Keep it logically awesome.","hook_id":1}`)
	if code, said := l.deliver("ping", "d-11", ping, sign(docsSecret, ping)); code != http.StatusOK {
		t.Errorf("a ping: %d %s", code, said)
	}
}

// Publishing only moves forward: a commit that is not ahead of the one
// published, older, the same or on another line, is dropped.
func TestAnOlderCommitArrivingLateDoesNotReplaceANewerOne(t *testing.T) {
	l := newDocsLab(t, nil)
	a := l.commit("")
	b := l.commit(a)
	l.push("d-b", b)
	l.published(b)
	l.push("d-a", a)
	l.said("docs: dropped " + a + ": it is not ahead of " + b + " (behind)")
	l.push("d-b-again", b)
	l.said("docs: dropped " + b + ": it is not ahead of " + b + " (identical)")
	other := l.commit(a)
	l.push("d-other", other)
	l.said("docs: dropped " + other + ": it is not ahead of " + b + " (diverged)")
	if l.current() != b {
		t.Fatalf("current is %s, want %s", l.current(), b)
	}
	if got := l.sets(); !slices.Equal(got, []string{b}) {
		t.Errorf("the docs folder holds %v", got)
	}
}

// Extraction is bounded: a tarball whose docs pages hold a link, a path
// with .., another kind of file, more than 2,000 files or more than 20 MB is
// refused whole, and nothing of it reaches the folder the web reads.
func TestATarballThatBreaksABoundIsRefusedWhole(t *testing.T) {
	many := []githubtest.TarEntry{{Name: "docs/site/", Type: tar.TypeDir}}
	for i := range 2001 {
		many = append(many, githubtest.TarEntry{Name: fmt.Sprintf("docs/site/p%d.html", i), Body: "p"})
	}
	exactly := slices.Clone(many[:2001])
	for _, c := range []struct {
		why     string
		entries []githubtest.TarEntry
		refused string
	}{
		{"a symbolic link", append(pages("x"), githubtest.TarEntry{Name: "docs/site/secrets.html", Type: tar.TypeSymlink, Linkname: "/var/lab/secrets/oobd.token"}), "is a link"},
		{"a hard link", append(pages("x"), githubtest.TarEntry{Name: "docs/site/again.html", Type: tar.TypeLink, Linkname: "omacom-omarchy-maclab-x/docs/site/index.html"}), "is a link"},
		{"a path with ..", append(pages("x"), githubtest.TarEntry{Name: "docs/site/../../../run/evil.html", Body: "x"}), ".."},
		{"a symbolic link outside docs/site", append(pages("x"), githubtest.TarEntry{Name: "tools/latest", Type: tar.TypeSymlink, Linkname: "/etc"}), "is a link"},
		{"a hard link outside docs/site", append(pages("x"), githubtest.TarEntry{Name: "tools/again", Type: tar.TypeLink, Linkname: "omacom-omarchy-maclab-x/README.md"}), "is a link"},
		{"a path with .. outside docs/site", append(pages("x"), githubtest.TarEntry{Name: "tools/../../evil", Body: "x"}), ".."},
		{"a device", append(pages("x"), githubtest.TarEntry{Name: "docs/site/tty", Type: tar.TypeChar}), "not a regular file"},
		{"2,001 files", many, "more than 2000 files"},
		{"20,000,001 bytes", []githubtest.TarEntry{{Name: "docs/site/big.bin", Size: 20_000_001}}, "more than 20 MB"},
		{"more than 20 MB in two files", []githubtest.TarEntry{{Name: "docs/site/a.bin", Size: 10_000_000}, {Name: "docs/site/b.bin", Size: 10_000_001}}, "more than 20 MB"},
		{"no docs pages", []githubtest.TarEntry{{Name: "cmd/labd/main.go", Body: "package main"}}, "no docs/site/"},
		{"one file twice", append(pages("x"), githubtest.TarEntry{Name: "docs/site/index.html", Body: "again"}), "twice"},
	} {
		t.Run(c.why, func(t *testing.T) {
			l := newDocsLab(t, nil)
			a := l.commit("")
			l.push("d-a", a)
			l.published(a)
			bad := l.commit(a, c.entries...)
			l.push("d-bad", bad)
			l.said("docs: refused " + bad + ": ")
			if !strings.Contains(l.logs.String(), c.refused) {
				t.Errorf("the refusal does not say %q:\n%s", c.refused, l.logs.String())
			}
			if l.current() != a {
				t.Errorf("current is %s", l.current())
			}
			if got := l.sets(); !slices.Equal(got, []string{a}) {
				t.Errorf("the docs folder holds %v", got)
			}
			if _, err := os.Stat(filepath.Join(filepath.Dir(l.dir), "run")); err == nil {
				t.Error("a file was written outside the docs folder")
			}
		})
	}
	// 2,000 files, and 20,000,000 bytes, are within the bounds.
	l := newDocsLab(t, nil)
	full := l.commit("", exactly[:2001]...)
	l.push("d-full", full)
	l.published(full)
	big := l.commit(full, githubtest.TarEntry{Name: "docs/site/a.bin", Size: 10_000_000}, githubtest.TarEntry{Name: "docs/site/b.bin", Size: 10_000_000})
	l.push("d-big", big)
	l.published(big)
}

// The deliveries labd took and had not fetched when it stopped are fetched
// at its next start, in the order they came and only forward.
func TestADeliveryTakenBeforeARestartIsFetchedAfterIt(t *testing.T) {
	l := newDocsLab(t, nil)
	a := l.commit("")
	b := l.commit(a)
	release := l.gh.HoldTarballs()
	// The newer commit's delivery comes first, and the older one's late.
	l.push("d-b", b)
	l.push("d-a", a)
	l.restart()
	release()
	l.published(b)
	l.said("docs: dropped " + a + ": it is not ahead of " + b + " (behind)")
	if !strings.Contains(l.logs.String(), "taken before labd's restart") {
		t.Errorf("labd does not say the delivery came before its restart:\n%s", l.logs.String())
	}
}

// A current that leads to no set leaves what is published unknown, and
// nothing is published over it.
func TestNothingIsPublishedOverACurrentThatIsNoSet(t *testing.T) {
	l := newDocsLab(t, nil)
	if err := os.Symlink("../elsewhere", filepath.Join(l.dir, "current")); err != nil {
		t.Fatal(err)
	}
	a := l.commit("")
	l.push("d-a", a)
	l.said("docs: " + a + " is not fetched: what is published cannot be told")
	if target, _ := os.Readlink(filepath.Join(l.dir, "current")); target != "../elsewhere" || len(l.gh.Fetched()) != 0 {
		t.Errorf("current leads to %q; fetched %v", target, l.gh.Fetched())
	}
}

// The last five sets are kept, current among them, and the older go.
func TestTheLastFiveSetsAreKept(t *testing.T) {
	l := newDocsLab(t, nil)
	var all []string
	prev := ""
	for i := range 7 {
		sha := l.commit(prev)
		l.push(fmt.Sprintf("d-%d", i), sha)
		l.published(sha)
		all, prev = append(all, sha), sha
	}
	want := slices.Sorted(slices.Values(all[2:]))
	if got := l.sets(); !slices.Equal(got, want) {
		t.Errorf("the docs folder holds\n %v\nwant\n %v", got, want)
	}
}

// A lab whose docs folder is not there (the mini before its set-up for the
// web) says so in its log and fetches nothing.
func TestAHookWithNoDocsFolderSaysSoAndDoesNothing(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "lab-web", "docs")
	l := newDocsLab(t, func(c *Config) { c.Docs.Dir = missing })
	a := l.commit("")
	l.push("d-a", a)
	l.said("docs: the docs folder " + missing + " is not there")
	if _, err := os.Stat(missing); err == nil || len(l.gh.Fetched()) != 0 {
		t.Errorf("the hook made its folder, or fetched %v", l.gh.Fetched())
	}
}

func (l *docsLab) syncDocs(token string) (int, string) {
	req, _ := http.NewRequest("POST", l.url+"/api/docs/sync", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := apiClient.Do(req)
	if err != nil {
		l.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, strings.TrimSpace(string(b))
}

func TestTheWebCanReadTheDocsLinkUnderLabdsUmask(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("only macOS checks the mode of the link")
	}
	l := newDocsLab(t, nil)
	a := l.commit("")
	l.gh.SetBranch("main", a)
	defer syscall.Umask(syscall.Umask(0o077))
	link := filepath.Join(l.dir, "current")
	check := func(step string) {
		t.Helper()
		if code, said := l.syncDocs("lab_hedy"); code != http.StatusOK || l.current() != a {
			t.Fatalf("%s: %d %q, current %s", step, code, said, l.current())
		}
		info, err := os.Lstat(link)
		if err != nil {
			t.Fatal(err)
		}
		if got := info.Mode(); got != os.ModeSymlink|0o750 {
			t.Errorf("%s: current is %v, want Lrwxr-x---", step, got)
		}
	}
	check("first publish")
	// Recreate the link left by an earlier publish under the same umask.
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(a, link); err != nil {
		t.Fatal(err)
	}
	check("same commit")
}

// lab docs sync publishes main's pages now, for an Admin alone.
func TestDocsSyncPublishesMainForAnAdmin(t *testing.T) {
	l := newDocsLab(t, nil)
	a := l.commit("")
	l.gh.SetBranch("main", a)
	sync := l.syncDocs
	if code, said := sync(harnessToken); code != http.StatusForbidden || l.current() != "" {
		t.Fatalf("a Maintainer's sync: %d %s", code, said)
	}
	if code, said := sync(""); code != http.StatusUnauthorized {
		t.Fatalf("a sync with no token: %d %s", code, said)
	}
	if code, said := sync("lab_hedy"); code != http.StatusOK || said != "Published the docs pages of "+a+"." || l.current() != a {
		t.Fatalf("an Admin's sync: %d %q, current %s", code, said, l.current())
	}
	if code, said := sync("lab_hedy"); code != http.StatusOK || said != "The docs pages of "+a+" are published already." {
		t.Errorf("a sync of what is published: %d %q", code, said)
	}
	b := l.commit(a, append(pages("y"), githubtest.TarEntry{Name: "docs/site/x", Type: tar.TypeSymlink, Linkname: "/"})...)
	l.gh.SetBranch("main", b)
	if code, said := sync("lab_hedy"); code != http.StatusUnprocessableEntity || !strings.Contains(said, "is a link") || l.current() != a {
		t.Errorf("a sync of a refused tarball: %d %q", code, said)
	}
	l.gh.Break(http.StatusServiceUnavailable)
	if code, said := sync("lab_hedy"); code != http.StatusServiceUnavailable {
		t.Errorf("a sync while GitHub is down: %d %q", code, said)
	}
}
