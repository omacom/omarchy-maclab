package server

// The docs hook (docs/plans/lab-web.md, step 1.5): when a change merges into
// this repository's main, GitHub tells labd at POST /api/docs/hook, and labd
// fetches that commit's docs pages, docs/site/, and puts them where the web
// reads them, with no Lab release. lab docs sync (POST /api/docs/sync) does
// the same for main as it is now, for an Admin.
//
// Before anything else a delivery is checked: GitHub's HMAC over the body as
// it came, then the exact repository and refs/heads/main, then a delivery id
// never seen before. The ids are kept in labd.db for docsDeliveriesKept, so a
// replay is refused after a restart too; one older than that still changes
// nothing, as it names a commit that is not ahead of the one published.
// labd answers at once and fetches in the background, one fetch at a time.
//
// A commit is published only forward: just before the swap, GitHub's compare
// of the published commit with the new one must say "ahead", that is, the
// new one has the published one as its ancestor. labd keeps no clone and a
// tarball carries no history, so GitHub's answer is what tells ancestry; an
// older commit, the same one, or one on another line (a force push) is
// dropped.
//
// Extraction is bounded: only docs/site/, regular files and folders only, no
// link and no .. anywhere, at most docsMaxFiles files and docsMaxBytes
// bytes. A tarball that breaks a bound is refused whole, before anything is
// written where the web reads: the set is unpacked in a folder of its own
// beside the others, renamed to the commit's id once whole, and current, a
// symbolic link, is swapped to it in one rename. The last docsKept sets are
// kept. labd writes them and the web's group reads them: folders 0750,
// files 0640, in the docs folder the mini's set-up makes for the web (lab
// account, group _labweb). Without that folder the hook says so in labd's
// log and does nothing.

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

// DocsConfig is where labd publishes the docs pages and what it trusts a
// delivery by.
type DocsConfig struct {
	// Dir is the folder the docs sets go in, which the web reads
	// (--docs, /var/lab-web/docs on the mini). "" or a folder that is not
	// there: the hook fetches nothing.
	Dir string
	// Secret is the file with the webhook's secret, readable by labd's
	// account alone (--docs-hook-secret-file). With none, every delivery is
	// refused.
	Secret string
	// API is GitHub's API, or a stand-in on this machine (--github-url).
	API string
}

const (
	docsRepository = "omacom/omarchy-maclab"
	docsRef        = "refs/heads/main"
	docsFolder     = "docs/site"
	docsMaxFiles   = 2000
	docsMaxBytes   = 20_000_000
	docsKept       = 5
	// docsDeliveriesKept is how long a delivery id is remembered.
	docsDeliveriesKept = 7 * 24 * time.Hour
	// A push's body (GitHub sends at most 25 MB), and the whole tarball as it comes and unpacked, which
	// is read through to find docs/site/ in it.
	docsBodyMax     = 25 << 20
	docsTarballMax  = 256 << 20
	docsUnpackedMax = 1 << 30
	docsEntriesMax  = 100_000
	// docsSyncWait is how long lab docs sync waits for its fetch: a lab
	// call lasts at most 50 s.
	docsSyncWait = 45 * time.Second
)

var reCommit = regexp.MustCompile(`^[0-9a-f]{40}$`)

// docsJob is one fetch: of a commit, or of main as it is now (sha "").
type docsJob struct {
	sha  string
	why  string
	done chan docsOutcome // nil when nobody waits
	// delivery is the delivery that asked, "" for lab docs sync: its fetch
	// is marked ended in labd.db once it ends.
	delivery string
}

// docsOutcome is how a fetch ended, as lab docs sync is told it.
type docsOutcome struct {
	code int
	said string
}

// docsRefusal is a tarball refused for breaking a bound.
type docsRefusal struct{ why string }

func (r *docsRefusal) Error() string { return r.why }

func refusedf(format string, args ...any) error {
	return &docsRefusal{fmt.Sprintf(format, args...)}
}

