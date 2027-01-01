package server

import (
	"archive/tar"
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ProtonMail/go-crypto/openpgp"
	"github.com/ProtonMail/go-crypto/openpgp/armor"
	"github.com/klauspost/compress/zstd"

	"github.com/omacom/omarchy-maclab/internal/agent/tests/bench/sets"
	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/modelkernel"
	"github.com/omacom/omarchy-maclab/internal/perf"
)

// packageRepo is Omarchy's package repository as a test has it: each channel's
// packages, signed by a key of the test's own.
type packageRepo struct {
	t    *testing.T
	key  *openpgp.Entity
	keys []byte
	mu   sync.Mutex
	db   map[string]map[string]string // channel, package, desc
	file map[string][]byte            // channel/aarch64/file
}

func newPackageRepo(t *testing.T) (*packageRepo, modelkernel.Repository) {
	t.Helper()
	key, err := openpgp.NewEntity("test", "", "test@example.org", nil)
	if err != nil {
		t.Fatal(err)
	}
	var pub bytes.Buffer
	w, err := armor.Encode(&pub, openpgp.PublicKeyType, nil)
	if err == nil {
		err = key.Serialize(w)
	}
	if err == nil {
		err = w.Close()
	}
	if err != nil {
		t.Fatal(err)
	}
	r := &packageRepo{t: t, key: key, db: map[string]map[string]string{}, file: map[string][]byte{}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		r.mu.Lock()
		defer r.mu.Unlock()
		channel, file, _ := strings.Cut(strings.TrimPrefix(q.URL.Path, "/"), "/aarch64/")
		if file == "omarchy.db" && r.db[channel] != nil {
			files := map[string]string{}
			for name, desc := range r.db[channel] {
				files[name+"-1/desc"] = desc
			}
			w.Write(tarZst(t, files))
			return
		}
		b, ok := r.file[channel+"/"+file]
		if !ok {
			http.NotFound(w, q)
			return
		}
		w.Write(b)
	}))
	t.Cleanup(srv.Close)
	return r, modelkernel.Repository{Base: srv.URL + "/", Keys: pub.Bytes()}
}

func tarZst(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var b bytes.Buffer
	z, err := zstd.NewWriter(&b)
	if err != nil {
		t.Fatal(err)
	}
	w := tar.NewWriter(z)
	for _, name := range slices.Sorted(maps.Keys(files)) {
		body := files[name]
		if err := w.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(body))}); err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(body))
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// packed is a package file that holds the files.
func packed(t *testing.T, name, version string, files map[string]string) []byte {
	files = maps.Clone(files)
	files[".PKGINFO"] = "pkgname = " + name + "\npkgver = " + version + "\narch = aarch64\n"
	return tarZst(t, files)
}

// ship puts a package of that content in the channel, signed by the
// repository's key: what the channel serves of it is that package unless the
// content of another is given.
func (r *packageRepo) ship(channel, name, version, content string, served ...string) {
	r.t.Helper()
	pack := func(content string) []byte {
		return packed(r.t, name, version, map[string]string{"usr/share/it": content})
	}
	if len(served) > 0 {
		r.shipFile(channel, name, version, pack(content), pack(served[0]))
		return
	}
	r.shipFile(channel, name, version, pack(content))
}

// shipFile is ship for a package's whole file.
func (r *packageRepo) shipFile(channel, name, version string, body []byte, served ...[]byte) {
	r.t.Helper()
	var sig bytes.Buffer
	signed := body
	if len(served) > 0 {
		body = served[0]
	}
	if err := openpgp.DetachSign(&sig, r.key, bytes.NewReader(signed), nil); err != nil {
		r.t.Fatal(err)
	}
	sum := sha256.Sum256(body)
	file := name + "-" + version + "-aarch64.pkg.tar.zst"
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.db[channel] == nil {
		r.db[channel] = map[string]string{}
	}
	r.db[channel][name] = fmt.Sprintf("%%FILENAME%%\n%s\n\n%%NAME%%\n%s\n\n%%VERSION%%\n%s\n\n%%SHA256SUM%%\n%s\n\n%%PGPSIG%%\n%s\n\n",
		file, name, version, hex.EncodeToString(sum[:]), base64.StdEncoding.EncodeToString(sig.Bytes()))
	r.file[channel+"/"+file] = body
}

