package server

// Web passes. The lab's web calls labd on the web's socket, and for a
// signed-in person it sends a Web pass with each call (internal/webpass;
// ADR 0007; the plan's "Who a person is, and what they may do"). labd
// checks it before anything else and then treats the caller as that
// person, exactly as their browser session is treated: roles, Leases,
// Blocked and every rule, through may like anyone.
//
// A pass is taken only on the web's socket: on the tunnel's socket and at
// the loopback port its header means nothing. It is good when it is signed
// by a key in the web's key file (Config.WebPassKeys) in the exact form
// webpass reads, was made after labd started and less than a minute ago,
// has not been used before, and names this request's method and target as
// sent, its query included. Its person must be known to the lab, not
// Blocked, and in a session that still counts (sessionCounts). The web's own
// pass, which names no person, is taken under webItselfPrefix alone, for
// the web's own calls (websessions.go).
//
// Its times are judged on the wall clock, the one the web signs by, not on
// labd's own (which a test may run fast). A pass's id is kept in memory
// until it expires: one made before labd started is refused anyway.
//
// A refusal says which of three things the web can do about it, in
// X-Lab-Pass-Refused: "pass" (this pass was not taken: a new one may be),
// "session" (the session has ended: the person signs in again) or
// "blocked" (the person is Blocked). Why a pass was not taken goes to
// labd's log alone, never to the caller.

import (
	"context"
	"crypto/ed25519"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/omacom/omarchy-maclab/internal/webpass"
)

// passRefusedHeader names, on a refused pass, what the web can do about it.
const passRefusedHeader = "X-Lab-Pass-Refused"

// webPasses is labd's side of the Web pass: the web's keys, read from their
// file at start and again whenever it changes, and the ids of the passes
// already used.
type webPasses struct {
	path    string
	log     *log.Logger
	started time.Time // the wall clock when labd started

	mu     sync.Mutex
	read   bool
	seen   keyFileSeen
	keys   []ed25519.PublicKey
	used   map[string]time.Time // a pass's id, until it expires
	pruned time.Time
	// sessions are the locks of the web's sessions with a write or an end
	// on its way (sessionLock).
	sessions map[string]*sessionLock
	// ending are the sessions whose end is under way (endWebSession).
	ending map[string]int

	// hook, which only a test sets, hears a write under a pass before it
	// waits for its session's lock ("before-lock") and once it is served, the
	// lock still held ("served"), any request under a person's pass once
	// its session was judged ("checked"), a Lease before it is judged
	// ("lease") and once its credential was asked again ("rechecked").
	hook atomic.Pointer[func(stage string)]
}

// keyFileSeen is what the key file was when it was last read: a change to
// any of it reads the file again.
type keyFileSeen struct {
	there      bool
	mode       fs.FileMode
	size       int64
	mod        time.Time
	ino, owner uint64
}

func newWebPasses(path string, logger *log.Logger, started time.Time) *webPasses {
	w := &webPasses{path: path, log: logger, started: started, used: map[string]time.Time{}}
	if path != "" {
		w.current()
	}
	return w
}

// current is the web's keys as the file has them now; none without one.
func (w *webPasses) current() []ed25519.PublicKey {
	if w.path == "" {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	st, err := os.Lstat(w.path)
	var now keyFileSeen
	if err == nil {
		now = keyFileSeen{there: true, mode: st.Mode(), size: st.Size(), mod: st.ModTime()}
		if sys, ok := st.Sys().(*syscall.Stat_t); ok {
			now.ino, now.owner = uint64(sys.Ino), uint64(sys.Uid)
		}
	}
	if w.read && now == w.seen {
		return w.keys
	}
	w.read, w.seen = true, now
	keys, why := readWebKeys(w.path, now, err)
	w.keys = keys
	if keys != nil {
		w.log.Printf("Web passes: %d key(s) of the web's in %s", len(keys), w.path)
	} else {
		w.log.Printf("Web passes: none is taken: %s", why)
	}
	return w.keys
}

// readWebKeys reads the key file: a regular file of the account labd runs
// as, which no other account may write.
func readWebKeys(path string, seen keyFileSeen, statErr error) ([]ed25519.PublicKey, string) {
	switch {
	case errors.Is(statErr, fs.ErrNotExist):
		return nil, "no key file at " + path
	case statErr != nil:
		return nil, statErr.Error()
	case !seen.mode.IsRegular():
		return nil, path + " is not a plain file"
	case seen.owner != uint64(os.Getuid()):
		return nil, path + " is not the account labd runs as's"
	case seen.mode.Perm()&0o022 != 0:
		return nil, path + " can be written by other accounts: chmod 600 it"
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err.Error()
	}
	keys, err := webpass.ParsePublicKeys(b)
	if err != nil {
		return nil, fmt.Sprintf("%s: %v", path, err)
	}
	return keys, ""
}

// use reports whether the pass with this id was not used before, and from
// now on it has been, until it expires.
func (w *webPasses) use(id string, expires, now time.Time) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if now.Sub(w.pruned) > 10*time.Second {
		for k, exp := range w.used {
			if !now.Before(exp) {
				delete(w.used, k)
			}
		}
		w.pruned = now
	}
	if _, used := w.used[id]; used {
		return false
	}
	w.used[id] = expires
	return true
}