// hDocsHook takes GitHub's delivery.
func (s *Server) hDocsHook(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, docsBodyMax))
	if err != nil {
		httpErr(w, http.StatusRequestEntityTooLarge, "The delivery is over %d bytes.", docsBodyMax)
		return
	}
	secret := s.docsSecret()
	if secret == nil {
		httpErr(w, http.StatusForbidden, "This lab takes no delivery: the docs hook has no secret.")
		return
	}
	if !signedBy(secret, body, r.Header.Get("X-Hub-Signature-256")) {
		httpErr(w, http.StatusForbidden, "The signature does not match.")
		return
	}
	switch r.Header.Get("X-GitHub-Event") {
	case "push":
	case "ping":
		fmt.Fprintln(w, "pong")
		return
	default:
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprintln(w, "Only a push is acted on.")
		return
	}
	var push struct {
		Ref        string `json:"ref"`
		After      string `json:"after"`
		Deleted    bool   `json:"deleted"`
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &push); err != nil {
		httpErr(w, http.StatusBadRequest, "The delivery is not a push: %v", err)
		return
	}
	if push.Repository.FullName != docsRepository {
		httpErr(w, http.StatusForbidden, "A delivery for another repository.")
		return
	}
	if push.Ref != docsRef || push.Deleted {
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprintln(w, "Not main: nothing to fetch.")
		return
	}
	if !reCommit.MatchString(push.After) {
		httpErr(w, http.StatusBadRequest, "The push names no commit.")
		return
	}
	id := r.Header.Get("X-GitHub-Delivery")
	if !reDelivery.MatchString(id) {
		httpErr(w, http.StatusBadRequest, "The delivery has no id.")
		return
	}
	fresh, err := s.store.docsDelivery(id, push.After, s.now())
	if err != nil {
		httpErr(w, http.StatusInternalServerError, "%v", err)
		return
	}
	if !fresh {
		httpErr(w, http.StatusConflict, "This delivery was taken before.")
		return
	}
	select {
	case s.docs <- docsJob{sha: push.After, why: "delivery " + id, delivery: id}:
	default:
		s.store.forgetDocsDelivery(id)
		httpErr(w, http.StatusServiceUnavailable, "Too many fetches wait: deliver it again later.")
		return
	}
	w.WriteHeader(http.StatusAccepted)
	fmt.Fprintf(w, "Fetching %s.\n", push.After)
}

// reDelivery is GitHub's delivery id, a GUID, or anything as plain.
var reDelivery = regexp.MustCompile(`^[A-Za-z0-9-]{1,100}$`)

// signedBy reports whether header, GitHub's X-Hub-Signature-256, is the
// HMAC-SHA256 of body under secret, compared in constant time.
func signedBy(secret, body []byte, header string) bool {
	hexSum, ok := strings.CutPrefix(header, "sha256=")
	got, err := hex.DecodeString(hexSum)
	if !ok || err != nil {
		return false
	}
	m := hmac.New(sha256.New, secret)
	m.Write(body)
	return hmac.Equal(got, m.Sum(nil))
}

// docsSecret is the webhook's secret; nil when there is none, or when its
// file can be read by another account, which labd says once.
func (s *Server) docsSecret() []byte {
	path := s.cfg.Docs.Secret
	if path == "" {
		return nil
	}
	info, err := os.Lstat(path)
	if err != nil {
		if !os.IsNotExist(err) && !s.docsSecretTold.Swap(true) {
			s.log.Printf("docs: the docs hook's secret: %v. Every delivery is refused", err)
		}
		return nil
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
		if !s.docsSecretTold.Swap(true) {
			s.log.Printf("docs: %s is not a file only labd's account reads: chmod 600 it. Every delivery is refused", path)
		}
		return nil
	}
	b, err := os.ReadFile(path)
	if b = []byte(strings.TrimSpace(string(b))); err != nil || len(b) == 0 {
		return nil
	}
	return b
}

