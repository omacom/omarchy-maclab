package server

import (
	_ "embed"
	"encoding/json"
	"hash/maphash"
	"net/http"
	"strconv"
	"sync"
)

// The web uses the same catalogue for its location picker. Accept only IDs
// in it, never coordinates or free-form location text.
//
//go:embed globe-cities.json
var globeCities []byte

var cityIDs = sync.OnceValue(func() map[string]json.RawMessage {
	var cities map[string]json.RawMessage
	if err := json.Unmarshal(globeCities, &cities); err != nil {
		panic(err)
	}
	return cities
})

const clearGlobeHost = `UPDATE devices SET globe_host = NULL, globe_city = '', globe_basis = '' WHERE globe_host = ?`

type globeBody struct {
	DeviceID string `json:"device_id"`
	City     string `json:"city"`
	Avatar   bool   `json:"avatar"`
}

// Handles can change or be reused. Group by a process-local label, never
// by the display name. These labels are only for presentation, not access.
var pinSeed = maphash.MakeSeed()

func pinKey(account int64) string {
	if account <= 0 {
		return ""
	}
	return strconv.FormatUint(maphash.String(pinSeed, strconv.FormatInt(account, 10)), 36)
}

type globePlace struct {
	MacOSSeen     int64          `json:"macos_seen_ms,omitempty"`
	Switching     string         `json:"switching,omitempty"`
	Restart       *fleetBootBody `json:"restart,omitempty"`
	RestartFailed bool           `json:"restart_failed,omitempty"`
	Activity      []globeJob     `json:"activity,omitempty"`
	Passed        int            `json:"passed_tests,omitempty"`
	HostKey       string         `json:"host_key,omitempty"`
	BorrowerKey   string         `json:"borrower_key,omitempty"`
	Joined        int64          `json:"joined_ms,omitempty"`
	History       []globeSpan    `json:"history,omitempty"`
	Leases        []globeSpan    `json:"leases,omitempty"`
	Online        bool           `json:"online"`
	MemoryKiB     int64          `json:"memory_kib,omitempty"`
	Expires       int64          `json:"expires_ms,omitempty"`
	Extended      bool           `json:"extended,omitempty"`
	City          string         `json:"city"`
	Host          string         `json:"host,omitempty"`
	Basis         string         `json:"basis,omitempty"`
	Borrower      string         `json:"borrower,omitempty"`
	// Only the web needs the account number to resolve the picture.
	AvatarID       int64  `json:"avatar_id,omitempty"`
	HandleKey      string `json:"handle_key,omitempty"`
	HandleAvatarID int64  `json:"handle_avatar_id,omitempty"`
	EditID         string `json:"edit_id,omitempty"`
	OtherHost      bool   `json:"other_host,omitempty"`
}

func (st *store) globeSettings(id string) (globeBody, error) {
	body := globeBody{DeviceID: id}
	err := st.db.QueryRow("SELECT globe_city, globe_avatar FROM devices WHERE id=?", id).Scan(&body.City, &body.Avatar)
	return body, err
}

// Called only for the team Fleet view. The device ID must still refer to
// the enrollment whose row was built, even if the name has been reused.
func (s *Server) globeOf(p Person, v *dev, d DeviceView, row macRow) *globePlace {
	place := globePlace{Online: d.Alive, MemoryKiB: d.Facts.MemoryKiB}
	m := s.macOS()
	v.mu.Lock()
	if d.ID == v.d.ID {
		v.fleetOSLocked(m, p, &place)
	}
	v.mu.Unlock()
	var avatar bool
	var host int64
	err := s.store.db.QueryRow("SELECT globe_city, globe_avatar, COALESCE(globe_host, 0), globe_basis FROM devices WHERE id=?", d.ID).Scan(&place.City, &avatar, &host, &place.Basis)
	if err != nil {
		return nil
	}
	// macRow sets HolderKind only when it resolved the Lease account.
	// Never treat a free-form label from the CLI as a person's handle.
	if l := d.Lease; l != nil && l.AccountID != 0 && row.HolderKind != "" && (l.Extended || l.Expires.After(s.now())) {
		place.BorrowerKey = pinKey(l.AccountID)
		place.Borrower = row.Holder
		place.Expires = l.Expires.UnixMilli()
		place.Extended = l.Extended
	}
	edit := act{kind: globeAct, enrollment: d.ID}
	if d.IsVolunteer() {
		// Retirement can fail after a Block, or a previous version may
		// have blocked this account without clearing the enrollment.
		if person, err := s.store.knownPerson(d.VolunteerID); err != nil || person.Blocked {
			place.City, place.Basis = "", ""
			return &place
		}
		if row.Volunteer != "" {
			place.HostKey = pinKey(d.VolunteerID)
		}
		if avatar && row.Volunteer != "" {
			place.AvatarID = d.VolunteerID
		}
	} else if host != 0 {
		if person, err := s.person(host); err == nil && s.may(actorFor(person), v, edit) == nil {
			place.HostKey = pinKey(host)
			place.Host = person.Handle
			place.AvatarID = person.AccountID
		} else {
			// A version without sharing controls may have removed the role.
			place.City, place.Basis = "", ""
		}
	} else if row.handleAccount > 0 && row.Handle != nil && row.Handle.Handle != "" {
		// Public attribution for an otherwise unnamed Lab-owned Mac.
		// It never assigns a host, shares a personal pin or routes a Lease.
		var visible bool
		err := s.store.db.QueryRow(`SELECT blocked_at IS NULL AND forget_asked IS NULL FROM people WHERE account_id = ?`, row.handleAccount).Scan(&visible)
		if err == nil && visible {
			place.HandleKey = pinKey(row.handleAccount)
			place.HandleAvatarID = row.handleAccount
		}
	}
	if s.may(actorFor(p), v, edit) == nil {
		place.EditID = d.ID
		place.OtherHost = host != 0 && host != p.AccountID
	}
	return &place
}