// apart moves the package's signature out of the channel's database into the
// file beside the package's, as most of Omarchy's packages have it; keep is
// whether that file is served.
func (r *packageRepo) apart(channel, name string, keep bool) {
	r.t.Helper()
	r.mu.Lock()
	defer r.mu.Unlock()
	desc, sig, ok := strings.Cut(r.db[channel][name], "%PGPSIG%\n")
	if !ok {
		r.t.Fatalf("%s's %s has no signature", channel, name)
	}
	r.db[channel][name] = desc
	b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(sig))
	if err != nil {
		r.t.Fatal(err)
	}
	file := strings.SplitN(desc, "\n", 3)[1]
	if keep {
		r.file[channel+"/"+file+".sig"] = b
	}
}

// unship takes away the channel's files of that suffix.
func (r *packageRepo) unship(channel, suffix string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	maps.DeleteFunc(r.file, func(name string, _ []byte) bool {
		return strings.HasPrefix(name, channel+"/") && strings.HasSuffix(name, suffix)
	})
}

func (r *packageRepo) kernel(channel, board string) {
	r.shipFile(channel, "linux-aurora", candidateKernel, packed(r.t, "linux-aurora", candidateKernel, map[string]string{"usr/lib/modules/" + candidateKernel + "/dtbs/t8103-" + board + ".dtb": "tree"}))
	r.ship(channel, "aurora-userpages", candidateKernel, "user pages")
	r.ship(channel, "aura", "1.0-1", "aura")
}

// channelLab is perfLab with the repository's edge channel: a kernel for the
// simulated Mac's board, its user pages, a Mesa newer than the Mac's and a
// package the Mac has not installed. The Mac is a Volunteer's when asked.
func channelLab(t *testing.T, set *sets.Set, volunteer ...bool) (*lab, *packageRepo) {
	t.Helper()
	repo, from := newPackageRepo(t)
	repo.kernel("edge", "j504")
	repo.ship("edge", "mesa-aurora", "1:27.0-3", "mesa")
	repo.ship("edge", "omarchy-mlx", "0.7-1", "mlx")
	repo.ship("edge", "hyprland", "1-1", "no package of the stack")
	l, _ := perfLab(t, labConfig{volunteer: len(volunteer) > 0, config: func(c *Config) {
		c.packages = from
		if set != nil {
			c.benchSet = func() (*sets.Set, error) { return set, nil }
		}
	}}, func(l *lab) {
		l.sim.SetStack(map[string]string{"linux-aurora": "7.2-1", "aura": "1.0-1", "mesa-aurora": "1:26.3-1"})
		l.sim.SetCompatible("apple,j504")
		if len(volunteer) > 0 {
			l.mustVolunteer("window", "add", "always")
		}
	})
	l.waitDevice(func(d api.Device) bool { return len(d.Facts.Compatible) > 0 && d.Facts.Stack["mesa-aurora"] != "" })
	v := l.s.dev(l.name)
	v.mu.Lock()
	v.d.Configuration = &api.Configuration{CPU: 8, GPU: 10}
	v.mu.Unlock()
	return l, repo
}

func (s *Server) snapshotNow(t *testing.T, channel string) *channelSnapshot {
	t.Helper()
	sn, err := s.takeSnapshot(t.Context(), channel)
	if err != nil {
		t.Fatal(err)
	}
	return sn
}

func (l *lab) askChannel(channel string, code int) (api.PerfChannelRun, string) {
	l.t.Helper()
	r, body := l.as(harnessToken, "POST", "/api/perf/channel", api.PerfChannelRequest{Mac: l.name, Channel: channel})
	if r.StatusCode != code {
		l.t.Fatalf("asking for %s: %s %s, want %d", channel, r.Status, body, code)
	}
	var run api.PerfChannelRun
	json.Unmarshal([]byte(body), &run)
	return run, body
}