// hDocsSync is lab docs sync: an Admin's, it publishes main's pages now.
func (s *Server) hDocsSync(w http.ResponseWriter, r *http.Request) {
	p := credentialOf(r)
	if p == nil || !p.Admin {
		httpErr(w, http.StatusForbidden, "Only an Admin syncs the docs pages.")
		return
	}
	done := make(chan docsOutcome, 1)
	select {
	case s.docs <- docsJob{why: "lab docs sync by @" + p.Handle, done: done}:
	default:
		httpErr(w, http.StatusServiceUnavailable, "Too many fetches wait: run it again later.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), docsSyncWait)
	defer cancel()
	select {
	case o := <-done:
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(o.code)
		fmt.Fprintln(w, o.said)
	case <-ctx.Done():
		httpErr(w, http.StatusAccepted, "Still fetching: labd's log says whether the pages were published.")
	}
}

// docsLoop runs the fetches, one at a time: first those of the deliveries
// a labd stopped before it ended, in the order they came, then each as it
// comes.
func (s *Server) docsLoop() {
	for _, j := range s.unfinishedDocs() {
		if s.ctx.Err() != nil {
			return
		}
		s.runDocs(j)
	}
	for {
		select {
		case <-s.ctx.Done():
			return
		case j := <-s.docs:
			s.runDocs(j)
		}
	}
}

func (s *Server) runDocs(j docsJob) {
	o := s.publishDocs(j)
	if j.delivery != "" && s.ctx.Err() == nil {
		if err := s.store.docsDeliveryEnded(j.delivery); err != nil {
			s.log.Printf("docs: delivery %s: %v", j.delivery, err)
		}
	}
	if j.done != nil {
		j.done <- o
	}
}

// unfinishedDocs are the fetches of the deliveries whose fetch had not
// ended when labd stopped, oldest first. Each is published only if it is
// ahead of what is published by then.
func (s *Server) unfinishedDocs() []docsJob {
	ids, shas, err := s.store.unfinishedDocsDeliveries()
	if err != nil {
		s.log.Printf("docs: the deliveries not fetched yet: %v", err)
		return nil
	}
	var jobs []docsJob
	for i, id := range ids {
		jobs = append(jobs, docsJob{sha: shas[i], why: "delivery " + id + ", taken before labd's restart", delivery: id})
	}
	return jobs
}

// publishDocs fetches one commit's pages and publishes them, if it is ahead
// of the commit published.
func (s *Server) publishDocs(j docsJob) docsOutcome {
	o, line := s.docsStep(j)
	s.log.Printf("docs: %s (%s)", line, j.why)
	return o
}

// docsStep is publishDocs up to its line in labd's log, which it says once
// nothing of a set it did not publish is left.
func (s *Server) docsStep(j docsJob) (docsOutcome, string) {
	dir := s.cfg.Docs.Dir
	if info, err := os.Stat(dir); dir == "" || err != nil || !info.IsDir() {
		return docsOutcome{http.StatusServiceUnavailable, "This lab has no docs folder yet: nothing is fetched."},
			fmt.Sprintf("the docs folder %s is not there: the mini's set-up for the web makes it. Nothing is fetched", dir)
	}
	ctx, cancel := context.WithTimeout(s.ctx, 5*time.Minute)
	defer cancel()
	sha := j.sha
	if sha == "" {
		var err error
		if sha, err = s.docsMain(ctx); err != nil {
			return docsOutcome{http.StatusServiceUnavailable, "GitHub did not say where main is: " + err.Error()},
				fmt.Sprintf("GitHub did not say where main is: %v", err)
		}
	}
	current, err := docsCurrent(dir)
	if err != nil {
		return docsOutcome{http.StatusInternalServerError, "What is published cannot be told: " + err.Error()},
			fmt.Sprintf("%s is not fetched: what is published cannot be told: %v", sha, err)
	}
	if current == sha {
		if err := docsLinkMode(filepath.Join(dir, "current")); err != nil {
			return docsOutcome{http.StatusInternalServerError, "Cannot set the docs link's mode: " + err.Error()},
				fmt.Sprintf("cannot set the docs link's mode for %s: %v", sha, err)
		}
		if j.done != nil {
			return docsOutcome{http.StatusOK, "The docs pages of " + sha + " are published already."}, sha + " is published already"
		}
		return docsOutcome{http.StatusConflict, "It is published already."}, "dropped " + sha + ": it is not ahead of " + current + " (identical)"
	}
	removeLeftovers(dir)
	set, files, size, err := s.fetchDocs(ctx, sha, dir)
	defer os.RemoveAll(set)
	if refused := (*docsRefusal)(nil); errors.As(err, &refused) {
		return docsOutcome{http.StatusUnprocessableEntity, "The tarball of " + sha + " is refused: " + refused.Error()},
			fmt.Sprintf("refused %s: %v", sha, refused)
	}
	if err != nil {
		return docsOutcome{http.StatusServiceUnavailable, "Could not fetch " + sha + ": " + err.Error()},
			fmt.Sprintf("could not fetch %s: %v", sha, err)
	}
	if current != "" {
		status, err := s.docsCompare(ctx, current, sha)
		if err != nil {
			return docsOutcome{http.StatusServiceUnavailable, "GitHub did not compare it with " + current + ": " + err.Error()},
				fmt.Sprintf("GitHub did not compare %s with %s: %v", sha, current, err)
		}
		if status != "ahead" {
			return docsOutcome{http.StatusConflict, sha + " is not ahead of the published " + current + " (" + status + "): nothing changed."},
				fmt.Sprintf("dropped %s: it is not ahead of %s (%s)", sha, current, status)
		}
	}
	target := filepath.Join(dir, sha)
	if err = os.RemoveAll(target); err == nil {
		err = os.Rename(set, target)
	}
	now := time.Now()
	if err == nil {
		err = os.Chtimes(target, now, now)
	}
	if err == nil {
		err = swapCurrent(dir, sha)
	}
	if err != nil {
		os.RemoveAll(target)
		return docsOutcome{http.StatusInternalServerError, "Could not publish " + sha + ": " + err.Error()},
			fmt.Sprintf("could not publish %s: %v", sha, err)
	}
	line := fmt.Sprintf("published %s, %d files, %d bytes", sha, files, size)
	if current != "" {
		line += ", after " + current
	}
	if err := pruneDocs(dir, sha); err != nil {
		line += fmt.Sprintf("; the older sets: %v", err)
	}
	return docsOutcome{http.StatusOK, "Published the docs pages of " + sha + "."}, line
}

// docsCurrent is the commit whose pages are published; "" for none. A
// current that is not a link to a set is an error: what is published is
// then unknown, and nothing is published over it.
func docsCurrent(dir string) (string, error) {
	link := filepath.Join(dir, "current")
	target, err := os.Readlink(link)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil
	case err != nil:
		return "", err
	case !reCommit.MatchString(target):
		return "", fmt.Errorf("%s leads to %q, which is no commit's set", link, target)
	}
	return target, nil
}

// macOS applies labd's umask to the link itself and checks that the web
// can read it. Leave the set it points to alone.
func docsLinkMode(link string) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	return unix.Fchmodat(unix.AT_FDCWD, link, 0o750, unix.AT_SYMLINK_NOFOLLOW)
}

