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
// Blocked, and in a session that still counts (sessionCounts).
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
	"crypto/ed25519"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"sync"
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
}

// webSessionConnKey names the open requests of one session of the web's,
// so that a cut of that session ends them.
func webSessionConnKey(id string) string { return "web-session:" + id }

// sessionCounts reports whether the web's session still counts for p.
// Ticket 131 brings the cuts (Block, End all access, "Sign out everywhere"
// and Forgotten set a time before which no session counts) and the
// sessions the web reports ended; until then every session of a person the
// lab knows, who is not Blocked, counts.
func (s *Server) sessionCounts(p Person, ws webSession) bool { return true }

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
// browserSession does a browser's (see signedInOf). It is for the web's
// socket: there labd reads no browser's cookie, and a call with no pass is
// a signed-out viewer's, or a Lab token's. Otherwise it answers w and
// reports false.
func (s *Server) passRequest(w http.ResponseWriter, r *http.Request) (*http.Request, bool) {
	values := r.Header.Values(webpass.Header)
	switch {
	case len(values) == 0:
		return r, true
	case len(values) > 1:
		s.refusePass(w, r, passNotTaken, "more than one pass")
		return r, false
	case r.Header.Get("Authorization") != "":
		s.refusePass(w, r, passNotTaken, "a pass and another credential on one call")
		return r, false
	}
	p, err := webpass.Parse(values[0], s.passes.current())
	if err == nil {
		err = p.Check(time.Now(), s.passes.started)
	}
	if err == nil && (p.Method != r.Method || p.Path != r.RequestURI) {
		err = errors.New("it is for another request")
	}
	if err == nil && !s.passes.use(p.ID, p.Expires, time.Now()) {
		err = errors.New("it was used before")
	}
	if err != nil {
		s.refusePass(w, r, passNotTaken, err.Error())
		return r, false
	}
	ws := webSession{id: p.Session, began: p.SessionBegan}
	person, err := s.person(p.Account)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		s.refusePass(w, r, passSessionUp, fmt.Sprintf("account %d is no person the lab knows", p.Account))
		return r, false
	case err != nil:
		s.log.Printf("Web pass of account %d: %v", p.Account, err)
		httpErr(w, http.StatusServiceUnavailable, "%s", personUnread)
		return r, false
	case person.Blocked:
		s.refusePass(w, r, passBlocked, "@"+person.Handle+" is Blocked")
		return r, false
	case !s.sessionCounts(person, ws):
		s.refusePass(w, r, passSessionUp, "@"+person.Handle+"'s session no longer counts")
		return r, false
	}
	// hash names no browser session: what checks that the asking browser
	// session still exists (a Lab token made, a Join command stored, a
	// request to lend approved) refuses it until ticket 133 has those take
	// it from the pass's session.
	si := &signedIn{Person: person, hash: webSessionConnKey(ws.id), web: &ws}
	noteCaller(r, "person:"+person.Handle)
	noteSession(r, ws.id)
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
	default:
		if r.Body != nil && r.Body != http.NoBody {
			r.Body = &liveBody{ReadCloser: r.Body, live: func() *bodyCut { return s.passCut(si) }}
		}
	}
	return r.WithContext(withPerson(r.Context(), si)), true
}

// passCut is nil while the person si's pass let in is as they were, in a
// session that counts; otherwise it is why not.
func (s *Server) passCut(si *signedIn) *bodyCut {
	p, err := s.person(si.AccountID)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return &bodyCut{http.StatusUnauthorized, "refused: the session has ended, and what it sent was not done", passSessionUp}
	case err != nil:
		return &bodyCut{http.StatusServiceUnavailable, personUnread + ", and what it sent was not done", ""}
	case p.Blocked:
		return &bodyCut{http.StatusForbidden, blockedSentence, passBlocked}
	case !s.sessionCounts(p, *si.web):
		return &bodyCut{http.StatusUnauthorized, "refused: the session has ended, and what it sent was not done", passSessionUp}
	case p.Role() != si.Role():
		return roleCut(p)
	}
	return nil
}