func (s *Server) pGlobe(w http.ResponseWriter, r *http.Request) {
	v := s.dev(r.PathValue("name"))
	if v == nil {
		s.notFound(w, r)
		return
	}
	who := actorOf(r)
	id := r.PostFormValue("device_id")
	city := r.PostFormValue("city")
	avatar := r.PostFormValue("avatar") == "yes"
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := s.mayLocked(who, v, act{kind: globeAct, enrollment: id}); err != nil {
		s.notFound(w, r)
		return
	}
	if city != "" && cityIDs()[city] == nil {
		httpErr(w, http.StatusUnprocessableEntity, "Choose a location from the list.")
		return
	}
	result, err := s.store.setGlobeShare(who.Person, id, city, avatar, v.d.IsVolunteer())
	if err != nil {
		s.pageFailed(w, err)
		return
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		s.notFound(w, r)
		return
	}
	v.publishLocked()
	// Record the action without copying a city or a portrait into history.
	if err := s.record(r, "changed Fleet sharing for "+v.d.Name, nil); err != nil {
		s.pageFailed(w, err)
		return
	}
	writeJSON(w, formDone{Done: true})
}

type globeProfile struct {
	City   string `json:"city"`
	Avatar bool   `json:"avatar"`
}

type globePerson struct {
	Key      string `json:"key"`
	Handle   string `json:"handle"`
	City     string `json:"city"`
	AvatarID int64  `json:"avatar_id,omitempty"`
}

// A personal pin is independent of any Mac or Lease. Only explicitly
// shared profiles of current team members belong in the directory.
func (s *Server) globeProfiles(viewer Person, out *macsShown) error {
	out.GlobeMe = &globeProfile{}
	rows, err := s.store.db.Query("SELECT account_id, globe_city, globe_avatar FROM people WHERE blocked_at IS NULL AND (globe_city<>'' OR globe_avatar=1) ORDER BY handle")
	if err != nil {
		return err
	}
	defer rows.Close()
	type entry struct {
		id      int64
		profile globeProfile
	}
	var active []entry
	for rows.Next() {
		var e entry
		if err := rows.Scan(&e.id, &e.profile.City, &e.profile.Avatar); err != nil {
			return err
		}
		active = append(active, e)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, e := range active {
		p, err := s.person(e.id)
		if err != nil || !p.OnMTeam() {
			continue
		}
		if e.id == viewer.AccountID {
			out.GlobeMe = &e.profile
		}
		item := globePerson{Key: pinKey(p.AccountID), Handle: p.Handle, City: e.profile.City}
		if e.profile.Avatar {
			item.AvatarID = p.AccountID
		}
		out.GlobePeople = append(out.GlobePeople, item)
	}
	return nil
}

func (s *Server) pGlobeProfile(w http.ResponseWriter, r *http.Request) {
	city := r.PostFormValue("city")
	if city != "" && cityIDs()[city] == nil {
		httpErr(w, http.StatusUnprocessableEntity, "Choose a location from the list.")
		return
	}
	p := PersonOf(r)
	res, err := s.store.setPersonalPin(*p, city, r.PostFormValue("avatar") == "yes")
	if err != nil {
		s.pageFailed(w, err)
		return
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		s.notFound(w, r)
		return
	}
	if err := s.record(r, "changed their Fleet pin", nil); err != nil {
		s.pageFailed(w, err)
		return
	}
	writeJSON(w, formDone{Done: true})
}
