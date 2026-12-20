package server

// The web's sessions (ADR 0007; the plan's "Who a person is, and what they
// may do"). The web keeps its sessions in its own store, which is not backed
// up; labd stays the judge of whether one still counts, without keeping
// them:
//
//   - Sign-in. Before it makes a session the web tells labd who signed in,
//     under its own pass (POST /api/web/sign-in). labd makes or updates the
//     person as its own GitHub sign-in does, and refuses a Blocked account.
//   - Cuts. Per person labd keeps the time before which no session of the
//     web's counts (people.sessions_from): the person's record being made,
//     a Block, End all access, "Sign out everywhere" and a forgetting each
//     move it on, and a pass whose session began before it is refused, with
//     the web stopped or not. Each of those ends the person's open requests
//     as before.
//   - The cut list (web_cuts). Each cut is listed for the web, which asks
//     for the list when it starts and twice a minute (GET /api/web/cuts),
//     deletes the sessions begun before the cut's time (for a forgetting,
//     the account made before it, whole) and acknowledges it (DELETE
//     /api/web/cuts/{id}), which drops it. The answer to a sign-in carries
//     the person's cuts not acknowledged yet, which the web applies before
//     it makes the new session: a cut reaches only what is older than it,
//     so a late one never touches a newer account or session.
//   - One session ended. A person signing out of one session, the web says
//     so first (POST /api/web/sessions/ended). labd keeps the session's id
//     while a pass could name it and ends its open requests; a pass that
//     names it is refused. Each write under a pass is done whole under its
//     session's lock, and the end is kept only under it (sessionLock):
//     whichever comes first stands.
//
// A cut is listed only for an account the web has signed in (people.web_signed_in):
// with no web, nobody would acknowledge one, and a forgetting's cut would
// name the person for good. Times are the wall clock's, the one the web's
// store and its passes keep, in whole milliseconds, as that store has them.
// A cut's time is the millisecond after it: a session begun in the same
// millisecond, which the store cannot tell from one begun before, is cut;
// a sign-in is answered only once that millisecond has come, so that what
// the web makes after it is never older than a cut.

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/omacom/omarchy-maclab/internal/webpass"
)

// webItselfPrefix is where the web's own calls are: its own pass is taken
// there alone, and nothing else is.
const webItselfPrefix = "/api/web/"

// webSessionLife is the longest a session of the web's lives unused: an
// ended one's id is kept that long, and a pass's minute more.
const webSessionLife = 30 * 24 * time.Hour

// webCutLate is how long a cut may wait for the web before the mini's check
// says so.
const webCutLate = 24 * time.Hour

// webItselfKey marks a request the web made under its own pass.
type webItselfKey struct{}

func webItselfAsks(r *http.Request) bool {
	asks, _ := r.Context().Value(webItselfKey{}).(bool)
	return asks
}

// webItselfOnly admits only the web's own call: its own pass, on its
// socket (passRequest).
func (s *Server) webItselfOnly(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !webItselfAsks(r) {
			httpErr(w, http.StatusForbidden, "refused: only the lab's web calls this, with its own pass, on its socket")
			return
		}
		h(w, r)
	}
}

// wallMillis is the wall clock now, in whole milliseconds.
func wallMillis() time.Time { return time.Now().UTC().Truncate(time.Millisecond) }

// cutMillis is the time a cut made now is at: the next whole millisecond.
func cutMillis() time.Time { return wallMillis().Add(time.Millisecond) }

// ---- cuts ----

// webCut is a cut as the web reads it: the account's sessions begun before
// At are deleted, and with Erase the account itself, if it was made before
// At.
type webCut struct {
	ID      int64     `json:"id"`
	Account int64     `json:"account"`
	At      time.Time `json:"at"`
	Erase   bool      `json:"erase"`
}

// webCuts is the cut list.
type webCuts struct {
	Cuts []webCut `json:"cuts"`
}

