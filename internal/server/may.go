package server

import (
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// may.go is the one place that says whether someone may act on a Mac: who
// asks, which Mac, which kind of act. Handlers, pages and the runner ask
// may. A person acts on a Mac under their own Lease, a Maintainer too;
// Admin also on a free Mac, and any Maintainer may run the first baseline of
// a Lab-owned Mac that has none (ADR 0008): the fence, below. The rules it also
// applies stay beside what they guard (the Lease rule in lease.go, Scope's
// Access levels in scope.go).

// actor is who asks to act on a Mac: a person, or one of the lab's own
// actors, which carry no person.
type actor struct {
	Person
	// as is who the person is to Scope (callerOf, callerAs).
	as caller
	// lab is which of the lab's own actors asks; "" for a person.
	lab labActor
}

// labActor is one of the lab's own actors: what labd does to a Mac with
// nobody asking.
type labActor string

const (
	labFirstBaseline labActor = "the first baseline"
	labPerfRun       labActor = "a scheduled Performance run"
	labMacOSRun      labActor = "a macOS run"
	labRefresh       labActor = "the Known-good refresh"
	labRollout       labActor = "the Agent rollout"
	labLadder        labActor = "the recovery ladder"
	labIdleReset     labActor = "the reset of an idle Mac"
	labBuilder       labActor = "the Builder"
	// labJob is a job labd holds for no person: one of the actors above
	// queued it, and a stored job does not say which.
	labJob labActor = "a job the lab queued"
)

// theLab is one of the lab's own actors.
func theLab(a labActor) actor { return actor{as: labdItself, lab: a} }

// actorOf is who r asks as.
func actorOf(r *http.Request) actor { return actor{Person: leaser(r), as: callerOf(r)} }

// actorFor is p asking on the lab's pages, or through what acts for them.
func actorFor(p Person) actor { return actor{Person: p, as: callerAs(p)} }

// actorOfJob is who a stored job acts for: its person, with their roles
// now, or the lab for a job it queued itself.
func (s *Server) actorOfJob(j *api.Job) actor {
	if j.AccountID == 0 && j.Maintainer == "" {
		return theLab(labJob)
	}
	return actorFor(s.submitter(j))
}

// actorOfOwner is who a queued job of o's acts for as far as the queue
// keeps it: the account and the names, without the roles they have now.
func actorOfOwner(o jobOwner) actor {
	if o.account == 0 && o.maintainer == "" {
		return theLab(labJob)
	}
	return actor{Person: Person{AccountID: o.account, Handle: o.maintainer}}
}

// act is one kind of thing asked of a Mac, with what its answer depends on.
type act struct {
	kind    actKind
	webRead bool
	// spec is the job asked for; job the stored job acted on, and for
	// jobAct the job as it starts; owner whose a queued job is, to a Lease.
	spec  *api.JobSpec
	job   *api.Job
	owner jobOwner
	// holder is a holder label; lease the Lease the caller read; force
	// that a Lease is ended whoever holds it; mine that the caller found
	// the person holds the Mac's Lease: on Macs, and for lab exec that the
	// request is a session of it.
	holder string
	lease  *api.Lease
	force  bool
	mine   bool
	// proving is that a reset is a Proving reset; capture that watching
	// takes a new screen, which is more than watching.
	proving bool
	capture bool
	// why is what a job needs Access level Full for; build that an upload
	// is a build's input; macs the Macs of a Release's manifest.
	why   string
	build bool
	macs  []string
	// asAdmin is that an Availability window is changed as the Admin's
	// override; enrollment the enrollment the form was made for.
	asAdmin    bool
	enrollment string
	// found is where the Lease rule says what it found, and override
	// where a rule says the act overrides another person: an Admin a
	// Volunteer's window, a Maintainer the holder of a Lease.
	found    *leaseAsked
	override *bool
	// unleased is where the fence says it let a person act on a free Mac
	// without a Lease (Admin, or a Maintainer running a plain baseline on a
	// Lab-owned Mac with no Known-good kernel): what the Lab group is told of
	// (noting).
	unleased *bool
}

// noting is a, with where the fence says that the person acts without a Lease.
func (a act) noting(unleased *bool) act {
	a.unleased = unleased
	return a
}

// actKind names an act: what a route for a Mac is registered with (macActs).
type actKind string

const (
	execAct           actKind = "lab exec"
	execHeldAct       actKind = "lab exec, its Lease still held"
	execSentAct       actKind = "lab exec, as its command is queued"
	jobAskedAct       actKind = "a job, as it is asked for"
	jobScriptAct      actKind = "a job that needs Access level Full"
	installedAct      actKind = "an Installed run"
	installedHereAct  actKind = "an Installed run, on a Mac of its kind"
	jobAct            actKind = "a job"
	turnAct           actKind = "a job's turn on the Mac"
	bootAct           actKind = "the boot flow"
	crashAct          actKind = "a Crash test"
	sourceOfferAct    actKind = "a build from source, offered on the boot form"
	retryOfferAct     actKind = "a retry, offered on the job's page"
	resetAct          actKind = "a Hard reset"
	proveAct          actKind = "a Proving reset"
	watchAct          actKind = "the live screen and journal"
	streamLiveAct     actKind = "a Mac's kernel events and new screens, on the stream"
	screensAct        actKind = "the kept screens"
	leaseAct          actKind = "a Lease"
	renewAct          actKind = "a Lease made longer"
	releaseAct        actKind = "the release of their Lease"
	endLeaseAct       actKind = "the end of a Lease"
	scheduleAct       actKind = "the lab's own schedule"
	agentUpdateAct    actKind = "an agent update"
	updateOfferAct    actKind = "an agent update, offered on the Mac's page"
	freezeAct         actKind = "freeze-entry"
	freezeManifestAct actKind = "a Release's manifest, frozen"
	promoteAct        actKind = "Promotion"
	recoverySetAct    actKind = "the Mac's recovery policy"
	recoveryModeAct   actKind = "recovery mode"
	compareAct        actKind = "a Compare"
	perfRerunAct      actKind = "a Performance rerun"
	signInAct         actKind = "lab sign-in"
	atMacAct          actKind = "the at-the-Mac macOS run"
	cancelAct         actKind = "the cancel of a job"
	publishAct        actKind = "a job's report, published"
	doneAct           actKind = "Done"
	buildAct          actKind = "a build for the Mac"
	uploadForAct      actKind = "an upload for a job on the Mac"
	agentUploadAct    actKind = "a file the Mac adds to its job"
	configAct         actKind = "the Mac's kernel config, for a build"
	fleetBootAct      actKind = "a Fleet restart"
	globeAct          actKind = "the city and portrait on Fleet"
	ownMacAct         actKind = "the Volunteer's controls of their Mac"
	windowAct         actKind = "a change to the Availability window"
	windowOverrideAct actKind = "an Admin's override of the window"
	countedAct        actKind = "the Counted mark"
)

var (
	// toExec is lab exec.
	toExec = act{kind: execAct}
	// toBoot is the boot flow offering to queue a job on the Mac; toCrash a
	// Crash test asked there, or offered; toBeOfferedSource the build from
	// source its form offers.
	toBoot            = act{kind: bootAct}
	toCrash           = act{kind: crashAct}
	toBeOfferedSource = act{kind: sourceOfferAct}
	// toReset is a Hard reset, toProve a Proving reset before its port is
	// read.
	toReset = act{kind: resetAct}
	// toProvingReset is a Proving reset once its port is known: the reset's
	// rule, without its Needs hands exception, which is a Hard reset's.
	toProvingReset = act{kind: resetAct, proving: true}
	toProve        = act{kind: proveAct}
	// toWatch is the Mac's live screen and journal, toCapture a new screen
	// of it; toStreamLive what the stream carries of them; toSeeScreens its
	// kept screens.
	toWatch      = act{kind: watchAct}
	toCapture    = act{kind: watchAct, capture: true}
	toStreamLive = act{kind: streamLiveAct}
	toSeeScreens = act{kind: screensAct}
	// toRelease is the person's own Lease released on the lab's pages: what
	// a page asks before it offers Renew and Release.
	toRelease = act{kind: releaseAct}
	// toSchedule is work the lab's own schedule puts on a Mac, and
	// toUpdateAgent the Mac's lab-agent replaced by the lab's: both leave
	// a Mac under a Lease alone. toBeOfferedUpdate is the command for it,
	// shown on the Mac's page.
	toSchedule        = act{kind: scheduleAct}
	toUpdateAgent     = act{kind: agentUpdateAct}
	toBeOfferedUpdate = act{kind: updateOfferAct}
	// toRunInstalledHere is an Installed run on the Mac at all, whoever
	// asks and whatever Lease it is under.
	toRunInstalledHere = act{kind: installedHereAct}
	// toFreeze is freeze-entry and toPromote a Promotion.
	toFreeze  = act{kind: freezeAct}
	toPromote = act{kind: promoteAct}
	// toSetRecovery is the Mac's recovery policy set by hand.
	toSetRecovery = act{kind: recoverySetAct}
	// toCompare is a Compare, and toRerunPerf a Performance rerun, before
	// either takes the Lease itself, or a channel's Performance run.
	toCompare   = act{kind: compareAct}
	toRerunPerf = act{kind: perfRerunAct}
	// toSignIn is lab sign-in of the Mac, and toSayAtMac a person saying
	// they are at it for its macOS run.
	toSignIn   = act{kind: signInAct}
	toSayAtMac = act{kind: atMacAct}
	// toBuild is asking the Builder to build for the Mac, toAddFiles the
	// Mac adding files to its own job and toReadConfig the Builder reading
	// the Mac's kernel config.
	toBuild      = act{kind: buildAct}
	toAddFiles   = act{kind: agentUploadAct}
	toReadConfig = act{kind: configAct}
	// toControlOwnMac is the Volunteer's controls of a Mac they lend,
	// toOverrideWindow what only an Admin changes of its window, on the
	// API and on the Mac's page, and toMarkCounted a Volunteer's Mac
	// marked Counted, or not.
	toControlOwnMac  = act{kind: ownMacAct}
	toOverrideWindow = act{kind: windowOverrideAct}
	toMarkCounted    = act{kind: countedAct}
)

// toTakeJob is a job on the Mac as labd takes it, and toStartJob the same
// job as it starts: one act, asked at both moments.
func toTakeJob(spec *api.JobSpec) act { return act{kind: jobAct, spec: spec} }

// toAskJob is a job as labd first hears of it, before it reads the rest:
// what an M team member's job needs, and what stays with Maintainers.
func toAskJob(spec *api.JobSpec) act { return act{kind: jobAskedAct, spec: spec} }

// toKeepExec is lab exec once its request is, or is not, a session of the
// person's Lease, cut when the Lease ends; toSendExec the last look, as its
// command is queued for the Mac.
func toKeepExec(session bool) act { return act{kind: execHeldAct, mine: session} }
func toSendExec(session bool) act { return act{kind: execSentAct, mine: session} }

// toRunScript is a job that needs Access level Full, and why says for what.
func toRunScript(why string) act { return act{kind: jobScriptAct, why: why} }

// toRunInstalled is an Installed run under this holder label; seen is the
// Mac's Lease as the job's admission read it.
func toRunInstalled(holder string, seen *api.Lease) act {
	return act{kind: installedAct, holder: holder, lease: seen}
}

func toStartJob(j *api.Job) act { return act{kind: jobAct, job: j} }

// toTakeTurn is a job of o's having the Mac now, asked when labd takes the
// job and for as long as it is queued: the Lease's own rule, which goes by
// whose the job is, whoever asks.
func toTakeTurn(o jobOwner) act { return act{kind: turnAct, owner: o} }

// toBeOfferedRetry is Retry on j's page: the retry's own rule.
func toBeOfferedRetry(j *api.Job) act { return act{kind: retryOfferAct, job: j} }

// toLease is a Lease taken or renewed under this holder label; found is
// what the Lease rule found.
func toLease(holder string, found *leaseAsked) act {
	return act{kind: leaseAct, holder: holder, found: found}
}

// toRenew is l, the Lease the lab's pages read on the Mac, made longer.
func toRenew(l *api.Lease) act { return act{kind: renewAct, lease: l} }

// toEndLease is the end of l, the Mac's Lease, or of none: the person's own
// under this holder label, or with force another person's, which forced
// then says.
func toEndLease(l *api.Lease, holder string, force bool, forced *bool) act {
	return act{kind: endLeaseAct, lease: l, holder: holder, force: force, override: forced}
}

// toFreezeManifest is a Release's manifest frozen; macs are its Macs.
func toFreezeManifest(macs []string) act { return act{kind: freezeManifestAct, macs: macs} }

// toChangeRecoveryMode is the Mac's recovery mode changed under the
// person's Lease, held under this label; seen is the Lease as read.
func toChangeRecoveryMode(holder string, seen *api.Lease) act {
	return act{kind: recoveryModeAct, holder: holder, lease: seen}
}

// toCancel is the cancel of j, toPublish its report published by hand and
// toPressDone the Done of its hands step.
func toCancel(j *api.Job) act    { return act{kind: cancelAct, job: j} }
func toPublish(j *api.Job) act   { return act{kind: publishAct, job: j} }
func toPressDone(j *api.Job) act { return act{kind: doneAct, job: j} }

// toUploadFor is an artifact uploaded for a job on the Mac; build is
// whether it is a build's input.
func toUploadFor(build bool) act { return act{kind: uploadForAct, build: build} }

// toChangeWindow is a change to a Volunteer's Mac's Availability window or
// its site Pause: by its Volunteer, or as an Admin's override (asAdmin, the
// form on the Mac's page, made for this enrollment). override is where the
// rule says which it is.
func toChangeWindow(asAdmin bool, enrollment string, override *bool) act {
	return act{kind: windowAct, asAdmin: asAdmin, enrollment: enrollment, override: override}
}

// macActs is every route through which a person asks something of a Mac,
// and the act its handler asks may about: a page that offers several is
// under one of them. A route that is not here asks nothing of a Mac, or
// has skipped may: TestEveryRouteSaysWhatItAsksOfAMac holds each route to
// one or the other, and the table of who may act to asking.
var macActs = map[string]actKind{
	"POST /api/devices/{name}/exec":          execAct,
	"POST /api/jobs":                         jobAct,
	"POST /api/mesa/jobs":                    jobAct,
	"POST /api/jobs/{id}/retry":              jobAct,
	"POST /api/jobs/{id}/cancel":             cancelAct,
	"POST /api/jobs/{id}/publish":            publishAct,
	"POST /api/devices/{name}/reset":         resetAct,
	"POST /api/devices/{name}/lease":         leaseAct,
	"DELETE /api/devices/{name}/lease":       endLeaseAct,
	"POST /api/devices/{name}/screenshot":    watchAct,
	"GET /api/devices/{name}/logs":           watchAct,
	"GET /api/stream":                        streamLiveAct,
	"GET /api/devices/{name}/screen":         screensAct,
	"GET /api/devices/{name}/screens":        screensAct,
	"GET /api/devices/{name}/screens/{file}": screensAct,
	"POST /api/devices/{name}/sign-in":       signInAct,

	"POST /api/sign-in/mac/{id}/approve":           signInAct,
	"POST /api/devices/{name}/recovery-mode":       recoveryModeAct,
	"POST /api/devices/{name}/agent-update":        agentUpdateAct,
	"POST /api/devices/{name}/window":              windowAct,
	"POST /api/devices/{name}/counted":             countedAct,
	"POST /api/devices/{name}/macos/at-mac":        atMacAct,
	"POST /api/installed/{release}/manifest":       freezeManifestAct,
	"POST /api/installed/{release}/entry/{device}": freezeAct,
	"POST /api/installed/{release}/promote":        promoteAct,
	"POST /api/compares":                           compareAct,
	"GET /api/perf/macs":                           perfRerunAct,
	"POST /api/perf/rerun":                         perfRerunAct,
	"POST /api/perf/channel":                       perfRerunAct,
	"POST /api/builds":                             buildAct,
	"POST /api/artifacts":                          uploadForAct,
	"POST /api/artifacts/uploads":                  uploadForAct,
	"PUT /api/artifacts/uploads/{sha}/parts/{n}":   uploadForAct,
	"POST /api/artifacts/uploads/{sha}/close":      uploadForAct,
	"POST /api/agent/upload":                       agentUploadAct,

	"GET /api/jobs/{id}/view": cancelAct,

	"POST /api/macs/{name}/hard-reset": resetAct,

	"POST /api/macs/{name}/boot":   fleetBootAct,
	"POST /api/macs/{name}/globe":  globeAct,
	"POST /api/macs/{name}/window": windowAct,
	"GET /api/boot":                bootAct,
	"GET /api/macs/{name}":         watchAct,
	"GET /api/releases":            promoteAct,

	"POST /api/compares/{id}/done":                 doneAct,
	"POST /api/people/{id}/leases/{mac}/end":       endLeaseAct,
	"POST /api/my-macs/{name}/pause":               ownMacAct,
	"POST /api/my-macs/{name}/resume":              ownMacAct,
	"POST /api/my-macs/{name}/limit":               ownMacAct,
	"POST /api/my-macs/{name}/remove-limit":        ownMacAct,
	"POST /api/my-macs/{name}/window":              ownMacAct,
	"POST /api/my-macs/{name}/macos":               ownMacAct,
	"POST /api/my-macs/{name}/leave":               ownMacAct,
	"POST /api/my-macs/{name}/reports/{id}/delete": ownMacAct,
}

// errLeased is the answer to what leaves a Mac under a Lease alone,
// errNoLease to what needs the person's own Lease still, and errNotTheirs to
// what is someone else's to do: the caller has the words for each.
var (
	errLeased    = errors.New("the Mac is under a Lease")
	errNoLease   = errors.New("the person's own Lease on the Mac ended")
	errNotTheirs = errors.New("not this person's to do")
)

// may is why who may not do a on v now, or nil. v is nil when the lab has
// no Mac of the name asked for. The caller does not hold v.mu.
func (s *Server) may(who actor, v *dev, a act) error {
	if heard := s.asked.Load(); heard != nil {
		(*heard)(who, v, a)
	}
	switch a.kind {
	case installedHereAct:
		if d := v.snapshot(); d.IsVolunteer() {
			return refusedOnVolunteers("an Installed run", d.Name)
		}
	case installedAct:
		name := v.snapshot().Name
		switch seen := a.lease; {
		case who.Handle != "" && !s.holdsLease(v, who.Person):
			return refuse(409, "an Installed run on %s needs your own Lease on it, a Maintainer's too: `lab lease %s`", name, name)
		case who.Handle == "" && (seen == nil || seen.Holder != a.holder || s.now().After(seen.Expires)):
			return refuse(409, "%s must be leased by the job's holder (%q) for an installed job", name, a.holder)
		}
	case crashAct:
		if !who.isMaintainer() {
			return refuse(403, "a Crash test is a Maintainer's")
		}
	case sourceOfferAct:
		if !who.isMaintainer() {
			return errNotTheirs
		}
	case updateOfferAct:
		if !who.Admin || who.Blocked {
			return errNotTheirs
		}
	case retryOfferAct:
		if !who.OnMTeam() || (a.job.Spec.Compare != nil || a.job.Spec.Baseline) && !who.isMaintainer() {
			return errNotTheirs
		}
		if v == nil {
			return nil
		}
		v.mu.Lock()
		defer v.mu.Unlock()
		if a.job.Spec.Compare != nil {
			// A Compare takes the Lease itself on a free Mac.
			if l := v.liveLeaseLocked(); l != nil && !leaseIsOf(l, who.Person) {
				return errLeased
			}
			return nil
		}
		if spec := a.job.Spec; spec.InstalledManifest != "" || spec.RecoveryMode != "" || spec.RecoveryTransaction != "" {
			// These ask everyone for their own Lease, Admin too.
			if l := v.liveLeaseLocked(); l == nil || !leaseIsOf(l, who.Person) {
				return errNoLease
			}
		}
		return s.fenceLocked(v, who.Person, jobFence(&a.job.Spec), nil)
	case proveAct:
		if !who.isMaintainer() {
			return refuse(http.StatusForbidden, "a Proving reset is a Maintainer's: it is aimed at a port, not at a Mac")
		}
	case leaseAct:
		found, err := s.mayLease(v, who.Person, a.holder)
		if a.found != nil {
			*a.found = found
		}
		return err
	case renewAct:
		if l := a.lease; l == nil || !leaseIsOf(l, who.Person) {
			return refuse(409, "you hold no Lease on %s to renew", v.snapshot().Name)
		}
	case releaseAct:
		if !s.holdsLease(v, who.Person) {
			return refuse(409, "you hold no Lease on %s to release", v.snapshot().Name)
		}
	case endLeaseAct:
		switch l, p, name := a.lease, who.Person, v.snapshot().Name; {
		case l == nil:
			// A Mac under no Lease has none to end.
		case leaseIsOf(l, p) && (a.holder == "" || l.Holder == a.holder):
		case !a.force && !leaseIsOf(l, p):
			return refuse(409, "%s is leased by %s %s; only %s can release it, or a Maintainer with `lab release %s --force`", name, l.Who(), until(l), orStr(l.Owner(), l.Holder), name)
		case !a.force:
			return refuse(409, "leased by %s, not %s", l.Holder, a.holder)
		case !p.isMaintainer():
			return refuse(403, "only a Maintainer ends another person's Lease")
		default:
			*a.override = true
		}
	case freezeAct:
		return s.mayFreeze(v, who.Person)
	case freezeManifestAct:
		if !who.isMaintainer() && !slices.ContainsFunc(a.macs, func(name string) bool { return s.leasesMac(who.Person, name) }) {
			return refuse(403, "an M team member freezes a Release's manifest under their own Lease on one of its Macs (%s): `lab lease <mac>` first", strings.Join(a.macs, ", "))
		}
	case promoteAct:
		if !who.isMaintainer() {
			return refuse(403, "Promotion stays with Maintainers")
		}
		if v == nil {
			return nil
		}
		if v.snapshot().IsVolunteer() {
			return refusedOnVolunteers("a Promotion", v.snapshot().Name)
		}
		v.mu.Lock()
		defer v.mu.Unlock()
		return s.fenceLocked(v, who.Person, fencePromote, a.unleased)
	case recoveryModeAct:
		// The Maintainer's own Lease by account, as every fence asks; the
		// holder label is checked apart.
		if seen := a.lease; !s.holdsLease(v, who.Person) || seen == nil || seen.Holder != a.holder || seen.Expires.Sub(s.now()) < 30*time.Second {
			return errNoLease
		}
	case compareAct:
		if !who.isMaintainer() {
			return refuse(403, "a Compare is for Maintainers")
		}
	case perfRerunAct:
		if !who.isMaintainer() && !s.holdsLease(v, who.Person) {
			name := v.snapshot().Name
			return refuse(403, "asking for a Performance run is a Maintainer's, or the Lease holder's of %s: `lab lease %s` first", name, name)
		}
	case signInAct:
		if err := s.maySignIn(v, &who.Person); err != nil || v.snapshot().IsVolunteer() {
			// A Volunteer's Mac is its Volunteer's to sign in, with no Lease.
			return err
		}
		v.mu.Lock()
		defer v.mu.Unlock()
		return s.fenceLocked(v, who.Person, fenceSignIn, a.unleased)
	case atMacAct:
		if d := v.snapshot(); !mayAtMac(who.Person, d) {
			return refuse(403, "only %s's Volunteer or a Maintainer says they are at it", d.Name)
		}
	case cancelAct:
		return mayCancel(who.Person, a.job)
	case publishAct:
		return mayPublish(who.Person, a.job)
	case doneAct:
		if !s.mayHands(who.Person, a.job) {
			return errNotTheirs
		}
	case buildAct:
		switch {
		case who.as.team == "":
		case !s.cfg.MTeamBuilds:
			return refuse(403, "%s", teamBuildsClosed)
		case v == nil || !s.holdsLease(v, who.Person):
			return refuse(403, "an M team member builds only for a job on a Mac they lease: name the Mac (--device MAC) while you hold its Lease")
		}
	case uploadForAct:
		switch {
		case who.as.team == "":
		case a.build && !s.cfg.MTeamBuilds:
			return refuse(403, "%s", teamBuildsClosed)
		case v == nil || !s.holdsLease(v, who.Person):
			return refuse(403, "%s", teamUploadsNeed)
		}
	case configAct:
		// The Builder reads a Mac's kernel config whoever holds the Mac.
	case windowOverrideAct:
		if !who.Admin || who.Blocked {
			return errNotTheirs
		}
	case countedAct:
		if !who.isMaintainer() {
			return refuse(http.StatusForbidden, "Only a Maintainer marks a Mac Counted.")
		}
	case jobAct:
		if v == nil {
			return errNotSeen
		}
		var unleased bool
		v.mu.Lock()
		name, devID := v.d.Name, v.d.ID
		err := s.underLock(who, v, a.noting(&unleased))
		v.mu.Unlock()
		if err != nil {
			return err
		}
		// Only one unleased Maintainer first baseline may be in flight at a
		// time on an enrollment (submitLocked holds v.recoveryMu).
		if unleased && who.lab == "" && !who.Admin {
			unfinished, err := s.store.jobs(name, 1000, true)
			if err != nil {
				return err
			}
			for _, existing := range unfinished {
				if existing.DeviceID == devID {
					by := ""
					if existing.Maintainer != "" {
						by = " by @" + existing.Maintainer
					}
					return refuse(409, "%s already has job %s in progress%s", name, existing.ID, by)
				}
			}
		}
		if unleased {
			note(a.unleased)
		}
	default:
		if v == nil {
			return errNotSeen
		}
		v.mu.Lock()
		defer v.mu.Unlock()
		return s.underLock(who, v, a)
	}
	return nil
}

// mayLocked is may for the acts answered from the Mac's own state, asked
// by a caller that holds v.mu.
func (s *Server) mayLocked(who actor, v *dev, a act) error {
	if heard := s.asked.Load(); heard != nil {
		(*heard)(who, v, a)
	}
	return s.underLock(who, v, a)
}

func (s *Server) underLock(who actor, v *dev, a act) error {
	switch a.kind {
	case resetAct, execAct, execHeldAct, execSentAct, agentUpdateAct, scheduleAct:
		if v != nil && v.switchingLocked() {
			return refuse(409, "Wait for the Fleet restart to finish.")
		}
	}
	switch a.kind {
	case execAct:
		if err := s.fenceLocked(v, who.Person, fenceExec, a.unleased); err != nil {
			return err
		}
		if err := s.mayDoLocked(who.as, v, actExec); err != nil {
			return refuse(409, "%v", err)
		}
	case execHeldAct:
		// The request is a session of the person's own Lease, or Admin's
		// on a Mac still free.
		switch l := v.liveLeaseLocked(); {
		case a.mine && l != nil && leaseIsOf(l, who.Person):
		case !a.mine && l == nil && who.Admin && !who.Blocked:
			if err := s.fenceLocked(v, who.Person, fenceExec, a.unleased); err != nil {
				return err
			}
		default:
			return errNoLease
		}
	case execSentAct:
		switch l := v.liveLeaseLocked(); {
		case l != nil && leaseIsOf(l, who.Person) && l.Extended:
			return refuse(409, "%s", extendedOnly(l, v.d.Name, fenceExec.what))
		case l != nil && leaseIsOf(l, who.Person):
		case !a.mine && l == nil && who.Admin && !who.Blocked:
			if err := s.fenceLocked(v, who.Person, fenceExec, nil); err != nil {
				return err
			}
			if err := s.mayDoLocked(who.as, v, actExec); err != nil {
				return refuse(409, "%v", err)
			}
		case !a.mine && l != nil && who.Admin:
			return refuse(409, "%s is leased by %s %s", v.d.Name, l.Who(), until(l))
		default:
			return errNoLease
		}
	case jobAskedAct:
		// The Lease first, then what stays with Maintainers. An Installed
		// run asks a Maintainer for their own Lease by its own rule.
		if who.lab != "" || who.isMaintainer() && a.spec.InstalledManifest != "" {
			return nil
		}
		if err := s.fenceLocked(v, who.Person, jobFence(a.spec), nil); err != nil {
			return err
		}
		if spec := a.spec; spec.RecoveryMode != "" || spec.RecoveryTransaction != "" {
			// Recovery mode asks everyone for their own Lease, Admin too.
			if l := v.liveLeaseLocked(); l == nil || !leaseIsOf(l, who.Person) {
				return refuse(409, "%s on %s needs your own Lease on it, Admin's too: `lab lease %s`", recoveryModeAct, v.d.Name, v.d.Name)
			}
		}
		if who.isMaintainer() {
			return nil
		}
		switch spec := a.spec; {
		case spec.Baseline:
			return refuse(403, "a baseline is a Maintainer's to run")
		case spec.Source != "" && spec.Kernel == "":
			return refuse(403, "building a kernel from source is a Maintainer's until M team builds open: boot a kernel that is already built")
		case spec.RecoveryMode != "" || spec.RecoveryTransaction != "":
			// The policy stays on the Mac past the job and the Lease.
			return refuse(403, "a Mac's recovery policy is a Maintainer's to set: leave recovery_mode out")
		}
	case jobScriptAct:
		return s.mayDoLocked(callerFor(who.Handle), v, actScript(a.why))
	case jobAct:
		if j := a.job; j != nil {
			return s.startsLocked(who, v, j)
		}
		// As it is taken: the fence, for anyone but the lab's own actors.
		// An Installed run and recovery mode ask the person's own Lease,
		// Admin's too.
		if who.lab == "" {
			if err := s.fenceLocked(v, who.Person, jobFence(a.spec), a.unleased); err != nil {
				return err
			}
			if sp := a.spec; sp != nil && (sp.InstalledManifest != "" || sp.RecoveryMode != "" || sp.RecoveryTransaction != "") {
				if l := v.liveLeaseLocked(); l == nil || !leaseIsOf(l, who.Person) {
					what := recoveryModeAct
					if sp.InstalledManifest != "" {
						what = "an Installed run"
					}
					return refuse(409, "%s on %s needs your own Lease on it, Admin's too: `lab lease %s`", what, v.d.Name, v.d.Name)
				}
			}
		}
	case turnAct:
		// Only the lab's own jobs wait for a Lease to end: a person's
		// starts under their own Lease, or not at all (startsLocked).
		if who.lab == "" {
			return nil
		}
		if l := v.liveLeaseLocked(); l != nil && !leaseCovers(l, a.owner) {
			return refuse(409, "%s is leased by %s %s", v.d.Name, l.Who(), until(l))
		}
	case bootAct:
		return s.fenceLocked(v, who.Person, fenceJobs, nil)
	case resetAct:
		if (who.lab == labLadder || who.lab == labIdleReset) && v.macOSGuardedLocked() {
			return refuse(409, "macOS is protected from automatic resets")
		}
		switch who.lab {
		case labLadder:
			// The recovery ladder brings a Mac back whoever holds it.
			return nil
		case labIdleReset:
			if v.liveLeaseLocked() != nil {
				return errLeased
			}
			return nil
		}
		// A Maintainer asks for the Hard reset of a Mac in Needs hands
		// that nobody holds; Admin's goes by the fence, and is told.
		if !a.proving && v.d.State == api.StateNeedsHands && v.liveLeaseLocked() == nil && who.isMaintainer() && !who.Admin && !who.Blocked {
			return nil
		}
		return s.fenceLocked(v, who.Person, fenceReset, a.unleased)
	case watchAct, streamLiveAct:
		// Reading the running job may continue through its extension. Capture
		// and new work still need a renewed Lease.
		if a.webRead && !a.capture && who.OnMTeam() && !who.Blocked {
			if l := v.liveLeaseLocked(); l != nil && l.Extended && leaseIsOf(l, who.Person) {
				return watchWindowLocked(v)
			}
		}
		// A Maintainer watches under their own Lease, Admin also a free
		// Mac; the Mac's own Volunteer goes by Scope, as a Volunteer does,
		// and takes a new screen only under their own Lease.
		if who.isMaintainer() && (a.capture || !(v.d.IsVolunteer() && v.d.VolunteerID == who.AccountID)) {
			if err := s.fenceLocked(v, who.Person, fenceWatch, a.unleased); err != nil {
				return err
			}
		}
		c := who.as
		if !a.capture {
			c = asItsVolunteerLocked(who, v)
		}
		if a.kind == streamLiveAct && who.as.team == "" && !who.isMaintainer() {
			// The stream carries them to everyone else Scope shows the Mac.
			return nil
		}
		return s.mayDoLocked(c, v, actWatch)
	case screensAct:
		if c := asItsVolunteerLocked(who, v); c.team != "" {
			return s.mayDoLocked(c, v, actWatch)
		}
	case scheduleAct:
		if v.liveLeaseLocked() != nil {
			return errLeased
		}
	case agentUpdateAct:
		// By a person, Admin's alone: always without a Lease.
		if who.lab == "" && (!who.Admin || who.Blocked) {
			return refuse(403, "@%s is a Maintainer: only an Admin runs lab agent-update", who.Handle)
		}
		if l := v.liveLeaseLocked(); l != nil {
			return refuse(409, "%s is not idle: %s holds a Lease on it until %s. lab agent-update waits for no job and no Lease", v.d.Name, l.Who(), l.Expires.Format(time.TimeOnly))
		}
		if who.lab == "" {
			note(a.unleased)
		}
	case recoverySetAct:
		if err := s.mayDoLocked(who.as, v, actRecovery); err != nil {
			return refuse(409, "%v", err)
		}
	case agentUploadAct:
		return s.mayDoLocked(who.as, v, actUpload)
	case fleetBootAct:
		if v.forgotten || v.d.State == api.StateLeft || v.d.IsVolunteer() || who.Blocked || !who.isMaintainer() || who.AccountID == 0 {
			return refuse(403, "Only a Maintainer can switch a Lab-owned Mac.")
		}
		if l := v.liveLeaseLocked(); l == nil || l.Extended || l.AccountID != who.AccountID {
			return refuse(409, "Hold your own current Lease to restart this Mac.")
		}
	case globeAct:
		if v.forgotten || v.d.State == api.StateLeft || v.d.ID != a.enrollment || a.enrollment == "" || who.Blocked || who.AccountID == 0 {
			return errNotTheirs
		}
		if v.d.IsVolunteer() {
			if who.AccountID != v.d.VolunteerID {
				return errNotTheirs
			}
		} else if !who.isMaintainer() {
			return errNotTheirs
		}
	case ownMacAct:
		if v.forgotten || v.d.State == api.StateLeft || !v.d.IsVolunteer() || who.Blocked || who.AccountID == 0 || v.d.VolunteerID != who.AccountID {
			return refuse(http.StatusNotFound, "No Mac of yours has that name.")
		}
	case windowAct:
		// A stale form cannot change a Mac that took the name since.
		switch notTheirs := refuse(http.StatusNotFound, "No Mac of yours has that name."); {
		case v.forgotten || v.d.State == api.StateLeft || !v.d.IsVolunteer() || who.Blocked || who.AccountID == 0:
			return notTheirs
		case a.enrollment != "" && v.d.ID != a.enrollment:
			return refuse(http.StatusConflict, "This Mac's enrollment changed; reload the page and try again.")
		case a.asAdmin && !who.Admin:
			return notTheirs
		case a.asAdmin || v.d.VolunteerID != who.AccountID && who.Admin:
			*a.override = true
		case v.d.VolunteerID != who.AccountID:
			return notTheirs
		}
	default:
		// An act with no rule is nobody's to do: TestEveryActHasARule.
		return fmt.Errorf("labd has no rule for %s", a.kind)
	}
	return nil
}

// note says, where a caller asked (noting), that the person acts without a Lease.
func note(unleased *bool) {
	if unleased != nil {
		*unleased = true
	}
}

// ---- what is done without a Lease is seen ----

// withoutALease tells the Lab group and labd's log of an act a person took on
// mac without a Lease; did says it, with the Mac: "ran lab exec on m1-pro".
func (s *Server) withoutALease(who actor, mac, did string) {
	s.log.Printf("%s: @%s %s without a Lease", mac, who.Handle, did)
	s.labGroup.WithoutALease(who.Handle, did)
}

// watchedMacs is when each Admin last watched a Mac without a Lease, by
// account and Mac.
type watchedMacs struct {
	mu sync.Mutex
	at map[string]time.Time
}

// forget ends every Admin's watch of mac: a Lease taken on it comes between
// one watch and the next, which is told again.
func (w *watchedMacs) forget(mac string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for key := range w.at {
		if strings.HasSuffix(key, " "+mac) {
			delete(w.at, key)
		}
	}
}

// watchedWithoutALease tells the Lab group that Admin watches mac without
// a Lease, as a screenshot, the journal or the stream's live views: once as
// the watch begins, and not again while that Admin watched that Mac within
// the hour.
func (s *Server) watchedWithoutALease(who actor, mac string) {
	key, now := strconv.FormatInt(who.AccountID, 10)+" "+mac, s.now()
	s.watched.mu.Lock()
	last, seen := s.watched.at[key]
	if s.watched.at == nil {
		s.watched.at = map[string]time.Time{}
	}
	s.watched.at[key] = now
	s.watched.mu.Unlock()
	if !seen || now.Sub(last) >= time.Hour {
		s.withoutALease(who, mac, "is watching "+mac)
	}
}

// holdForPromotion asks the Lease for who's Promotion of v once more and,
// let, holds the Mac for it until release: no Lease is taken on it and no
// job given it meanwhile. still asks again, under v.mu, as the Mac is handed
// the known-good to record.
func (s *Server) holdForPromotion(who actor, v *dev) (still func() error, release func(), err error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := s.fenceLocked(v, who.Person, fencePromote, nil); err != nil {
		return nil, nil, err
	}
	if v.promoting {
		return nil, nil, refuse(409, "a Promotion of %s is under way", v.d.Name)
	}
	v.promoting = true
	still = func() error {
		if err := s.fenceLocked(v, who.Person, fencePromote, nil); err != nil {
			return errNotSent{refuse(409, "%v, so the Promotion was not sent to %s", err, v.d.Name)}
		}
		return nil
	}
	release = func() {
		v.mu.Lock()
		v.promoting = false
		v.bump()
		v.mu.Unlock()
	}
	return still, release, nil
}

// asItsVolunteerLocked is who as Scope has them watch v: an M team member
// who lends it, without their own Lease on it, as its Volunteer, in its
// Availability window and while something holds it, as any Volunteer.
// Caller holds v.mu.
func asItsVolunteerLocked(who actor, v *dev) caller {
	c := who.as
	if c.team == "" || !v.d.IsVolunteer() || v.d.VolunteerID != c.account {
		return c
	}
	if l := v.liveLeaseLocked(); l != nil && leaseIsOf(l, who.Person) {
		return c
	}
	return caller{login: c.team, account: c.account}
}

// startsLocked is the rule of a job's start, the same as when it was
// taken: the lab's own job starts; a person's under their own Lease, Admin's
// also on a free Mac, and a Maintainer's plain first baseline on a free
// Lab-owned Mac that still has none. Any other is cancelled, never held for
// a Lease (ADR 0008). Caller holds v.mu.
func (s *Server) startsLocked(who actor, v *dev, j *api.Job) error {
	if who.lab != "" {
		return nil
	}
	name := j.Spec.Device
	firstBaseline := isPlainBaseline(&j.Spec) && !v.d.IsVolunteer() && v.d.KnownGood == ""
	switch l := v.liveLeaseLocked(); {
	case l != nil && leaseIsOf(l, who.Person) && l.Extended:
		return refuse(409, "%s, and submit the job again", extendedOnly(l, name, fenceJobs.what))
	case l != nil && leaseIsOf(l, who.Person),
		l == nil && !who.Blocked && j.WithoutLease && (who.Admin || (who.isMaintainer() && firstBaseline)):
		return nil
	case who.OnMTeam():
		return refuse(409, "@%s holds no Lease on %s: take one (`lab lease %s`) and submit the job again", j.Maintainer, name, name)
	}
	return errors.New("@" + j.Maintainer + " holds no Lease on " + name + " any more")
}

// ---- what a Lease fences ----

// fenced is something a person does on a Mac only under their own Lease,
// and Admin also on a free Mac: its name in a refusal, and the status of a
// refusal for want of the Lease, as its routes answered before. baseline is
// true only for a plain baseline job (isPlainBaseline).
type fenced struct {
	what          string
	code          int
	baseline      bool
	extraBaseline bool
}

var (
	fenceJobs             = fenced{what: "jobs", code: http.StatusForbidden}
	fenceBaseline         = fenced{what: "jobs", code: http.StatusForbidden, baseline: true}
	fenceNonPlainBaseline = fenced{what: "jobs", code: http.StatusForbidden, extraBaseline: true}
	fenceReset            = fenced{what: "a reset", code: http.StatusForbidden}
	fenceExec             = fenced{what: "lab exec", code: http.StatusConflict}
	fenceWatch            = fenced{what: "its screen or live journal", code: http.StatusConflict}
	fencePromote          = fenced{what: "a Promotion", code: http.StatusForbidden}
	fenceSignIn           = fenced{what: "lab sign-in", code: http.StatusForbidden}
)

// isPlainBaseline reports whether spec is a plain baseline job and nothing
// else. It fails closed by zeroing only the allowed fields on copies of
// JobSpec and TestSpec and requiring the rest to be zero, so any field added
// to either struct later is refused without a Lease until classified here.
func isPlainBaseline(spec *api.JobSpec) bool {
	if spec == nil || !spec.Baseline {
		return false
	}
	for _, t := range spec.Tests {
		if !isPlainBaselineTest(t) {
			return false
		}
	}
	rest := *spec
	rest.Device = ""
	rest.Holder = ""
	rest.Baseline = false
	rest.BootTimeoutSec = 0
	rest.Tests = nil
	return reflect.ValueOf(rest).IsZero()
}

func isPlainBaselineTest(t api.TestSpec) bool {
	if t.Builtin != omtTest {
		return false
	}
	rest := t
	rest.Name = ""
	rest.Builtin = ""
	rest.TimeoutSec = 0
	rest.GUI = false
	rest.SkipOnScreen = false
	return reflect.ValueOf(rest).IsZero()
}

func jobFence(spec *api.JobSpec) fenced {
	if isPlainBaseline(spec) {
		return fenceBaseline
	}
	if spec != nil && spec.Baseline {
		return fenceNonPlainBaseline
	}
	return fenceJobs
}

// needsLease is a refusal for want of the person's own Lease on the Mac, or
// because another person holds it: a page answers it with the Lease.
type needsLease struct{ error }

func (n needsLease) Unwrap() error { return n.error }

// fenceLocked is why p may not do f on v now, or nil. A person does it
// under their own Lease, a Maintainer too; Admin also on a free Mac, inside
// a Volunteer's Mac's Availability window, which unleased then says. Under
// another person's Lease nobody does it but its holder. A Lease extended
// for its running job passes nothing new, its holder's either. A Mac with
// no baseline takes no Lease: any Maintainer may run the first baseline of
// a Lab-owned Mac without one (recorded in unleased), while the lab runs a
// Volunteer's Mac's own. Caller holds v.mu.
func (s *Server) fenceLocked(v *dev, p Person, f fenced, unleased *bool) error {
	if v.switchingLocked() {
		return refuse(409, "Wait for the Fleet restart to finish.")
	}
	if !p.OnMTeam() {
		return refuse(403, "%s on a Mac is for the M team and Maintainers", f.what)
	}
	l, name := v.liveLeaseLocked(), v.d.Name
	firstBaseline := f.baseline && v.d.KnownGood == "" && !v.d.IsVolunteer()
	switch {
	case l != nil && leaseIsOf(l, p):
		if l.Extended {
			return refuse(409, "%s", extendedOnly(l, name, f.what))
		}
		return nil
	case !p.isMaintainer():
		return needsLease{refuse(403, "@%s needs their own Lease on %s for %s: `lab lease %s`%s", p.Handle, name, f.what, name, leasedBy(l))}
	case l != nil:
		return needsLease{refuse(409, "%s is leased by %s %s; its holder does that, or a Maintainer ends the Lease first (`lab release %s --force`)", name, l.Who(), until(l), name)}
	case p.Admin && v.d.IsVolunteer() && v.openUntilLocked().IsZero():
		return refuse(409, "%s's Availability window is closed: Admin acts on a Volunteer's Mac only inside it", name)
	case (p.Admin || firstBaseline) && v.termsWait:
		return refuse(409, "%s", termsWaitingLine(name))
	case p.Admin || firstBaseline:
		note(unleased)
		return nil
	case v.d.KnownGood == "" && v.d.IsVolunteer():
		return refuse(f.code, "%s has not passed its baseline yet, so it takes no Lease: the lab runs its first baseline", name)
	case v.d.KnownGood == "" && f.extraBaseline:
		return refuse(f.code, "%s has not passed its baseline yet, so it takes no Lease: run its first baseline first, without extra flags or overrides (`lab baseline %s`)", name, name)
	case v.d.KnownGood == "":
		return refuse(f.code, "%s has not passed its baseline yet, so it takes no Lease: run its first baseline first (`lab baseline %s`)", name, name)
	case f == fenceExec:
		return needsLease{refuse(409, "lab exec needs your own Lease on %s, a Maintainer's too: `lab lease %s`", name, name)}
	}
	return needsLease{refuse(f.code, "@%s needs their own Lease on %s for %s: `lab lease %s`", p.Handle, name, f.what, name)}
}

func (s *Server) offersOn(who actor, v *dev, d DeviceView, mine bool) (macActsShown, bool) {
	var a macActsShown
	if !who.OnMTeam() {
		return a, false
	}
	words := func(err error) *string {
		why := ""
		if err != nil {
			why = err.Error()
		}
		return &why
	}
	a.Run = words(s.may(who, v, toAskJob(&api.JobSpec{Device: d.Name})))
	a.Boot = words(s.may(who, v, toBoot))
	a.Performance = words(s.may(who, v, toRerunPerf))
	if who.isMaintainer() {
		a.Handle = words(nil)
		a.Compare = words(s.may(who, v, toCompare))
		if d.Lease != nil && !mine {
			var forced bool
			a.End = words(s.may(who, v, toEndLease(d.Lease, "", true, &forced)))
		}
	}
	if d.Cable != nil && !d.IsVolunteer() {
		a.Reset = words(s.hardResetRefusal(v, who, nil))
		if d.Cable.Port == "" && s.may(who, v, toProve) == nil {
			a.Prove = words(s.may(who, v, toProvingReset))
		}
	}
	return a, who.isMaintainer()
}

// A Lease fence hides even the kept capture on Live. A temporary
// refusal for another reason may still show that named capture.
func watchFenced(who actor, watch error) bool {
	var fenced needsLease
	return watch != nil && (who.as.team != "" || errors.As(watch, &fenced))
}