// swapCurrent points current at the set sha, in one rename.
func swapCurrent(dir, sha string) error {
	link := filepath.Join(dir, ".current-"+randHex(8))
	if err := os.Symlink(sha, link); err != nil {
		return err
	}
	if err := docsLinkMode(link); err != nil {
		os.Remove(link)
		return err
	}
	if err := os.Rename(link, filepath.Join(dir, "current")); err != nil {
		os.Remove(link)
		return err
	}
	return nil
}

// removeLeftovers removes what a fetch stopped halfway left in dir.
func removeLeftovers(dir string) {
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".incoming-") || strings.HasPrefix(e.Name(), ".current-") {
			os.RemoveAll(filepath.Join(dir, e.Name()))
		}
	}
}

// pruneDocs keeps the docsKept sets published last, current among them.
func pruneDocs(dir, current string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	type set struct {
		name string
		at   time.Time
	}
	var sets []set
	for _, e := range entries {
		if !reCommit.MatchString(e.Name()) || e.Name() == current {
			continue
		}
		if info, err := os.Lstat(filepath.Join(dir, e.Name())); err == nil {
			sets = append(sets, set{e.Name(), info.ModTime()})
		}
	}
	slices.SortFunc(sets, func(a, b set) int { return b.at.Compare(a.at) })
	var errs []error
	for i, st := range sets {
		if i >= docsKept-1 {
			errs = append(errs, os.RemoveAll(filepath.Join(dir, st.name)))
		}
	}
	return errors.Join(errs...)
}

// docsHTTP fetches from GitHub, following a redirect only to GitHub's own
// codeload or to the API's own host (a stand-in's).
func (s *Server) docsHTTP() *http.Client {
	api, _ := url.Parse(s.cfg.Docs.API)
	return &http.Client{Timeout: 3 * time.Minute, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		switch {
		case len(via) > 3:
			return errors.New("too many redirects")
		case r.URL.Scheme == "https" && r.URL.Host == "codeload.github.com":
		case api != nil && r.URL.Scheme == api.Scheme && r.URL.Host == api.Host:
		default:
			return fmt.Errorf("a redirect to %s, which is not GitHub's", r.URL.Host)
		}
		return nil
	}}
}