// cutWebSessions, in tx, makes the person's sessions begun before now count
// no more, and lists the cut for the web if it has signed the account in. A
// later cut makes the person's earlier ones needless: one of sessions those
// of sessions, and an erasing (erase, a forgetting) every one; it stands in
// the list as listed when the first of them was, so that a cut the web
// leaves is late however often it is made again.
func (st *store) cutWebSessions(tx *sql.Tx, accountID int64, erase bool) error {
	listed := wallMillis().UnixMicro()
	at := cutMillis().UnixMicro()
	if _, err := tx.Exec(`UPDATE people SET sessions_from = max(coalesce(sessions_from, 0), ?) WHERE account_id = ?`, at, accountID); err != nil {
		return err
	}
	var signedIn bool
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM people WHERE account_id = ? AND web_signed_in)`, accountID).Scan(&signedIn); err != nil || !signedIn {
		return err
	}
	const replaced = `FROM web_cuts WHERE account_id = ? AND at <= ? AND (? OR erase = 0)`
	if err := tx.QueryRow(`SELECT coalesce(min(min(listed), ?), ?) `+replaced, listed, listed, accountID, at, erase).Scan(&listed); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE `+replaced, accountID, at, erase); err != nil {
		return err
	}
	_, err := tx.Exec(`INSERT INTO web_cuts (account_id, at, erase, listed) VALUES (?, ?, ?, ?)`, accountID, at, erase, listed)
	return err
}

type querier interface {
	Query(query string, args ...any) (*sql.Rows, error)
}

