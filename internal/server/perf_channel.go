package server

// Channel snapshots (spec section 22, "Performance run"): `lab perf run
// <mac> --channel edge` has the lab measure what a channel of Omarchy's
// package repository ships now, with no Release frozen first. labd reads the
// channel's package database and keeps what it says of the stack's packages,
// each by its sha256 and signature: the snapshot, edge-<kernel package
// version>-<8 hex digits>, the same one for the same contents. The scheduler
// then measures it on that Mac as it does a Release, as Candidate boots that
// leave the Mac's own system as it is, with the Full list and the packages
// the lab adds. A Mac boots the snapshot's version of each package of the
// stack it has installed, so that its own system tells which it can take.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/detect"
	"github.com/omacom/omarchy-maclab/internal/modelkernel"
)

const snapshotKernel = "linux-aurora"

// snapshotHolds is whether a channel's snapshot holds the package: what a
// Mac reports of what it has installed, and what every Mac boots.
// Aura replaces m1n1-aurora, and pacman installs no set that has both.
func snapshotHolds(name string) bool {
	return name != "m1n1-aurora" && (api.BootedPackage(name) || slices.Contains(snapshotAlways, name))
}

// snapshotAlways are those every Mac boots: a Mac does not report whether
// it has aurora-userpages, which is the kernel's own.
var snapshotAlways = []string{snapshotKernel, "aurora-userpages", "aura"}

// snapshotAskedFor is how long an ask stands: after it the lab stops trying
// what the Mac could not measure.
const snapshotAskedFor = 7 * 24 * time.Hour

// snapshotFetchFor is how long a run's packages may take to download: the
// Mac is the job's all the while.
const snapshotFetchFor = 15 * time.Minute

// snapshotNameOf keeps out of a snapshot's name what its values' target and
// its Package sets' names give another meaning: "+" comes before the
// packages the lab adds.
var snapshotNameOf = strings.NewReplacer("+", "_", ":", "_")

type channelSnapshot struct {
	Name     string
	Channel  string
	SHA256   string
	Packages []modelkernel.Package
	Taken    time.Time
}

// takeSnapshot is the channel as it is now.
func (s *Server) takeSnapshot(ctx context.Context, channel string) (*channelSnapshot, error) {
	pkgs, err := s.cfg.packages.Packages(ctx, channel, snapshotHolds)
	if err != nil {
		return nil, refuse(http.StatusServiceUnavailable, "reading Omarchy's %s channel: %v", channel, err)
	}
	for _, name := range snapshotAlways {
		if !slices.ContainsFunc(pkgs, func(p modelkernel.Package) bool { return p.Name == name }) {
			return nil, refuse(http.StatusServiceUnavailable, "Omarchy's %s channel carries no %s", channel, name)
		}
	}
	// A signature read now lasts as long as the snapshot; one that cannot be
	// is looked for again when a Mac needs the package, and refused there.
	for i, p := range pkgs {
		if p.Signature == "" {
			if p, err := s.cfg.packages.Signed(ctx, channel, p); err == nil {
				pkgs[i] = p
			}
		}
	}
	// The kernel first: the snapshot is named by it.
	at := slices.IndexFunc(pkgs, func(p modelkernel.Package) bool { return p.Name == snapshotKernel })
	kernel := pkgs[at]
	pkgs = slices.Insert(slices.Delete(pkgs, at, at+1), 0, kernel)
	h := sha256.New()
	fmt.Fprintln(h, channel)
	for _, p := range pkgs {
		fmt.Fprintln(h, p.Name, p.Version, p.SHA256)
	}
	sum := hex.EncodeToString(h.Sum(nil))
	sn := &channelSnapshot{Name: channel + "-" + snapshotNameOf.Replace(pkgs[0].Version) + "-" + sum[:8], Channel: channel, SHA256: sum, Packages: pkgs, Taken: s.now()}
	return sn, s.store.addSnapshot(sn)
}

