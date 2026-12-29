package server

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

const (
	fleetFresh   = 3 * time.Minute
	fleetPickup  = 90 * time.Second
	fleetArrival = 5 * time.Minute
)

type fleetBootBody struct {
	Target string `json:"target"`
	Ticket string `json:"ticket"`
}

// Only consent and the automatic reset guard survive a server restart.
// In particular no queued restart is replayed when a Mac next wakes up.
type fleetOffer struct {
	body     fleetBootBody
	identity string
	expires  time.Time
}

type fleetBoot struct {
	identity string
	body     fleetBootBody
	account  int64
	request  string
	until    time.Time
	sent     bool
}

func (v *dev) switchingLocked() bool {
	return v.fleetBoot != nil && v.s.now().Before(v.fleetBoot.until)
}

func (v *dev) finishBootLocked(failed bool) {
	v.fleetBoot = nil
	v.fleetFailed = time.Time{}
	if failed {
		v.fleetFailed = v.s.now()
	}
	v.bump()
	v.publishLocked()
}

func (v *dev) expireBootLocked(b *fleetBoot, wait time.Duration) {
	b.until = v.s.now().Add(wait)
	v.s.after(wait, func() {
		v.mu.Lock()
		defer v.mu.Unlock()
		if !v.forgotten && v.fleetBoot == b && !v.switchingLocked() {
			v.finishBootLocked(true)
		}
	})
}

// Restore only the reset guard, never a live status or a request.
func (s *Server) restoreFleetGuards() {
	m := s.macOS()
	for _, v := range s.allDevs() {
		v.mu.Lock()
		if e, ok := m.runnerFor(v.d.Name, v.d.ID); ok && e.FleetHold {
			v.macOSPresence = m
		}
		v.mu.Unlock()
	}
}

func (v *dev) omarchySeenLocked(ci api.Checkin) {
	v.fleetAgent = ci.FleetBoot
	if m := v.macOSPresence; m != nil {
		m.mu.Lock()
		for key, e := range m.st.Enrolled {
			if e.Enrollment == v.d.ID && e.FleetHold {
				e.seen, e.session, e.FleetHold = time.Time{}, "", false
				m.st.Enrolled[key] = e
				if err := m.saveLocked(); err != nil {
					v.s.log.Printf("%s: clearing macOS reset guard: %v", v.d.Name, err)
				}
				break
			}
		}
		m.mu.Unlock()
		v.macOSPresence = nil
	}
	// The command acknowledgement may be another check-in on the old
	// Linux boot. Only a changed boot or a return from macOS ends the hold.
	if b := v.fleetBoot; b != nil && (b.body.Target == "omarchy" || ci.BootID != v.d.BootID) {
		v.finishBootLocked(b.body.Target != "omarchy")
	}
}

// A previous Linux heartbeat cannot admit work once macOS has arrived.
// Withdrawing presence lifts reset protection but cannot resume work.
func (v *dev) waitingForOmarchyLocked() bool {
	return v.switchingLocked() || v.macOSPresence != nil
}

// A sleeping Mac stops being shown as present, but is not a hung
// Omarchy agent. Only the next agent check-in or revocation lifts this
// automatic reset fence.
func (v *dev) macOSGuardedLocked() bool {
	if m := v.macOSPresence; m != nil {
		e, ok := m.runnerFor(v.d.Name, v.d.ID)
		return ok && e.FleetHold
	}
	return false
}