// webCutsOf are the cuts not yet acknowledged, the oldest first: of one
// account, or of all with 0.
func webCutsOf(q querier, accountID int64) ([]webCut, error) {
	rows, err := q.Query(`SELECT id, account_id, at, erase FROM web_cuts WHERE ? = 0 OR account_id = ? ORDER BY at, id`, accountID, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cuts := []webCut{}
	for rows.Next() {
		var c webCut
		var at int64
		if err := rows.Scan(&c.ID, &c.Account, &at, &c.Erase); err != nil {
			return nil, err
		}
		c.At = time.UnixMicro(at).UTC()
		cuts = append(cuts, c)
	}
	return cuts, rows.Err()
}

func (st *store) webCutDone(id int64) error {
	_, err := st.db.Exec(`DELETE FROM web_cuts WHERE id = ?`, id)
	return err
}

// webCutsLate is how many cuts listed before then the web has not
// acknowledged.
func (st *store) webCutsLate(then time.Time) (n int, err error) {
	err = st.db.QueryRow(`SELECT count(*) FROM web_cuts WHERE listed < ?`, then.UnixMicro()).Scan(&n)
	return n, err
}

// opsWebCuts tells the mini's check how many cuts the web has left
// unacknowledged for a day.
func (s *Server) opsWebCuts(w http.ResponseWriter, r *http.Request) {
	n, err := s.store.webCutsLate(wallMillis().Add(-webCutLate))
	if err != nil {
		httpErr(w, http.StatusInternalServerError, "%v", err)
		return
	}
	fmt.Fprintf(w, "late %d\n", n)
}

// hWebCuts gives the cut list. The web asks twice a minute, so it is when
// the sessions reported ended long enough ago are let go too.
func (s *Server) hWebCuts(w http.ResponseWriter, r *http.Request) {
	if err := s.store.pruneEndedSessions(wallMillis()); err != nil {
		s.log.Printf("the web's sessions that ended: %v", err)
	}
	cuts, err := webCutsOf(s.store.db, 0)
	if err != nil {
		httpErr(w, http.StatusInternalServerError, "%v", err)
		return
	}
	writeJSON(w, webCuts{Cuts: cuts})
}

// hWebCutDone drops a cut the web has applied. One it acknowledged before
// is gone already, and that is no error.
func (s *Server) hWebCutDone(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		httpErr(w, http.StatusNotFound, "no cut %q", r.PathValue("id"))
		return
	}
	if err := s.store.webCutDone(id); err != nil {
		httpErr(w, http.StatusInternalServerError, "%v", err)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	io.WriteString(w, "acknowledged\n")
}

// ---- sign-in ----

// webSignIn is who the web says signed in: their GitHub account id and
// handle, as GitHub gave them.
type webSignIn struct {
	Account int64  `json:"account"`
	Handle  string `json:"handle"`
}

// webSignedIn is labd's answer to a sign-in: the person, and their cuts the
// web has not acknowledged yet, to apply before it makes the session.
type webSignedIn struct {
	Account int64    `json:"account"`
	Handle  string   `json:"handle"`
	Cuts    []webCut `json:"cuts"`
}

var errSignInBlocked = errors.New("the account is Blocked")

// signedInUpsert is a sign-in as the people table keeps it: a new person,
// whose sessions count from now, or the one labd has under the handle it
// has now, seen now. Nothing else of theirs changes.
const signedInUpsert = `INSERT INTO people (account_id, handle, added, last_seen, sessions_from) VALUES (?, ?, ?, ?, ?)
	ON CONFLICT (account_id) DO UPDATE SET handle = excluded.handle, last_seen = excluded.last_seen`

// webSignIn makes or updates the person who signed in at the web, unless
// they are Blocked, keeps that the web has their account, and gives their
// cuts not yet acknowledged, and the latest time a cut of theirs is at, in
// one step.
func (st *store) webSignIn(id int64, handle string, now time.Time) (_ []webCut, latest time.Time, err error) {
	cuts, at, err := st.webSignInTx(id, handle, now)
	return cuts, time.UnixMicro(at), err
}

func (st *store) webSignInTx(id int64, handle string, now time.Time) ([]webCut, int64, error) {
	tx, err := st.db.Begin()
	if err != nil {
		return nil, 0, err
	}
	defer tx.Rollback()
	var blocked bool
	switch err := tx.QueryRow(`SELECT blocked_at IS NOT NULL FROM people WHERE account_id = ?`, id).Scan(&blocked); {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return nil, 0, err
	case blocked:
		return nil, 0, errSignInBlocked
	}
	if _, err := tx.Exec(signedInUpsert, id, handle, now.UnixMicro(), now.UnixMicro(), wallMillis().UnixMicro()); err != nil {
		return nil, 0, err
	}
	if _, err := tx.Exec(`UPDATE people SET web_signed_in = 1 WHERE account_id = ?`, id); err != nil {
		return nil, 0, err
	}
	var latest int64
	if err := tx.QueryRow(`SELECT max(coalesce(sessions_from, 0), coalesce((SELECT max(at) FROM web_cuts WHERE account_id = ?), 0)) FROM people WHERE account_id = ?`, id, id).Scan(&latest); err != nil {
		return nil, 0, err
	}
	cuts, err := webCutsOf(tx, id)
	if err != nil {
		return nil, 0, err
	}
	return cuts, latest, tx.Commit()
}

func (s *Server) hWebSignIn(w http.ResponseWriter, r *http.Request) {
	var in webSignIn
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.Account <= 0 {
		httpErr(w, http.StatusBadRequest, "refused: a sign-in names the GitHub account id and the handle")
		return
	}
	handle, err := handleTyped(in.Handle)
	if err != nil {
		httpErr(w, http.StatusUnprocessableEntity, "%v", err)
		return
	}
	cuts, latest, err := s.store.webSignIn(in.Account, handle, s.now())
	// What the web makes once answered begins when the person's latest cut
	// is at, or after: in the millisecond of the cut it would be cut too.
	time.Sleep(min(time.Until(latest), 2*time.Millisecond))
	switch {
	case errors.Is(err, errSignInBlocked):
		httpErr(w, http.StatusForbidden, "%s", blockedSentence)
		return
	case err != nil:
		s.log.Printf("the web's sign-in: %v", err)
		httpErr(w, http.StatusInternalServerError, "labd could not sign %s in: try again", handle)
		return
	}
	writeJSON(w, webSignedIn{Account: in.Account, Handle: handle, Cuts: cuts})
}

// ---- one session ended ----

// webSessionEnded is a session of the web's that its person signed out of.
type webSessionEnded struct {
	Session string `json:"session"`
}

// sessionLock is held by the writes under a pass of one session while they
// are done, and by the report that the session ended while it is written:
// one waits for the other, so a write either stands before the session
// ended or is refused after.
type sessionLock struct {
	sync.RWMutex
	users int
}

// sessionLock is the lock of the session id, until sessionUnlock.
func (w *webPasses) sessionLock(id string) *sessionLock {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.sessions == nil {
		w.sessions = map[string]*sessionLock{}
	}
	l := w.sessions[id]
	if l == nil {
		l = &sessionLock{}
		w.sessions[id] = l
	}
	l.users++
	return l
}

// markEnding adds by to the ends of session id under way: while there is
// one, no request under the session is let in.
func (w *webPasses) markEnding(id string, by int) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.ending == nil {
		w.ending = map[string]int{}
	}
	if w.ending[id] += by; w.ending[id] <= 0 {
		delete(w.ending, id)
	}
}

func (w *webPasses) isEnding(id string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.ending[id] > 0
}

func (w *webPasses) sessionUnlock(id string, l *sessionLock) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if l.users--; l.users == 0 {
		delete(w.sessions, id)
	}
}

// pruneEndedSessions lets go of the sessions reported ended that no pass
// can name any more.
func (st *store) pruneEndedSessions(now time.Time) error {
	_, err := st.db.Exec(`DELETE FROM web_sessions_ended WHERE until < ?`, now.UnixMicro())
	return err
}