// webSession is the web's session a pass names.
type webSession struct {
	id    string
	began time.Time
	// writes is whether the request under it writes: a write holds the
	// session's lock (sessionLock), and its person's signing out of the
	// session is kept only once it is done.
	writes bool
}

// webSessionConnKey names the open requests of one session of the web's
// that write nothing, webWriteConnKey its writes: the session's end ends
// both at once.
func webSessionConnKey(id string) string { return "web-session:" + id }
func webWriteConnKey(id string) string   { return "web-session-write:" + id }

// connKey is the name the request under ws is open under.
func (ws *webSession) connKey() string {
	if ws.writes {
		return webWriteConnKey(ws.id)
	}
	return webSessionConnKey(ws.id)
}

// passWork is the work a write under a pass goes on with once its request
// is answered or cut (held): the write's session lock is held until it ends.
type passWork struct{ sync.WaitGroup }

type passWorkKey struct{}

// passWorkOf is the passWork of r's write under a pass, nil for any other.
func passWorkOf(r *http.Request) *passWork {
	pw, _ := r.Context().Value(passWorkKey{}).(*passWork)
	return pw
}

type passRefusal string

const (
	passNotTaken  passRefusal = "pass"
	passSessionUp passRefusal = "session"
	passBlocked   passRefusal = "blocked"
)

// refusePass answers a pass labd does not take, in the form the web can act
// on; why is for labd's log alone.
//
// A refused pass is counted against the browser's address as any refused
// credential is (refused.go), and past the limit answered 429. A Blocked
// person's is not, as a Blocked person's Lab token is not.
func (s *Server) refusePass(w http.ResponseWriter, r *http.Request, what passRefusal, why string) {
	s.log.Printf("Web pass refused for %s %s: %s", r.Method, secretFreePath(r.URL.Path), why)
	if what != passBlocked && s.tooManyRefused(w, r) {
		return
	}
	w.Header().Set(passRefusedHeader, string(what))
	switch what {
	case passBlocked:
		httpErr(w, http.StatusForbidden, "%s", blockedSentence)
	case passSessionUp:
		answerCounted(w, http.StatusUnauthorized, "refused: the session has ended: sign in again")
	default:
		answerCounted(w, http.StatusUnauthorized, "refused: labd did not take the Web pass")
	}
}

// personUnread is a person labd could not read for a reason other than
// not knowing them: neither the pass nor the session is at fault.
const personUnread = "labd could not read the person the Web pass names: try again"