// v.mu precedes m.mu. The server's receive time is the only source of
// freshness. Never synthesize a Linux check-in or an available job slot.
func (s *Server) hFleetHeartbeat(w http.ResponseWriter, r *http.Request) {
	runner := r.Context().Value(macosRunnerKey{}).(macosRunner)
	var pulse api.FleetHeartbeat
	if !decodeBody(w, r, 1024, &pulse) {
		return
	}
	if pulse.Revision == 0 || (pulse.Mode != "presence" && pulse.Mode != "switch" && pulse.Mode != "off") || (pulse.Boot != "" && (pulse.Mode != "switch" || !reBootSession.MatchString(pulse.Boot))) {
		httpErr(w, 400, "invalid Fleet heartbeat")
		return
	}
	v, m := s.dev(runner.Mac), s.macOS()
	if v == nil {
		s.refuse(w, r, 401, "Mac no longer enrolled")
		return
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	// A retirement can still roll back until the store commits it.
	if v.forgotten && v.d.ID == runner.Enrollment && v.d.State != api.StateLeft {
		httpErr(w, http.StatusServiceUnavailable, "Mac enrollment is changing")
		return
	}
	if v.d.ID != runner.Enrollment || v.d.State == api.StateLeft {
		s.refuse(w, r, 401, "Mac no longer enrolled")
		return
	}
	now := s.now()
	key := hashSecret(bearer(r))
	m.mu.Lock()
	before, ok := m.st.Enrolled[key]
	if !ok || before.Enrollment != v.d.ID {
		m.mu.Unlock()
		s.refuse(w, r, 401, "runner no longer enrolled")
		return
	}
	// An older daemon request must not undo a subsequent opt-out.
	if pulse.Revision < before.FleetRevision || (pulse.Revision == before.FleetRevision && pulse.Mode != before.FleetMode) {
		m.mu.Unlock()
		httpErr(w, 409, "Fleet settings changed")
		return
	}
	e := before
	e.FleetMode, e.FleetRevision = pulse.Mode, pulse.Revision
	e.FleetHold = pulse.Mode != "off"
	e.seen, e.session = time.Time{}, ""
	// omarchySeenLocked clears seen and session on the next agent check-in.
	// A prior Linux check-in can still be inside its liveness window.
	if e.FleetHold {
		e.seen, e.session = now, pulse.Boot
	}
	m.st.Enrolled[key] = e
	if e.FleetRevision != before.FleetRevision || e.FleetHold != before.FleetHold {
		if err := m.saveLocked(); err != nil {
			m.st.Enrolled[key] = before
			m.mu.Unlock()
			httpErr(w, 500, "could not update Fleet settings")
			return
		}
	}
	m.mu.Unlock()
	var reply api.FleetRestart
	// Opting out or revoking a runner withdraws the macOS reading. It
	// cannot make the old Linux agent current again. Only a new check-in
	// clears this marker. The reset guard still follows FleetHold alone.
	if !e.seen.IsZero() {
		v.macOSPresence = m
		s.after(fleetFresh, func() {
			v.mu.Lock()
			defer v.mu.Unlock()
			if current, ok := m.runnerFor(runner.Mac, runner.Enrollment); !v.forgotten && ok && current.seen.Equal(now) {
				v.publishLocked()
			}
		})
	}
	if b := v.fleetBoot; b != nil {
		switch {
		case e.FleetMode != "switch":
			v.finishBootLocked(true)
		case b.sent && !e.seen.IsZero() && b.body.Target == "macos":
			v.finishBootLocked(false)
		case b.body.Target == "omarchy" && !b.sent:
			// A long sleep, new boot, or new Lease cancels the request.
			if before.seen.IsZero() || now.Sub(before.seen) >= fleetFresh || !v.confirmBootLocked(m, b) {
				v.finishBootLocked(true)
			} else {
				reply.Boot = e.session
			}
		}
	}
	v.bump()
	v.publishLocked()
	writeJSON(w, reply)
}

// The runner and the agent serialize their arrivals under v.mu. Linux
// clears the runner's in-memory reading, so an unexpired reading already
// identifies the most recent OS. LastSeen can also advance on long-poll
// delivery and must not be used to order these arrivals.
func (s *Server) macOSLive(e macosRunner) bool {
	return !e.seen.IsZero() && s.since(e.seen) < fleetFresh
}

func (v *dev) fleetOSLocked(m *macosRuns, p Person, out *globePlace) {
	out.Online = v.macOSPresence == nil && v.aliveLocked()
	if v.switchingLocked() {
		out.Online = false
		out.Switching = v.fleetBoot.body.Target
		return
	}
	if e, ok := m.runnerFor(v.d.Name, v.d.ID); ok && v.s.macOSLive(e) {
		out.MacOSSeen = e.seen.UnixMilli()
		out.Online = false
	}
	out.RestartFailed = !v.fleetFailed.IsZero() && v.s.since(v.fleetFailed) < fleetArrival
	out.Restart = v.bootOfferLocked(m, p)
}

// Bind the confirmation to the enrollment, boot, Lease and caller. The
// browser never gets a boot identifier. Recompute at each handoff.
func (v *dev) bootOfferLocked(m *macosRuns, p Person) *fleetBootBody {
	target, key := v.bootIdentityLocked(m, p)
	if key == "" {
		return nil
	}
	if o := v.fleetOffer; o == nil || o.identity != key || !v.s.now().Before(o.expires) {
		v.fleetOffer = &fleetOffer{body: fleetBootBody{Target: target, Ticket: randHex(16)}, identity: key, expires: v.s.now().Add(2 * time.Minute)}
	}
	return &v.fleetOffer.body
}

func (v *dev) bootIdentityLocked(m *macosRuns, p Person) (string, string) {
	if v.s.mayLocked(actorFor(p), v, act{kind: fleetBootAct}) != nil {
		return "", ""
	}
	d := v.d
	if v.resetting || v.proving || v.promoting || v.updating != nil || v.cleaning || v.reading != nil ||
		v.termsWait || d.PendingCandidateJob != "" || v.perfClaim != "" || d.ActiveJob != "" ||
		v.s.drained() {
		return "", ""
	}
	e, ok := m.runnerFor(d.Name, d.ID)
	if !ok || e.FleetMode != "switch" {
		return "", ""
	}
	// Reporting a macOS build can queue a future benchmark. Only a claimed
	// job, an attended handoff or a running benchmark occupies the Mac.
	if run := m.run(d.ID); run != nil && !api.MacOSEnded(run.State) && (run.State != api.MacOSQueued || run.AtMac != nil || v.s.macOSJobOpen(run)) {
		return "", ""
	}
	var target, boot string
	switch {
	// labd schedules a Linux clean-up after a server restart. It can
	// only run when the Mac has returned from macOS.
	case v.macOSPresence == nil && v.aliveLocked() && !e.FleetHold && len(v.queue)+len(v.parked) == 0 && !v.dirty && d.State == api.StateReady && d.BootID != "" && v.fleetAgent:
		target, boot = "macos", d.BootID
	case (d.State == api.StateOffline || d.State == api.StateReady) && e.session != "" && v.s.macOSLive(e):
		target, boot = "omarchy", e.session
	default:
		return "", ""
	}
	return target, fmt.Sprintf("%s/%s/%s/%d/%d/%d", d.ID, target, boot, p.AccountID, d.Lease.Expires.UnixNano(), e.FleetRevision)
}

func (v *dev) validBootLocked(m *macosRuns, b *fleetBoot) bool {
	if v.fleetBoot != b || b.sent || !v.switchingLocked() {
		return false
	}
	p, err := v.s.operator(b.account)
	if err != nil {
		return false
	}
	_, identity := v.bootIdentityLocked(m, p)
	return identity != "" && identity == b.identity
}

func (v *dev) confirmBootLocked(m *macosRuns, b *fleetBoot) bool {
	if !v.validBootLocked(m, b) {
		return false
	}
	b.sent = true
	v.expireBootLocked(b, fleetArrival)
	return true
}

func (s *Server) pFleetBoot(w http.ResponseWriter, r *http.Request) {
	v := s.dev(r.PathValue("name"))
	if v == nil {
		s.notFound(w, r)
		return
	}
	m, who := s.macOS(), actorOf(r)
	body := fleetBootBody{Target: r.PostFormValue("target"), Ticket: r.PostFormValue("ticket")}
	v.mu.Lock()
	defer v.mu.Unlock()
	offer := v.bootOfferLocked(m, who.Person)
	if offer == nil || *offer != body || v.switchingLocked() || len(v.pending)+len(v.inflight) > 0 {
		httpErr(w, 409, "This Mac or its Lease changed. Check Fleet before restarting.")
		return
	}
	if err := s.record(r, "requested a Fleet restart of "+v.d.Name+" into "+body.Target, nil); err != nil {
		s.pageFailed(w, err)
		return
	}
	b := &fleetBoot{body: body, identity: v.fleetOffer.identity, account: who.AccountID, request: randHex(16)}
	v.fleetOffer = nil // consumed, even if dispatch fails
	v.fleetBoot = b
	v.expireBootLocked(b, fleetPickup)
	if body.Target == "macos" {
		ctx, boot := context.WithoutCancel(r.Context()), v.d.BootID
		if !s.startBg(func() {
			ctx, stop := s.untilStop(ctx)
			defer stop()
			err := v.callWhile(ctx, boot, api.CmdFleetMacOS, "", api.FleetBootRequest{Request: b.request}, fleetPickup, nil, nil, func() error {
				if !v.validBootLocked(m, b) {
					return fmt.Errorf("Fleet restart no longer permitted")
				}
				return nil
			})
			v.mu.Lock()
			defer v.mu.Unlock()
			if err != nil && !v.forgotten && v.fleetBoot == b && !b.sent {
				s.log.Printf("%s: Fleet restart was not confirmed", v.d.Name)
				v.finishBootLocked(true)
			}
		}) {
			v.fleetBoot = nil
			httpErr(w, 503, "The lab is stopping.")
			return
		}
	}
	v.bump()
	v.publishLocked()
	writeJSON(w, formDone{Done: true})
}

// Called after setting the one-shot target and before reboot. A refusal
// makes the agent restore Omarchy. This never starts a benchmark.
func (s *Server) hFleetBoot(w http.ResponseWriter, r *http.Request) {
	var req api.FleetBootRequest
	if !decodeBody(w, r, 1024, &req) {
		return
	}
	v, m := agentDev(r), s.macOS()
	v.mu.Lock()
	defer v.mu.Unlock()
	b := v.fleetBoot
	if b == nil || b.body.Target != "macos" || b.request != req.Request || !v.confirmBootLocked(m, b) {
		httpErr(w, 409, "Fleet restart no longer permitted")
		return
	}
	writeJSON(w, formDone{Done: true})
}