// addSnapshot keeps the snapshot. One of the same contents keeps its time and
// takes the packages' signatures as the channel has them now, but for one
// that could not be read now and was before.
func (st *store) addSnapshot(sn *channelSnapshot) error {
	st.snapshotMu.Lock()
	defer st.snapshotMu.Unlock()
	kept, err := st.snapshots(`WHERE s.sha256 = ?`, sn.SHA256)
	if err != nil {
		return err
	}
	for i, p := range sn.Packages {
		if p.Signature == "" && len(kept) > 0 {
			if was := kept[0].snapshot.of(p.Name); was != nil {
				sn.Packages[i].Signature = was.Signature
			}
		}
	}
	pkgs, err := json.Marshal(sn.Packages)
	if err != nil {
		return err
	}
	_, err = st.db.Exec(`INSERT INTO perf_snapshots (name, channel, sha256, packages, taken_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (sha256) DO UPDATE SET packages = excluded.packages`,
		sn.Name, sn.Channel, sn.SHA256, string(pkgs), sn.Taken.UnixMicro())
	return err
}

// snapshots are the snapshots the query's rest picks.
func (st *store) snapshots(rest string, args ...any) ([]*perfRelease, error) {
	rows, err := st.db.Query(`SELECT s.name, s.channel, s.sha256, s.packages, s.taken_at FROM perf_snapshots s `+rest, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*perfRelease
	for rows.Next() {
		var sn channelSnapshot
		var pkgs string
		var taken int64
		if err := rows.Scan(&sn.Name, &sn.Channel, &sn.SHA256, &pkgs, &taken); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(pkgs), &sn.Packages); err != nil {
			return nil, fmt.Errorf("Channel snapshot %s: %w", sn.Name, err)
		}
		sn.Taken = time.UnixMicro(taken)
		out = append(out, sn.release())
	}
	return out, rows.Err()
}

// release is the snapshot as the scheduler weighs a Release: measured whole,
// since somebody asked for it and no verdict will come.
func (sn *channelSnapshot) release() *perfRelease {
	return &perfRelease{rel: api.Release{Name: sn.Name, FrozenBy: "lab", FrozenAt: sn.Taken, ManifestSHA256: sn.SHA256}, list: "full", snapshot: sn}
}

// snapshotsAsked are the snapshots the enrollment is asked to measure now,
// the last asked first.
func (s *Server) snapshotsAsked(enrollment string) ([]*perfRelease, error) {
	return s.store.snapshots(`JOIN perf_asks a ON a.snapshot = s.id WHERE a.enrollment = ? AND a.asked_at > ? ORDER BY a.asked_at DESC, s.name`,
		enrollment, s.now().Add(-snapshotAskedFor).UnixMicro())
}

// perfReleaseNamed is the frozen Release or the Channel snapshot of that
// name, with the list it is measured with, "" for a Release measured no more.
func (s *Server) perfReleaseNamed(name string) (*perfRelease, error) {
	rels, err := s.store.releases(name)
	if err != nil {
		return nil, err
	}
	if name != "" && len(rels) > 0 {
		state, err := s.releaseState(name)
		return &perfRelease{rel: rels[0], list: perfList(state)}, err
	}
	found, err := s.store.snapshots(`WHERE s.name = ?`, name)
	if err != nil {
		return nil, err
	}
	if len(found) == 0 {
		return nil, refuse(404, "no Release %q: a Release is listed once its manifest is frozen, and a Channel snapshot once lab perf run has taken it", name)
	}
	return found[0], nil
}

// supports is why the Mac cannot take it, or nil. Which boards a snapshot is
// for is in its kernel package, which fetchSnapshot reads.
func (pr *perfRelease) supports(d api.Device) error {
	if pr.snapshot != nil {
		return nil
	}
	return releaseSupports(pr.rel, d)
}

// carries is whether the packages the lab adds may come from it: a snapshot
// takes none its channel does not ship.
func (pr *perfRelease) carries(adds []string) bool {
	return pr.snapshot == nil || !slices.ContainsFunc(adds, func(name string) bool { return pr.snapshot.of(name) == nil })
}

