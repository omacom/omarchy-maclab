package server

import (
	"cmp"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// Never cache fleet state, access decisions or a private job. The index
// publishes immutable slices, replacing the whole slice on every refresh.
type coverageCache struct {
	mu         sync.Mutex
	generation int
	channels   []api.ChannelKernel
	queue      api.CoverageQueue
}

func (s *Server) coverageLoop() {
	tick := s.clock().NewTicker(24 * time.Hour)
	defer tick.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-tick.C():
			s.refreshCoverage()
		}
	}
}

func (s *Server) refreshCoverage() {
	if _, err := s.coverageSnapshot(true); err != nil {
		s.log.Printf("Models coverage: %v", err)
	}
}

// Check the published generation on reads as well. A withdrawn report must
// disappear immediately, even if the next daily pass is still hours away.
func (s *Server) coverageSnapshot(force bool) (api.CoverageQueue, error) {
	c := &s.coverage
	c.mu.Lock()
	defer c.mu.Unlock()
	channels := s.modelKernels.Channels()
	p, err := s.reports.Published(s.catalogue)
	if err != nil {
		return api.CoverageQueue{}, err
	}
	if force || c.queue.Reconciled == "" || c.generation != p.Generation() || !slices.EqualFunc(c.channels, channels, func(a, b api.ChannelKernel) bool {
		return a.Channel == b.Channel && a.Checked == b.Checked && a.SHA256 == b.SHA256 && a.Aura == b.Aura && a.StartupRules == b.StartupRules && a.Stale == b.Stale && slices.Equal(a.Trees, b.Trees)
	}) {
		c.queue = reconcileCoverage(modelInventory(p, channels), channels)
		c.queue.Reconciled = s.now().UTC().Format(time.RFC3339)
		c.generation, c.channels = p.Generation(), channels
	}
	return c.queue, nil
}

// Use only features enabled in the device tree or unconditionally switched on
// at startup (conditional states such as startup-14 and startup-hdmi remain
// kernel gaps). Group channels shipping the same archive and device-tree
// states so one test can close both gaps.
func reconcileCoverage(models []api.ModelSupport, channels []api.ChannelKernel) api.CoverageQueue {
	q := api.CoverageQueue{Items: []api.CoverageTask{}, Unavailable: []string{}}
	byBoard := make(map[string]api.ModelSupport)
	for _, m := range models {
		byBoard[m.Board] = m
	}
	type group struct {
		release  api.ChannelKernel
		channels []string
	}
	var groups []group
	for _, name := range []string{"stable", "rc", "edge"} {
		i := slices.IndexFunc(channels, func(c api.ChannelKernel) bool { return c.Channel == name })
		if i < 0 || channels[i].Stale || channels[i].Version == "" || channels[i].Kernel == "" || len(channels[i].Trees) == 0 {
			q.Unavailable = append(q.Unavailable, name)
			continue
		}
		c := channels[i]
		g := slices.IndexFunc(groups, func(g group) bool {
			return g.release.Version == c.Version && g.release.Kernel == c.Kernel && g.release.SHA256 == c.SHA256 && slices.Equal(g.release.Trees, c.Trees)
		})
		if g < 0 {
			groups = append(groups, group{release: c, channels: []string{name}})
		} else {
			groups[g].channels = append(groups[g].channels, name)
		}
	}
	for _, g := range groups {
		c := g.release
		for _, tree := range c.Trees {
			m, ok := byBoard[tree.Board]
			if !ok {
				continue
			}
			for _, v := range m.Configurations {
				// Unmatched reports never fill a specific pair. Boards with
				// no catalogue pairs still get one board-level task.
				if v.Bin == "unknown" && len(m.Configurations) > 1 {
					continue
				}
				packages := v.Packages
				if v.BoardHistory {
					packages = m.Packages
				}
				var point api.ModelPoint
				for _, p := range packages {
					if p.Kernel == c.Kernel && p.Version == c.Version && len(p.History) > 0 {
						point = p.History[len(p.History)-1]
						break
					}
				}
				gaps := coverageGaps(tree, strings.HasPrefix(m.Name, "MacBook "), point)
				if len(gaps) == 0 {
					continue
				}
				q.Items = append(q.Items, api.CoverageTask{
					Channels: g.channels, Version: c.Version, Kernel: c.Kernel,
					Board: m.Board, Model: m.Name, CPU: v.CPUCores, GPU: v.GPUCores, Bin: v.Bin, Reports: point.Reports, Gaps: gaps,
				})
			}
		}
	}
	return q
}

func coveragePriority(state string) int {
	switch state {
	case "regression":
		return 0
	case "fails", "missing":
		return 1
	case "partial":
		return 2
	case "untested":
		return 3
	default:
		return 4 // unconfirmed
	}
}