// plainSet is the test set without the metrics that add packages.
func plainSet(t *testing.T) *sets.Set {
	t.Helper()
	s := *unmirroredSet(t)
	s.Metrics = slices.DeleteFunc(slices.Clone(s.Metrics), func(m sets.Metric) bool { return m.AddsKey() != "" })
	return &s
}

// What a channel ships is measured with no Release frozen: the Mac boots the
// channel's version of each package it has, measures the Full list on that
// kernel, and its values are published under the snapshot's name. The same
// contents asked for again are not measured again.
func TestAChannelIsMeasuredOnAMacAsItShipsNow(t *testing.T) {
	set := plainSet(t)
	l, repo := channelLab(t, set)
	repo.apart("edge", "mesa-aurora", true)
	all := omarchyMetrics(set.List(sets.Full))
	run, _ := l.askChannel("edge", 200)
	if !strings.HasPrefix(run.Release, "edge-"+candidateKernel+"-") || run.Missing != len(all) || run.Waiting != "" {
		t.Errorf("the answer: %+v, want %d missing", run, len(all))
	}
	want := []api.ReleasePackage{{Name: "linux-aurora", Version: candidateKernel}, {Name: "aura", Version: "1.0-1"}, {Name: "aurora-userpages", Version: candidateKernel}, {Name: "mesa-aurora", Version: "1:27.0-3"}}
	if !slices.Equal(run.Packages, want) {
		t.Errorf("the Mac boots %v, want %v", run.Packages, want)
	}
	j := l.nthPerfJob(1)
	l.expect(j, api.OutcomePass)
	ps, res := j.Spec.Performance, j.Result.Performance
	if ps.Release != run.Release || ps.List != sets.Full || !slices.Equal(ps.Metrics, all) || ps.Kernel != candidateKernel || j.UnderLease || j.Spec.Holder != perfScheduled {
		t.Errorf("spec %+v, holder %q, under a Lease %v", ps, j.Spec.Holder, j.UnderLease)
	}
	if res.Kernel != candidateKernel || res.Booted["mesa-aurora"] != "1:27.0-3" || res.State != perf.Succeeded {
		t.Errorf("result %+v", res)
	}
	l.noMorePerf(1)
	p, err := l.s.publishedPerf()
	if err != nil || len(p.Releases) != 1 || p.Releases[0].Kernel != run.Release || len(p.Values) != len(all) {
		t.Errorf("published %+v, %d values (%v)", p.Releases, len(p.Values), err)
	}
	if _, left := p.Pruned(); len(left) > 0 {
		t.Errorf("left out of reports.db: %v", left)
	}
	if again, _ := l.askChannel("edge", 200); again.Missing != 0 || again.Release != run.Release {
		t.Errorf("asked again: %+v", again)
	}
	l.noMorePerf(1)

	// The channel moves on, and takes the old file's signature with it.
	repo.unship("edge", ".sig")
	// Another Mesa is another snapshot, even on the same kernel.
	repo.ship("edge", "mesa-aurora", "1:27.0-4", "newer mesa")
	if next, _ := l.askChannel("edge", 200); next.Release == run.Release || next.Missing != len(all) {
		t.Errorf("after a new Mesa: %+v", next)
	}
	l.expect(l.nthPerfJob(2), api.OutcomePass)

	r, body := l.as(harnessToken, "POST", "/api/perf/rerun", api.PerfRerunRequest{Mac: l.name, Release: run.Release})
	if r.StatusCode != 200 {
		t.Fatalf("a rerun of the snapshot: %s %s", r.Status, body)
	}
	l.expect(l.nthPerfJob(3), api.OutcomePass)
}

