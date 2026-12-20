package server

// A Person is one GitHub account, kept by its numeric account id; the handle
// is a label that follows renames. A browser session is a random id held in
// the person's browser: labd.db keeps its hash, whose it is and when it was
// made and last used, and nothing else, neither an address nor a browser's
// name. Roles are read on every request, so a change takes effect on the
// next one and ends the person's open streams.

import (
	"context"
	"database/sql"
	"net/http"
	"time"
)

// Person is someone who signed in, as labd knows them on this request.
type Person struct {
	AccountID int64
	Handle    string
	// Maintainer is the stored role. Admin is being named by account id in
	// labd's configuration, on no screen; an Admin is a Maintainer.
	Maintainer bool
	Admin      bool
	// MTeam is the M team's mark, Lend an Invite or an approved Request to
	// lend, and Volunteer lending at least one Mac that is enrolled now.
	// Blocked shuts the account out (see roles.go).
	MTeam, Lend, Volunteer, Blocked bool
}

// Kind is the person's kind in the words of the interface.
func (p *Person) Kind() string {
	if p.Blocked {
		return "Blocked"
	}
	return p.Role().String()
}

func (p *Person) isMaintainer() bool { return p.Admin || p.Maintainer }

// sessionIdle is how long a browser session lasts unused. A use is written
// down at most once in sessionTouch, so a page costs no write.
const (
	sessionIdle  = 30 * 24 * time.Hour
	sessionTouch = time.Hour
)

// signedIn is the person a request's browser session belongs to.
type signedIn struct {
	Person
	hash string // of the session id, as stored
	csrf string
	// web is the web's session a Web pass named, nil for a browser's own
	// session with labd (webpass.go).
	web *webSession
}

// connKeys are the names a request of this session is open under: the
// person's, their browsers' and the session's. A pass's are the person's,
// their browsers' and the web's session's.
func (si *signedIn) connKeys() []string {
	if si.web != nil {
		return []string{accountConnKey(si.AccountID), browsersConnKey(si.AccountID), si.web.connKey()}
	}
	return []string{accountConnKey(si.AccountID), browsersConnKey(si.AccountID), sessionConnKey(si.hash)}
}

type signedInKey struct{}

func signedInOf(r *http.Request) *signedIn {
	si, _ := r.Context().Value(signedInKey{}).(*signedIn)
	return si
}

// PersonOf is the person signed in on r's browser, nil when signed out.
func PersonOf(r *http.Request) *Person {
	if si := signedInOf(r); si != nil {
		return &si.Person
	}
	return nil
}

// CSRFToken is the token a signed-in form on r's page carries in its
// csrf_token field; "" when signed out.
func CSRFToken(r *http.Request) string {
	if si := signedInOf(r); si != nil {
		return si.csrf
	}
	return ""
}

// sessionOf is the person the session id value belongs to, nil when it is
// no session, or one left unused for sessionIdle, which ends here.
func (s *Server) sessionOf(value string) *signedIn {
	hash := hashSecret(value)
	p, lastUsed, err := s.store.session(hash)
	if err != nil {
		return nil
	}
	now := s.now()
	switch idle := now.Sub(lastUsed); {
	case idle > sessionIdle:
		s.store.endSession(hash)
		return nil
	case idle > sessionTouch:
		if err := s.store.touchSession(hash, p.AccountID, now); err != nil {
			s.log.Printf("browser session of %s: %v", p.Handle, err)
		}
	}
	if p.Blocked {
		s.store.endSession(hash)
		return nil
	}
	s.fillIn(&p)
	return &signedIn{Person: p, hash: hash, csrf: csrfToken(value)}
}