func coverageGaps(tree api.BoardFile, book bool, point api.ModelPoint) []api.CoverageGap {
	var gaps []api.CoverageGap
	check := func(node, feature string, hands bool) {
		if node != "listed" && node != "startup" {
			return
		}
		gap := api.CoverageGap{Feature: feature, State: "untested", NeedsPerson: hands}
		for _, ev := range point.Evidence {
			if ev.Feature != feature {
				continue
			}
			switch ev.State {
			case "works", "logged":
				return
			case "regression", "fails", "missing", "partial", "unconfirmed":
				gap.State, gap.Sources = ev.State, ev.Sources
			}
			break
		}
		gaps = append(gaps, gap)
	}
	check(tree.GPU, "gpu", false)
	check(tree.Display, "dcp", false)
	check(tree.WiFi, "wifi", false)
	if book {
		check(tree.Sleep, "sleep.lid-suspend", true)
		check(tree.Sleep, "s2idle", true)
		check(tree.Sleep, "deep", true)
	}
	slices.SortStableFunc(gaps, func(a, b api.CoverageGap) int {
		return cmp.Compare(coveragePriority(a.State), coveragePriority(b.State))
	})
	return gaps
}

type coverageMac struct {
	name, kernel string
	config       api.Configuration
	ready        bool
}

// Check the same window budget as a Known-good run, including the hardware
// test. A candidate still needs a Lease and a package check before publishing.
func (s *Server) coverageFleet(who actor) []coverageMac {
	var fleet []coverageMac
	for _, v := range s.allDevs() {
		d := v.snapshot()
		if !s.sees(who.as, d.Name) || d.State == api.StateLeft {
			continue
		}
		mac := coverageMac{name: d.Name}
		spec := api.JobSpec{Device: d.Name, Tests: []api.TestSpec{omtSpec()}}
		run := jobRun{s: s, v: v, j: &api.Job{Spec: spec, AccountID: who.AccountID}, boot: s.cfg.BootTimeout}
		v.mu.Lock()
		mac.kernel = v.d.KnownGood
		mac.config, _ = v.configurationLocked()
		mac.ready = v.coverageReadyLocked(&run)
		v.mu.Unlock()
		if mac.ready {
			// A job being prepared may already be out of the in-memory queue.
			open, err := s.store.jobs(mac.name, 1, true)
			mac.ready = err == nil && len(open) == 0
		}
		if mac.ready {
			mac.config = s.configuration(v)
			var found leaseAsked
			err := s.may(who, v, toLease(who.Handle, &found))
			mac.ready = err == nil && !found.renews && found.running == ""
		}
		fleet = append(fleet, mac)
	}
	return fleet
}

func (v *dev) coverageReadyLocked(run *jobRun) bool {
	d := &v.d
	switch {
	case v.forgotten || d.State != api.StateReady || !v.aliveLocked() || v.waitingForOmarchyLocked():
		return false
	case d.ActiveJob != "" || len(v.queue)+len(v.parked) > 0 || v.perfClaim != "" || v.liveLeaseLocked() != nil:
		return false
	case v.resetting || v.proving || v.promoting || v.updating != nil || v.dirty || v.cleaning || v.s.drained():
		return false
	case d.KnownGood == "" || d.Kernel != d.KnownGood || !d.Facts.PreflightOK || !v.s.omtWanted(*d, run.j.Spec):
		return false
	case v.s.Preview() || v.s.uploads == nil || (d.IsVolunteer() && !d.Publish):
		return false
	}
	return v.windowHoldLocked(run.expectedLengthLocked()) == ""
}

func availableCoverage(queue api.CoverageQueue, fleet []coverageMac) api.CoverageQueue {
	queue.Items = slices.Clone(queue.Items)
	for i := range queue.Items {
		task := &queue.Items[i]
		task.Devices = []string{}
		match, kernel := false, false
		for _, mac := range fleet {
			if mac.config.Board != task.Board || task.CPU > 0 && (task.CPU != mac.config.CPU || task.GPU != mac.config.GPU) {
				continue
			}
			match = true
			if mac.kernel != task.Kernel {
				continue
			}
			kernel = true
			if mac.ready {
				task.Devices = append(task.Devices, mac.name)
			}
		}
		switch {
		case !match:
			task.Blocked = "no_matching_configuration"
		case !kernel:
			task.Blocked = "different_known_good_kernel"
		case len(task.Devices) == 0:
			task.Blocked = "unavailable"
		}
	}
	slices.SortStableFunc(queue.Items, func(a, b api.CoverageTask) int {
		if (a.Blocked == "") != (b.Blocked == "") {
			if a.Blocked == "" {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(coveragePriority(a.Gaps[0].State), coveragePriority(b.Gaps[0].State)),
			cmp.Compare(len(b.Gaps), len(a.Gaps)), cmp.Compare(a.Board, b.Board), cmp.Compare(a.CPU, b.CPU), cmp.Compare(a.GPU, b.GPU))
	})
	return queue
}

func (s *Server) hCoverageQueue(w http.ResponseWriter, r *http.Request) {
	q, err := s.coverageSnapshot(false)
	if err != nil {
		s.pageFailed(w, err)
		return
	}
	if len(q.Items) > 0 {
		q = availableCoverage(q, s.coverageFleet(actorOf(r)))
	}
	q.Checked = s.now().UTC().Format(time.RFC3339)
	writeJSON(w, q)
}