// A file Omarchy's key did not sign is never staged, and costs the metrics
// none of their attempts; asked again, the lab tries again.
func TestAChannelsFileThatIsNotSignedIsNeverStaged(t *testing.T) {
	l, repo := channelLab(t, plainSet(t))
	repo.ship("edge", "mesa-aurora", "1:27.0-3", "mesa", "not what was signed")
	run, _ := l.askChannel("edge", 200)
	j := l.nthPerfJob(1)
	if j.Outcome != api.OutcomeStageFailed || !strings.Contains(j.Summary, "not signed by Omarchy's package key") {
		t.Errorf("%s: %s", j.Outcome, j.Summary)
	}
	if ops := l.sim.CandidateOps(); slices.ContainsFunc(ops, func(op string) bool { return strings.HasPrefix(op, "stage") }) {
		t.Errorf("candidate ops: %v", ops)
	}
	if att, err := l.s.store.perfAttempts(l.name, testSet, perf.SideOmarchy, run.Release); err != nil || len(att) != 0 {
		t.Errorf("attempts %+v (%v)", att, err)
	}
	l.noMorePerf(1)
	l.askChannel("edge", 200)
	l.expect(l.nthPerfJob(2), api.OutcomeStageFailed)

	// Another Mac does not wait for this one's failure.
	pr, err := l.s.perfReleaseNamed(run.Release)
	if err != nil {
		t.Fatal(err)
	}
	d := l.s.dev(l.name).snapshot()
	if !l.s.perfWaiting(pr, d, nil) || l.s.perfWaiting(pr, api.Device{ID: "another"}, nil) {
		t.Error("a failed fetch holds back the Mac it failed on, and no other")
	}

	// The same file signed after all is the same snapshot, now measured.
	repo.ship("edge", "mesa-aurora", "1:27.0-3", "not what was signed")
	if signed, _ := l.askChannel("edge", 200); signed.Release != run.Release {
		t.Errorf("signed after all, it is %s, and was %s", signed.Release, run.Release)
	}
	l.expect(l.nthPerfJob(3), api.OutcomePass)

	// A signature read once is kept when a later ask cannot read it.
	repo.ship("edge", "mesa-aurora", "1:27.0-5", "newer mesa")
	repo.apart("edge", "mesa-aurora", true)
	sn, err := l.s.takeSnapshot(t.Context(), "edge")
	if err != nil {
		t.Fatal(err)
	}
	repo.unship("edge", ".sig")
	if sn, err = l.s.takeSnapshot(t.Context(), "edge"); err != nil || sn.of("mesa-aurora").Signature == "" {
		t.Errorf("the signature is lost: %v", err)
	}

	// Signed, but another version than the database says: pacman would
	// install what is inside.
	repo.shipFile("edge", "mesa-aurora", "1:27.0-6", packed(t, "mesa-aurora", "1:26.0-1", map[string]string{}))
	l.askChannel("edge", 200)
	if j := l.nthPerfJob(4); j.Outcome != api.OutcomeStageFailed || !strings.Contains(j.Summary, "the package inside is mesa-aurora-1:26.0-1-aarch64.pkg.tar.zst") {
		t.Errorf("%s: %s", j.Outcome, j.Summary)
	}
	if p := l.s.snapshotNow(t, "edge").of("mesa-aurora"); l.s.setFilesStored(&api.PackageSet{Items: []api.SetItem{{SHA256: p.SHA256}}}) == nil {
		t.Error("the artifact store holds a file labd refused")
	}

	// Signed nowhere, neither in the database nor beside the package.
	repo.ship("edge", "mesa-aurora", "1:27.0-4", "unsigned mesa")
	repo.apart("edge", "mesa-aurora", false)
	l.askChannel("edge", 200)
	if j := l.nthPerfJob(5); j.Outcome != api.OutcomeStageFailed || !strings.Contains(j.Summary, "its signature") {
		t.Errorf("%s: %s", j.Outcome, j.Summary)
	}
}