// docsGet asks GitHub's API for path.
func (s *Server) docsGet(ctx context.Context, path string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", s.cfg.Docs.API+"/repos/"+docsRepository+"/"+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("User-Agent", "omarchy-mac-lab-labd")
	res, err := s.docsHTTP().Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		res.Body.Close()
		return nil, githubStatus(res.StatusCode)
	}
	return res, nil
}

// docsMain is the commit main is at.
func (s *Server) docsMain(ctx context.Context) (string, error) {
	res, err := s.docsGet(ctx, "commits/main")
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	var c struct {
		SHA string `json:"sha"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&c) != nil || !reCommit.MatchString(c.SHA) {
		return "", errors.New("its answer named no commit")
	}
	return c.SHA, nil
}

// docsCompare is GitHub's compare of head with base: ahead, behind,
// identical or diverged.
func (s *Server) docsCompare(ctx context.Context, base, head string) (string, error) {
	res, err := s.docsGet(ctx, "compare/"+base+"..."+head)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	var c struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(&c); err != nil || c.Status == "" {
		return "", errors.New("its answer said no status")
	}
	return c.Status, nil
}

// fetchDocs downloads the commit's tarball and unpacks its docs pages in a
// new folder of dir, which it returns, and which the caller removes unless
// it publishes it.
func (s *Server) fetchDocs(ctx context.Context, sha, dir string) (set string, files int, size int64, err error) {
	res, err := s.docsGet(ctx, "tarball/"+sha)
	if err != nil {
		return "", 0, 0, err
	}
	defer res.Body.Close()
	set, err = os.MkdirTemp(dir, ".incoming-")
	if err != nil {
		return "", 0, 0, err
	}
	files, size, err = unpackDocs(&bounded{r: res.Body, left: docsTarballMax, over: "the tarball is over 256 MB"}, set)
	return set, files, size, err
}

// bounded reads r, and fails once more than left bytes came.
type bounded struct {
	r    io.Reader
	left int64
	over string
}

func (b *bounded) Read(p []byte) (int, error) {
	if b.left < 0 {
		return 0, refusedf("%s", b.over)
	}
	if int64(len(p)) > b.left+1 {
		p = p[:b.left+1]
	}
	n, err := b.r.Read(p)
	if b.left -= int64(n); b.left < 0 {
		return n, refusedf("%s", b.over)
	}
	return n, err
}

// unpackDocs writes the docs pages of a gzipped tarball as GitHub serves a
// commit (one top folder, the repository in it) into set: the files under
// docs/site/, regular files and folders only. Any breach of a bound is a
// docsRefusal, and set is then to be thrown away whole.
func unpackDocs(r io.Reader, set string) (files int, size int64, err error) {
	zr, err := gzip.NewReader(r)
	if err != nil {
		return 0, 0, refusedf("it is not a gzipped tarball")
	}
	unpacked := &bounded{r: zr, left: docsUnpackedMax, over: "the tarball unpacks to over 1 GB"}
	tr := tar.NewReader(unpacked)
	top, entries, found := "", 0, false
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			if refused := (*docsRefusal)(nil); errors.As(err, &refused) {
				return 0, 0, err
			}
			if errors.Is(err, tar.ErrInsecurePath) && h != nil {
				return 0, 0, refusedf("%q has .. in it, or is no path in the repository", h.Name)
			}
			return 0, 0, refusedf("the tarball cannot be read: %v", err)
		}
		if entries++; entries > docsEntriesMax {
			return 0, 0, refusedf("it holds more than %d entries", docsEntriesMax)
		}
		if h.Typeflag == tar.TypeXGlobalHeader {
			continue
		}
		name := h.Name
		if name == "" || strings.HasPrefix(name, "/") || strings.ContainsAny(name, "\\\x00") {
			return 0, 0, refusedf("%q is no path in the repository", name)
		}
		if slices.Contains(strings.Split(name, "/"), "..") {
			return 0, 0, refusedf("%q has .. in it", name)
		}
		first, rest, _ := strings.Cut(name, "/")
		if top == "" {
			top = first
		} else if first != top {
			return 0, 0, refusedf("%q is outside the tarball's one folder", name)
		}
		if h.Typeflag == tar.TypeSymlink || h.Typeflag == tar.TypeLink {
			return 0, 0, refusedf("%s is a link", strings.TrimSuffix(rest, "/"))
		}
		rest = strings.TrimSuffix(rest, "/")
		rel, inSite := strings.CutPrefix(rest, docsFolder)
		if !inSite || (rel != "" && !strings.HasPrefix(rel, "/")) {
			continue
		}
		found = true
		rel = strings.TrimPrefix(rel, "/")
		shown := docsFolder + "/" + rel
		if rel != "" && slices.ContainsFunc(strings.Split(rel, "/"), func(part string) bool { return part == "" || part == "." }) {
			return 0, 0, refusedf("%q is not a plain path", shown)
		}
		to := filepath.Join(set, filepath.FromSlash(rel))
		switch h.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(to, 0o750); err != nil {
				return 0, 0, refusedf("%s cannot be made: %v", shown, err)
			}
		case tar.TypeReg:
			if rel == "" {
				return 0, 0, refusedf("%s is a file", docsFolder)
			}
			if files++; files > docsMaxFiles {
				return 0, 0, refusedf("its docs pages are more than %d files", docsMaxFiles)
			}
			if h.Size < 0 || h.Size > docsMaxBytes-size {
				return 0, 0, refusedf("its docs pages are more than 20 MB")
			}
			n, err := writeDocsFile(to, tr)
			if errors.Is(err, fs.ErrExist) {
				return 0, 0, refusedf("%s is in the tarball twice", shown)
			}
			if err != nil {
				return 0, 0, refusedf("%s cannot be written: %v", shown, err)
			}
			// The web shows a page's file time as the day it last changed:
			// GitHub's tarball gives each file the time of its commit.
			if !h.ModTime.IsZero() {
				if err := os.Chtimes(to, h.ModTime, h.ModTime); err != nil {
					return 0, 0, err
				}
			}
			size += n
		default:
			return 0, 0, refusedf("%s is not a regular file or a folder", shown)
		}
	}
	if !found {
		return 0, 0, refusedf("the commit has no %s/", docsFolder)
	}
	// The rest of the gzip stream, to its checksum.
	if _, err := io.Copy(io.Discard, unpacked); err != nil {
		if refused := (*docsRefusal)(nil); errors.As(err, &refused) {
			return 0, 0, err
		}
		return 0, 0, refusedf("the tarball's gzip stream is damaged: %v", err)
	}
	// Modes as the web's group reads them, whatever labd's umask.
	err = filepath.WalkDir(set, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		mode := os.FileMode(0o640)
		if d.IsDir() {
			mode = 0o750
		}
		return os.Chmod(path, mode)
	})
	return files, size, err
}

// writeDocsFile writes a new file at to, never one that is there.
func writeDocsFile(to string, from io.Reader) (int64, error) {
	if err := os.MkdirAll(filepath.Dir(to), 0o750); err != nil {
		return 0, err
	}
	f, err := os.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o640)
	if err != nil {
		return 0, err
	}
	n, err := io.Copy(f, from)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return n, err
}

// docsDelivery records a delivery's id and the commit it names: false when
// the id was recorded before. Ids older than docsDeliveriesKept are let go.
func (st *store) docsDelivery(id, sha string, now time.Time) (bool, error) {
	if _, err := st.db.Exec(`DELETE FROM docs_deliveries WHERE at < ?`, now.Add(-docsDeliveriesKept).UnixMicro()); err != nil {
		return false, err
	}
	res, err := st.db.Exec(`INSERT INTO docs_deliveries (id, at, commit_sha) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING`, id, now.UnixMicro(), sha)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// forgetDocsDelivery lets a delivery that was not taken be delivered again.
func (st *store) forgetDocsDelivery(id string) {
	st.db.Exec(`DELETE FROM docs_deliveries WHERE id = ?`, id)
}

// docsDeliveryEnded marks a delivery's fetch ended, however it ended.
func (st *store) docsDeliveryEnded(id string) error {
	_, err := st.db.Exec(`UPDATE docs_deliveries SET done = 1 WHERE id = ?`, id)
	return err
}

// unfinishedDocsDeliveries are the deliveries whose fetch has not ended,
// oldest first, with the commit each names.
func (st *store) unfinishedDocsDeliveries() (ids, shas []string, err error) {
	rows, err := st.db.Query(`SELECT id, commit_sha FROM docs_deliveries WHERE done = 0 AND commit_sha != '' ORDER BY at, rowid`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, sha string
		if err := rows.Scan(&id, &sha); err != nil {
			return nil, nil, err
		}
		ids, shas = append(ids, id), append(shas, sha)
	}
	return ids, shas, rows.Err()
}