func (st *store) endWebSession(id string, now time.Time) error {
	if err := st.pruneEndedSessions(now); err != nil {
		return err
	}
	until := now.Add(webSessionLife + webpass.MaxLife).UnixMicro()
	_, err := st.db.Exec(`INSERT INTO web_sessions_ended (session, until) VALUES (?, ?)
		ON CONFLICT (session) DO UPDATE SET until = max(until, excluded.until)`, id, until)
	return err
}

// webWritesGrace is how long the web's report that a session ended waits
// for the writes under the session let in before it. It only bounds the
// answer: past it labd answers errWritesUnderWay and keeps the session as
// ended once those writes are done, their work in the background too (a
// Proving reset waiting for its Mac), still under the lock, never before.
const webWritesGrace = 5 * time.Second

// errWritesUnderWay is a session's end not kept yet, a write under it
// still going.
var errWritesUnderWay = refuse(http.StatusServiceUnavailable, "a write under that session is still under way: the session is refused from now on, and labd keeps it as ended once that write is done; ask again")

// endWebSession ends one session of the web's. From its start nothing new
// under the session is let in, nor anything its open requests go on to
// ask again (webPasses.ending, passCut), and those requests end. It is kept
// as ended under the session's lock, which every write under the session
// holds while it is done, its work in the background too (passRequest):
// what a write saves either stands before the end or is refused after it,
// however long the write takes.
func (s *Server) endWebSession(id string) error {
	s.passes.markEnding(id, 1)
	s.conns.end(webSessionConnKey(id))
	s.conns.end(webWriteConnKey(id))
	l := s.passes.sessionLock(id)
	locked := make(chan struct{})
	go func() { l.Lock(); close(locked) }()
	release := func() {
		l.Unlock()
		s.passes.sessionUnlock(id, l)
		s.passes.markEnding(id, -1)
	}
	keep := func() error {
		err := s.store.endWebSession(id, wallMillis())
		release()
		return err
	}
	select {
	case <-locked:
		return keep()
	case <-s.clock().After(webWritesGrace):
		// Wait waits for it to finish. Begun after Wait closed labd's
		// background work, it releases the lock without writing. The
		// report was answered to ask again either way.
		if !s.startBg(func() {
			<-locked
			if err := keep(); err != nil {
				s.log.Printf("the web's session that ended, once its writes were done: %v", err)
			}
		}) {
			go func() { <-locked; release() }()
		}
		return errWritesUnderWay
	}
}

func (s *Server) hWebSessionEnded(w http.ResponseWriter, r *http.Request) {
	var in webSessionEnded
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.Session == "" || len(in.Session) > webpass.MaxID {
		httpErr(w, http.StatusBadRequest, "refused: name the session that ended")
		return
	}
	if err := s.endWebSession(in.Session); errors.Is(err, errWritesUnderWay) {
		httpErr(w, statusOf(err), "%v", err)
		return
	} else if err != nil {
		s.log.Printf("the web's session that ended: %v", err)
		httpErr(w, http.StatusInternalServerError, "labd could not keep that the session ended: try again")
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	io.WriteString(w, "ended\n")
}

// ---- whether a session counts ----

// webSessionCounts reports whether the person's session id, begun then,
// still counts: begun when their sessions count from, and not reported
// ended. A person the lab does not know has none that counts. A record from
// before sessions_from was kept counts them from when it was made. began
// is rounded to the microsecond, which a pass's seconds hold exactly.
func (st *store) webSessionCounts(accountID int64, id string, began time.Time) (bool, error) {
	counts, _, err := webSessionCountsIn(st.db, accountID, id, began)
	return counts, err
}

type rowQuerier interface {
	QueryRow(query string, args ...any) *sql.Row
}

// webSessionCountsIn is webSessionCounts read through q, in the transaction
// of a write it guards, and whether the person is Blocked.
func webSessionCountsIn(q rowQuerier, accountID int64, id string, began time.Time) (counts, blocked bool, err error) {
	err = q.QueryRow(`SELECT coalesce(sessions_from, added - added % 1000, 0) <= ? AND NOT EXISTS (SELECT 1 FROM web_sessions_ended WHERE session = ?), blocked_at IS NOT NULL
		FROM people WHERE account_id = ?`, began.Round(time.Microsecond).UnixMicro(), id, accountID).Scan(&counts, &blocked)
	if errors.Is(err, sql.ErrNoRows) {
		return false, false, nil
	}
	return counts, blocked, err
}

// sessionCounts reports whether the web's session still counts for p.
func (s *Server) sessionCounts(p Person, ws webSession) (bool, error) {
	return s.store.webSessionCounts(p.AccountID, ws.id, ws.began)
}