// holds is whether the snapshot's set for the Mac has the packages already:
// the Mac has them installed, with all they need.
func (pr *perfRelease) holds(set *api.PackageSet, adds []string) bool {
	return pr.snapshot != nil && !slices.ContainsFunc(adds, func(name string) bool {
		return !slices.ContainsFunc(set.Items, func(it api.SetItem) bool { return it.Package == name })
	})
}

// addsOfChannel is why what a Mac resolved for the packages the lab adds is
// not the snapshot's: the Mac's repositories are its own channel's, as they
// are now.
func (pr *perfRelease) addsOfChannel(files []api.AddsFile) error {
	if pr.snapshot == nil {
		return nil
	}
	for _, f := range files {
		if p := pr.snapshot.of(f.Name); p != nil && p.SHA256 != f.SHA256 {
			return fmt.Errorf("the Mac's repositories have %s %s, and %s holds %s", f.Name, f.Version, pr.rel.Name, p.Version)
		}
	}
	return nil
}

// waitKey is what addsWait keeps the last failure under: a Release's for
// every Mac, and a snapshot's for that Mac alone, as its board, its packages
// and its own channel decide it.
func (pr *perfRelease) waitKey(d api.Device, adds []string) string {
	if pr.snapshot == nil {
		return addsWaitKey(pr.rel.Name, adds)
	}
	return addsWaitKey(pr.rel.Name+"@"+d.ID, adds)
}

// perfWaiting is whether the Mac waits before it tries the Release, or the
// packages the lab adds to it, again.
func (s *Server) perfWaiting(pr *perfRelease, d api.Device, adds []string) bool {
	at, ok := s.addsWait.Load(pr.waitKey(d, adds))
	return ok && s.now().Sub(at.(time.Time)) < addsRetry
}

func (sn *channelSnapshot) of(name string) *modelkernel.Package {
	for i := range sn.Packages {
		if sn.Packages[i].Name == name {
			return &sn.Packages[i]
		}
	}
	return nil
}

// snapshotSet is the Package set the Mac boots of the snapshot: its version
// of every package the Mac has installed. Macs with the same ones boot the
// same set, release-<snapshot>-<8 hex digits of their names>. Its files come
// as the job starts.
func (s *Server) snapshotSet(sn *channelSnapshot, d api.Device) (*api.PackageSet, error) {
	set := &api.PackageSet{CreatedBy: "lab", Created: s.now().UTC(), Release: sn.Name, ManifestSHA256: sn.SHA256}
	h := sha256.New()
	for _, p := range sn.Packages {
		if d.Facts.Stack[p.Name] == "" && !slices.Contains(snapshotAlways, p.Name) {
			continue
		}
		fmt.Fprintln(h, p.Name)
		set.Items = append(set.Items, api.SetItem{Package: p.Name, Source: api.SetFile, Ref: p.SHA256, Version: p.Version, SHA256: p.SHA256, File: p.File})
	}
	set.Name = api.PerfPackageSet(sn.Name) + "-" + hex.EncodeToString(h.Sum(nil))[:8]
	if _, err := s.store.addSet(set); err != nil {
		return nil, err
	}
	return s.packageSet(set.Name)
}