// setMaintainer gives the person the Maintainer role or takes it away. It
// holds from their next request, and their open streams end now. Taking it
// away ends the Leases they hold: they were taken under a Maintainer's rule
// (24 hours, more than one of a Configuration), and the person leases again
// as an M team member. Only an Admin takes it away, and who is an Admin is
// on no screen, so the record and the Lab group say "an Admin".
func (s *Server) setMaintainer(accountID int64, on bool) error {
	if err := s.store.setMaintainer(accountID, on); err != nil {
		return err
	}
	s.conns.end(accountConnKey(accountID))
	if !on {
		if p, err := s.person(accountID); err == nil && !p.Admin {
			end := endedByMaintainer(Person{Handle: "an Admin"}, "no longer a Maintainer")
			end.note = "ended: @" + p.Handle + " is no longer a Maintainer"
			s.endLeasesOf(p, end)
		}
	}
	return nil
}

// withPerson is ctx for a request by a signed-in person.
func withPerson(ctx context.Context, si *signedIn) context.Context {
	return context.WithValue(ctx, signedInKey{}, si)
}

// signedInAs records that GitHub named the account id with this handle:
// a new Person, or the one labd has, under the handle it has now
// (signedInUpsert).
func (st *store) signedInAs(id int64, handle string, now time.Time) error {
	_, err := st.db.Exec(signedInUpsert, id, handle, now.UnixMicro(), now.UnixMicro(), wallMillis().UnixMicro())
	return err
}

// addSession stores a new browser session by its hash, and drops the
// sessions nobody used for sessionIdle.
func (st *store) addSession(hash string, accountID int64, now time.Time) error {
	if _, err := st.db.Exec(`DELETE FROM browser_sessions WHERE last_used < ?`, now.Add(-sessionIdle).UnixMicro()); err != nil {
		return err
	}
	_, err := st.db.Exec(`INSERT INTO browser_sessions (hash, account_id, created, last_used) VALUES (?, ?, ?, ?)`,
		hash, accountID, now.UnixMicro(), now.UnixMicro())
	return err
}

func (st *store) session(hash string) (p Person, lastUsed time.Time, err error) {
	var used int64
	err = st.db.QueryRow(`SELECT `+personColumns+`, s.last_used FROM browser_sessions s
		JOIN people p ON p.account_id = s.account_id WHERE s.hash = ?`, hash).Scan(append(personFields(&p), &used)...)
	return p, time.UnixMicro(used), err
}

func (st *store) touchSession(hash string, accountID int64, now time.Time) error {
	if _, err := st.db.Exec(`UPDATE browser_sessions SET last_used = ? WHERE hash = ?`, now.UnixMicro(), hash); err != nil {
		return err
	}
	_, err := st.db.Exec(`UPDATE people SET last_seen = ? WHERE account_id = ?`, now.UnixMicro(), accountID)
	return err
}

func (st *store) endSession(hash string) error {
	_, err := st.db.Exec(`DELETE FROM browser_sessions WHERE hash = ?`, hash)
	return err
}

// browserSessionsTable is the table of labd's own browser sessions. A
// forgetting ends the person's (endBrowserSessionsOf) and scrubs nothing
// else of it: the rows left are others', each an id's hash and whose it is.
const browserSessionsTable = "browser_sessions"

// browserSessionIs reports, in tx, whether the browser session with this
// hash is still the account's.
func browserSessionIs(tx *sql.Tx, hash string, accountID int64) (is bool, err error) {
	err = tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM browser_sessions WHERE hash = ? AND account_id = ?)`, hash, accountID).Scan(&is)
	return is, err
}

// endBrowserSessionsOf, in tx, ends every browser session of the account.
func endBrowserSessionsOf(tx *sql.Tx, accountID int64) error {
	_, err := tx.Exec(`DELETE FROM browser_sessions WHERE account_id = ?`, accountID)
	return err
}

// countSessions is how many browser sessions of labd's own the account has
// used within sessionIdle. The web counts its own.
func (st *store) countSessions(accountID int64, now time.Time) (n int, err error) {
	err = st.db.QueryRow(`SELECT count(*) FROM browser_sessions WHERE account_id = ? AND last_used >= ?`, accountID, now.Add(-sessionIdle).UnixMicro()).Scan(&n)
	return n, err
}

func (st *store) setMaintainer(accountID int64, on bool) error {
	res, err := st.db.Exec(`UPDATE people SET maintainer = ? WHERE account_id = ?`, on, accountID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