func TestAChannelThatTheMacCannotBootIsRefused(t *testing.T) {
	l, repo := channelLab(t, plainSet(t))
	if _, body := l.askChannel("nightly", 400); !strings.Contains(body, "stable, rc, edge") {
		t.Errorf("no such channel: %s", body)
	}
	l.askChannel("rc", 503) // nothing ships there
	repo.ship("rc", "linux-aurora", candidateKernel, "a kernel")
	if _, body := l.askChannel("rc", 503); !strings.Contains(body, "carries no aurora-userpages") {
		t.Errorf("a kernel without its user pages: %s", body)
	}

	// A kernel with no device tree for the board is found as the job starts.
	repo.kernel("edge", "j314s")
	l.askChannel("edge", 200)
	if j := l.nthPerfJob(1); j.Outcome != api.OutcomeStageFailed || !strings.Contains(j.Summary, "no device tree for") {
		t.Errorf("%s: %s", j.Outcome, j.Summary)
	}

	// Another boot loader on a Mac with no Sighting.
	repo.kernel("stable", "j504")
	repo.ship("stable", "aura", "1.1-1", "newer aura")
	l.sim.SetStack(map[string]string{"linux-aurora": "7.2-1", "m1n1-aurora": "1.6-1"})
	l.waitDevice(func(d api.Device) bool { return d.Facts.Stack["m1n1-aurora"] != "" })
	if _, body := l.askChannel("stable", 409); !strings.Contains(body, "no Sighting") {
		t.Errorf("another boot loader: %s", body)
	}
}

// The packages the lab adds are the channel's too: a metric whose package
// the channel does not ship is not measured of it, and one the Mac resolved
// at another version is refused.
func TestWhatTheLabAddsToAChannelIsTheChannels(t *testing.T) {
	set, added := addsSet(t, "omarchy-mlx")
	others := slices.DeleteFunc(slices.Clone(set.Metrics), func(m sets.Metric) bool { return m.AddsKey() != "" && m.ID != added })
	set.Metrics = others
	l, repo := channelLab(t, set)
	run, _ := l.askChannel("edge", 200)
	l.expect(l.nthPerfJob(1), api.OutcomePass)
	j := l.nthPerfJob(2)
	if j.Outcome != api.OutcomeStageFailed || !strings.Contains(j.Summary, "the Mac's repositories have omarchy-mlx") || !slices.Equal(j.Spec.Performance.Metrics, []string{added}) {
		t.Errorf("%s: %s", j.Outcome, j.Summary)
	}
	l.noMorePerf(2)

	// The Mac has the package: the snapshot's own is in the set it boots.
	l.sim.SetStack(map[string]string{"linux-aurora": "7.2-1", "aura": "1.0-1", "omarchy-mlx": "0.6-1"})
	l.waitDevice(func(d api.Device) bool { return d.Facts.Stack["omarchy-mlx"] != "" })
	if again, _ := l.askChannel("edge", 200); again.Release != run.Release || again.Missing != 1 {
		t.Errorf("asked again: %+v", again)
	}
	j = l.nthPerfJob(3)
	l.expect(j, api.OutcomePass)
	if cur, _ := l.s.store.perfCurrent(l.name, l.s.dev(l.name).snapshot().ID, set.Name, run.Release+"+omarchy-mlx"); len(cur) != 1 || cur[0].Metric != added {
		t.Errorf("values with the package: %+v", cur)
	}

	// A channel without it measures the rest.
	repo.kernel("stable", "j504")
	without, _ := l.askChannel("stable", 200)
	if want := len(omarchyMetrics(set.List(sets.Full))) - 1; without.Missing != want {
		t.Errorf("stable, which ships no omarchy-mlx: %+v, want %d missing", without, want)
	}
}