// fetchSnapshot puts the run's files of the snapshot in the artifact store,
// each checked against its sha256 and its signature by Omarchy's package
// key, which the snapshot then keeps, and reads from the kernel package the
// kernel the run must boot and whether it is for the Mac's board.
func (r *jobRun) fetchSnapshot(ctx context.Context, sn *channelSnapshot, ps *api.PerformanceSpec) error {
	r.state(api.JobStaging)
	fetch, cancel := context.WithTimeout(ctx, snapshotFetchFor)
	defer cancel()
	for _, it := range ps.Packages.Items {
		if p := sn.of(it.Package); p != nil && p.SHA256 == it.SHA256 {
			unsigned := p.Signature == ""
			if err := r.fetchPackage(fetch, sn.Channel, p); err != nil {
				return err
			}
			if unsigned {
				if err := r.s.store.addSnapshot(sn); err != nil {
					return err
				}
			}
		}
	}
	kernel, boards, err := modelkernel.KernelOf(r.s.artifactPath(sn.of(snapshotKernel).SHA256))
	if err != nil {
		return fmt.Errorf("%s's %s: %w", sn.Name, snapshotKernel, err)
	}
	d := r.v.snapshot()
	if board := detect.Board(d.Facts.Compatible); !slices.Contains(boards, board) {
		return fmt.Errorf("%s's kernel %s has no device tree for %s's board (%s)", sn.Name, kernel, d.Name, cmpOr(board, "not reported"))
	}
	ps.Kernel = kernel
	r.s.updateJob(r.j, func(j *api.Job) { j.Spec.Performance.Kernel = kernel })
	return nil
}