// passRequest finds the person r's Web pass names and passes them on, as
// browserSession does a browser's (see signedInOf), or marks the web's own
// call. It is for the web's socket: there labd reads no browser's cookie,
// and a call with no pass is a signed-out viewer's, or a Lab token's.
// Otherwise it answers w and reports false. done is called once r has been
// served: a write under a pass holds its session's lock until then, so that
// the session cannot be reported ended in the middle of it.
func (s *Server) passRequest(w http.ResponseWriter, r *http.Request) (_ *http.Request, done func(), _ bool) {
	done = func() {}
	values := r.Header.Values(webpass.Header)
	switch {
	case len(values) == 0:
		return r, done, true
	case len(values) > 1:
		s.refusePass(w, r, passNotTaken, "more than one pass")
		return r, done, false
	case r.Header.Get("Authorization") != "":
		s.refusePass(w, r, passNotTaken, "a pass and another credential on one call")
		return r, done, false
	}
	p, err := webpass.Parse(values[0], s.passes.current())
	if err == nil {
		err = p.Check(time.Now(), s.passes.started)
	}
	if err == nil && (p.Method != r.Method || p.Path != r.RequestURI) {
		err = errors.New("it is for another request")
	}
	if err == nil && p.Own && !strings.HasPrefix(r.URL.Path, webItselfPrefix) {
		err = errors.New("the web's own pass, for a call that is not the web's own")
	}
	if err == nil && !s.passes.use(p.ID, p.Expires, time.Now()) {
		err = errors.New("it was used before")
	}
	if err != nil {
		s.refusePass(w, r, passNotTaken, err.Error())
		return r, done, false
	}
	if p.Own {
		noteCaller(r, "web")
		return r.WithContext(context.WithValue(r.Context(), webItselfKey{}, true)), done, true
	}
	ws := webSession{id: p.Session, began: p.SessionBegan, writes: true}
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		ws.writes = false
	}
	// The request is open under the names that end it before its session
	// is judged: a cut that lands after the judging ends it.
	ctx, cancel := context.WithCancel(r.Context())
	r = r.WithContext(ctx)
	done = s.conns.add(cancel, accountConnKey(p.Account), browsersConnKey(p.Account), ws.connKey())
	hook := s.passes.hook.Load()
	if hook != nil {
		defer func() { (*hook)("checked") }()
	}
	if ws.writes && hook != nil {
		(*hook)("before-lock")
	}
	if s.passes.isEnding(ws.id) {
		s.refusePass(w, r, passSessionUp, fmt.Sprintf("account %d's session is ending", p.Account))
		done()
		return r, func() {}, false
	}
	if ws.writes {
		// The whole of the write is done under its session's lock, the
		// work it goes on with in the background (held) too: the
		// session's end is kept only under it, so whatever the write
		// saves is before the end or refused after it, on every route.
		l := s.passes.sessionLock(ws.id)
		l.RLock()
		work := new(passWork)
		r = r.WithContext(context.WithValue(r.Context(), passWorkKey{}, work))
		closed := done
		done = func() {
			if hook != nil {
				(*hook)("served")
			}
			go func() {
				work.Wait()
				l.RUnlock()
				s.passes.sessionUnlock(ws.id, l)
				closed()
			}()
		}
	}
	person, err := s.person(p.Account)
	var counts bool
	if err == nil && !person.Blocked {
		counts, err = s.sessionCounts(person, ws)
	}
	switch {
	case errors.Is(err, sql.ErrNoRows):
		s.refusePass(w, r, passSessionUp, fmt.Sprintf("account %d is no person the lab knows", p.Account))
	case err != nil:
		s.log.Printf("Web pass of account %d: %v", p.Account, err)
		httpErr(w, http.StatusServiceUnavailable, "%s", personUnread)
	case person.Blocked:
		s.refusePass(w, r, passBlocked, "@"+person.Handle+" is Blocked")
	case !counts:
		s.refusePass(w, r, passSessionUp, fmt.Sprintf("account %d's session no longer counts", p.Account))
	}
	if err != nil || person.Blocked || !counts {
		done()
		return r, func() {}, false
	}
	si := &signedIn{Person: person, hash: webSessionConnKey(ws.id), web: &ws}
	noteCaller(r, "person:"+person.Handle)
	noteSession(r, ws.id)
	if ws.writes {
		r = withLive(r, func() *bodyCut { return s.passCut(si) })
	}
	return r.WithContext(withPerson(r.Context(), si)), done, true
}

// passCut is nil while the person si's pass let in is as they were, in a
// session that counts and is not ending; otherwise it is why not.
func (s *Server) passCut(si *signedIn) *bodyCut {
	p, err := s.person(si.AccountID)
	counts := false
	if err == nil {
		counts, err = s.sessionCounts(p, *si.web)
	}
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return &bodyCut{http.StatusUnauthorized, "refused: the session has ended, and what it sent was not done", passSessionUp}
	case err != nil:
		return &bodyCut{http.StatusServiceUnavailable, personUnread + ", and what it sent was not done", ""}
	case p.Blocked:
		return &bodyCut{http.StatusForbidden, blockedSentence, passBlocked}
	case !counts || s.passes.isEnding(si.web.id):
		return &bodyCut{http.StatusUnauthorized, "refused: the session has ended, and what it sent was not done", passSessionUp}
	case p.Role() != si.Role():
		return roleCut(p)
	}
	return nil
}

// answerPassCut answers a write under a Web pass that found, as it came to
// be done, its session cut or ended, its person Blocked or their role
// changed: nothing was done, and the web is told which, as for a body cut
// on its way. why is the write's own refusal, for a person who is as they
// were again by the time it is answered.
func (s *Server) answerPassCut(w http.ResponseWriter, r *http.Request, si *signedIn, why *bodyCut) {
	cut := s.passCut(si)
	if cut == nil {
		cut = why
	}
	if cut.pass != "" {
		w.Header().Set(passRefusedHeader, string(cut.pass))
	}
	s.refuse(w, r, cut.code, "%s", cut.why)
}

// passSessionEnded is a write under a Web pass refused as its session
// ended, answered so (answerPassCut).
var passSessionEnded = &bodyCut{http.StatusUnauthorized, "refused: the session has ended, and what it sent was not done", passSessionUp}