// A Volunteer's Mac never resolves what the lab adds: whoever asks is told
// what those benchmarks wait for, and the ask stands for them.
func TestAChannelOnAVolunteersMacWaitsForWhatTheLabAdds(t *testing.T) {
	set, added := addsSet(t, "omarchy-mlx")
	set.Metrics = slices.DeleteFunc(slices.Clone(set.Metrics), func(m sets.Metric) bool { return m.AddsKey() != "" && m.ID != added })
	l, _ := channelLab(t, set, true)
	l.mustVolunteer("performance", "on")
	l.mustVolunteer("access", "full")
	l.waitDevice(func(d api.Device) bool {
		return d.Performance && d.AccessLevel == api.AccessFull && d.State == api.StateReady
	})
	all := len(omarchyMetrics(set.List(sets.Full)))
	if run, _ := l.askChannel("edge", 200); run.Missing != all || run.Waiting != "" {
		t.Errorf("first asked: %+v, want %d missing", run, all)
	}
	l.expect(l.nthPerfJob(1), api.OutcomePass)
	l.noMorePerf(1)
	if _, err := l.s.store.db.Exec(`UPDATE perf_asks SET asked_at = 0`); err != nil {
		t.Fatal(err)
	}
	if run, _ := l.askChannel("edge", 200); run.Missing != 1 || run.Waiting != "no Lab-owned Mac has resolved omarchy-mlx for it yet" {
		t.Errorf("asked again: %+v", run)
	}
	if asked, err := l.s.snapshotsAsked(l.s.dev(l.name).snapshot().ID); err != nil || len(asked) != 1 {
		t.Errorf("the ask does not stand: %v (%v)", asked, err)
	}
	l.noMorePerf(1)
}

// The artifact store holds a snapshot's files while an ask for it stands.
func TestASnapshotsFilesStayWhileAnAskStands(t *testing.T) {
	l, _ := channelLab(t, plainSet(t))
	d := l.s.dev(l.name).snapshot()
	sn := l.s.snapshotNow(t, "edge")
	set, err := l.s.snapshotSet(sn, d)
	if err != nil {
		t.Fatal(err)
	}
	store := func() {
		t.Helper()
		for _, it := range set.Items {
			path := l.s.artifactPath(it.SHA256)
			if err := os.WriteFile(path, []byte("a file"), 0o644); err != nil {
				t.Fatal(err)
			}
			old := time.Now().Add(-48 * time.Hour)
			if err := os.Chtimes(path, old, old); err != nil {
				t.Fatal(err)
			}
		}
	}
	store()
	asked := func(at time.Time) {
		t.Helper()
		if _, err := l.s.store.db.Exec(`INSERT INTO perf_asks (snapshot, enrollment, account_id, asked_at) SELECT id, 'gone', 1, ? FROM perf_snapshots WHERE true
ON CONFLICT (snapshot, enrollment) DO UPDATE SET asked_at = excluded.asked_at`, at.UnixMicro()); err != nil {
			t.Fatal(err)
		}
	}
	asked(l.s.now())
	l.s.gcArtifacts()
	if err := l.s.setFilesStored(set); err != nil {
		t.Errorf("while an ask stands: %v", err)
	}
	asked(l.s.now().Add(-snapshotAskedFor - time.Hour))
	l.s.gcArtifacts()
	if l.s.setFilesStored(set) == nil {
		t.Error("the files stay after the last ask has ended")
	}

	// labd fetches the snapshot's own files again, and only a Mac can send
	// what it resolved beside them.
	lib := api.SetItem{Package: "a-lib", Source: api.SetFile, Ref: strings.Repeat("a", 64), Version: "1-1", SHA256: strings.Repeat("a", 64), File: "a-lib-1-1-aarch64.pkg.tar.zst"}
	adds := []string{"omarchy-mlx"}
	with := &api.PackageSet{Name: addsSetName(set.Name, adds), CreatedBy: "lab", Created: l.s.now(), Release: sn.Name, ManifestSHA256: sn.SHA256, Items: append(slices.Clone(set.Items), lib)}
	if _, err := l.s.store.addSet(with); err != nil {
		t.Fatal(err)
	}
	if l.s.keptAddsSet(sn.release(), set.Name, adds) != nil {
		t.Error("a set is kept without the file a Mac resolved")
	}
	if err := os.WriteFile(l.s.artifactPath(lib.SHA256), []byte("a file"), 0o644); err != nil {
		t.Fatal(err)
	}
	if l.s.keptAddsSet(sn.release(), set.Name, adds) == nil {
		t.Error("a set whose missing files are all the snapshot's is not kept")
	}
}