// fetchPackage puts the package in the artifact store once it is known to be
// the channel's: everyone who may use the store trusts what is in it.
func (r *jobRun) fetchPackage(ctx context.Context, channel string, p *modelkernel.Package) error {
	repo, dst := r.s.cfg.packages, r.s.artifactPath(p.SHA256)
	signed, err := repo.Signed(ctx, channel, *p)
	if err != nil {
		return err
	}
	if sum, err := fileSHA(dst); err == nil && sum == p.SHA256 {
		f, err := os.Open(dst)
		if err != nil {
			return err
		}
		defer f.Close()
		if err := repo.Verify(ctx, channel, signed, f); err != nil {
			return err
		}
		*p = signed
		return nil
	}
	r.ev("fetching %s from Omarchy's %s channel", p.File, channel)
	body, err := repo.Open(ctx, channel, *p)
	if err != nil {
		return fmt.Errorf("fetching %s: %w", p.File, err)
	}
	defer body.Close()
	// Named as an unfinished upload is, for the collector to take one that a
	// stop of labd leaves behind.
	f, err := os.CreateTemp(filepath.Dir(dst), ".upload-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	n, err := io.Copy(f, io.LimitReader(body, addsMaxFile+1))
	if err == nil && n > addsMaxFile {
		err = fmt.Errorf("larger than %d bytes", int64(addsMaxFile))
	}
	if err == nil {
		_, err = f.Seek(0, io.SeekStart)
	}
	if err == nil {
		err = repo.Verify(ctx, channel, signed, f)
	}
	if err == nil {
		_, err = f.Seek(0, io.SeekStart)
	}
	if err == nil {
		_, _, err = storeArtifactAs(filepath.Dir(dst), f, artifactDiskOps(), p.SHA256)
	}
	if err != nil {
		return fmt.Errorf("fetching %s: %w", p.File, err)
	}
	*p = signed
	return nil
}

// ---- lab perf run ----

// askSnapshot has the lab measure what the channel ships now on the Mac.
// Who may ask is who may have a Performance run run again; the runs are the
// lab's own scheduled work, so they wait for every Lease, the asker's too.
func (s *Server) askSnapshot(ctx context.Context, p actor, req api.PerfChannelRequest) (*api.PerfChannelRun, error) {
	v := s.dev(req.Mac)
	if v == nil {
		return nil, refuse(404, "no Mac %q", req.Mac)
	}
	if err := s.may(p, v, toRerunPerf); err != nil {
		return nil, err
	}
	if !slices.Contains(modelkernel.Channels, req.Channel) {
		return nil, refuse(400, "no channel %q: %s", req.Channel, strings.Join(modelkernel.Channels, ", "))
	}
	d := v.snapshot()
	switch {
	case !perfMacWanted(d):
		return nil, refuse(409, "%s takes no Performance runs: a Mac does once its first baseline has passed, and a Volunteer's once its Volunteer turned them on (sudo lab-agent performance on)", d.Name)
	case !versionAtLeast(d.Facts.AgentVersion, perfOfflineAgent):
		return nil, refuse(409, "%s runs lab-agent %s: a Performance run needs %s", d.Name, orStr(d.Facts.AgentVersion, "(unknown)"), perfOfflineAgent)
	}
	bench, err := s.currentBenchSet()
	if err != nil {
		return nil, refuse(409, "no Benchmark set to measure with: %v", err)
	}
	sn, err := s.takeSnapshot(ctx, req.Channel)
	if err != nil {
		return nil, err
	}
	pr := sn.release()
	set, err := pr.packages(s, d)
	if err != nil {
		return nil, err
	}
	if err := s.perfBootLoader(set, d); err != nil {
		return nil, err
	}
	run := &api.PerfChannelRun{Mac: d.Name, Channel: sn.Channel, Release: sn.Name, Bench: bench.Name, Packages: []api.ReleasePackage{}}
	for _, it := range set.Items {
		run.Packages = append(run.Packages, api.ReleasePackage{Name: it.Package, Version: it.Version})
	}
	// A Volunteer's Mac never resolves the packages the lab adds: what needs
	// them waits for a Lab-owned Mac, and the ask with it.
	var unresolved []string
	ready := false
	keys, groups := perfGroups(bench.List(pr.list))
	for _, key := range keys {
		adds := addsOf(key)
		fresh, again, err := s.perfLeft(d, bench, api.PerfTarget(sn.Name, adds), groups[key])
		if err != nil {
			return nil, err
		}
		missing := append(fresh, again...)
		if len(missing) == 0 || !pr.carries(adds) {
			continue
		}
		run.Missing += len(missing)
		if len(adds) > 0 && d.IsVolunteer() && !pr.holds(set, adds) && s.keptAddsSet(pr, set.Name, adds) == nil {
			unresolved = append(unresolved, adds...)
			continue
		}
		if err := s.benchFilesStored(bench, missing); err != nil {
			return nil, refuse(409, "%v", err)
		}
		ready = true
		// Asked again, it is tried again now.
		s.addsWait.Delete(pr.waitKey(d, adds))
	}
	s.addsWait.Delete(pr.waitKey(d, nil))
	if run.Missing == 0 {
		return run, nil
	}
	if _, err := s.store.db.Exec(`INSERT INTO perf_asks (snapshot, enrollment, account_id, asked_at) SELECT id, ?, ?, ? FROM perf_snapshots WHERE name = ?
ON CONFLICT (snapshot, enrollment) DO UPDATE SET account_id = excluded.account_id, asked_at = excluded.asked_at`,
		d.ID, p.Person.AccountID, s.now().UnixMicro(), sn.Name); err != nil {
		return nil, err
	}
	spec := api.JobSpec{Device: d.Name, Performance: perfSpec(pr.rel, set, bench, pr.list, nil)}
	length := (&jobRun{s: s, v: v, j: &api.Job{Spec: spec}, boot: s.cfg.BootTimeout}).expectedLength()
	v.mu.Lock()
	run.Waiting = v.perfIdleLocked(theLab(labPerfRun), length)
	v.mu.Unlock()
	if !ready {
		run.Waiting = "no Lab-owned Mac has resolved " + strings.Join(unresolved, ", ") + " for it yet"
	}
	if run.Waiting == "" && s.drained() {
		run.Waiting = jobsDrained
	}
	s.log.Printf("%s: @%s asked for %s, %d %s to measure", d.Name, p.Person.Handle, sn.Name, run.Missing, plural(run.Missing, "benchmark", "benchmarks"))
	s.perfKick()
	return run, nil
}

func (s *Server) hPerfChannel(w http.ResponseWriter, r *http.Request) {
	var req api.PerfChannelRequest
	if !decodeBody(w, r, 1<<12, &req) {
		return
	}
	run, err := s.askSnapshot(r.Context(), actorOf(r), req)
	if err != nil {
		httpErr(w, statusOf(err), "%v", err)
		return
	}
	writeJSON(w, run)
}
