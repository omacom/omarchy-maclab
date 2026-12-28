package server

// A Person is one GitHub account, kept by its numeric account id; the handle
// is a label that follows renames. Roles are read on every request, so a change takes effect on the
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

// signedIn is the person and session named by a Web pass.
type signedIn struct {
	Person
	web *webSession
}

func (si *signedIn) connKeys() []string {
	return []string{accountConnKey(si.AccountID), browsersConnKey(si.AccountID), si.web.connKey()}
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

func (st *store) setMaintainer(accountID int64, on bool) error {
	tx, err := st.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE people SET maintainer = ? WHERE account_id = ?`, on, accountID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	if !on {
		if _, err := tx.Exec(clearGlobeHost, accountID); err != nil {
			return err
		}
	}
	return tx.Commit()
}
