package server

import (
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// There is no separate stream of personal information for playback. The
// recorder only witnesses state transitions, even when no browser is open.
func (v *dev) mapStateLocked(now time.Time) string {
	d := &v.d
	switch {
	case d.State == api.StateLeft:
		return ""
	case d.State == api.StateNeedsHands || d.State == api.StateRecovering:
		return string(d.State)
	case d.ActiveJob != "" || d.State == api.StateBusy:
		return "busy"
	case d.State == api.StateNew || d.KnownGood == "":
		return "baseline"
	case d.State == api.StateOffline || !v.aliveLocked():
		return "offline"
	case d.SitePause.Active(now) || (d.IsVolunteer() && v.openUntilLocked().IsZero()):
		return "paused"
	case d.State == api.StateReady:
		return "idle"
	}
	return ""
}

type globeSpan struct {
	BorrowerKey string `json:"borrower_key,omitempty"`
	Start       int64  `json:"start_ms"`
	End         int64  `json:"end_ms"`
	State       string `json:"state"`
	Borrower    string `json:"borrower,omitempty"`
}

func playbackSpans(history []fleetInterval, from, now time.Time) []globeSpan {
	var spans []globeSpan
	for _, i := range history {
		end := i.End
		if end.IsZero() || end.After(now) {
			end = now
		}
		start := max(i.Start.UnixMilli(), from.UnixMilli())
		if i.State != "" && end.UnixMilli() > start {
			spans = append(spans, globeSpan{Start: start, End: end.UnixMilli(), State: i.State})
		}
	}
	return spans
}

func (st *store) globeJoined(place *globePlace, id string) error {
	return st.db.QueryRow("SELECT coalesce(min(at),0)/1000 FROM mac_record WHERE device_id=? AND event=?", id, macJoined).Scan(&place.Joined)
}

// Read back to the last non-extension before the window. It can be a Lease already
// in progress. Join on the account rather than trusting a free-form label,
// an old handle or a previous enrollment under the same Mac name.
func (st *store) globeRecords(place *globePlace, id string, from, now time.Time) error {
	if err := st.globeJoined(place, id); err != nil {
		return err
	}
	rows, err := st.db.Query(`SELECT l.at,l.event,coalesce(p.handle,''),l.until,coalesce(p.account_id,0),l.account_id
 FROM lease_record l LEFT JOIN people p ON p.account_id=l.account_id AND l.account_id>0 AND p.blocked_at IS NULL
 WHERE l.device_id=?1 AND l.at>=coalesce(
   (SELECT max(at) FROM lease_record WHERE device_id=?1 AND at<?2 AND event<>?4),?2)
 AND l.at<=?3 ORDER BY l.at,l.id`, id, from.UnixMicro(), now.UnixMicro(), api.LeaseExtended)
	if err != nil {
		return err
	}
	defer rows.Close()
	var active globeSpan
	var holder, expiry int64
	finish := func(end int64) {
		if active.State == "" {
			return
		}
		active.End = min(end, active.End)
		if active.End > active.Start {
			place.Leases = append(place.Leases, active)
		}
		active = globeSpan{}
	}
	for rows.Next() {
		var at, until, account, owner int64
		var event, borrower string
		if err := rows.Scan(&at, &event, &borrower, &until, &account, &owner); err != nil {
			return err
		}
		at /= 1000
		if event == api.LeaseExtended {
			// A held job can finish and release the Mac before its
			// extension is recorded. Only extend the matching Lease.
			if active.State == "" || owner != holder || until != expiry {
				continue
			}
			at = min(at, active.End)
		}
		finish(at)
		switch event {
		case api.LeaseTaken, api.LeaseRenewed, api.LeaseExtended:
			holder, expiry = owner, until
			end := until / 1000
			if event == api.LeaseExtended {
				end = now.UnixMilli()
			}
			active = globeSpan{Start: max(at, from.UnixMilli()), End: end, State: "leased", Borrower: borrower, BorrowerKey: pinKey(account)}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	finish(now.UnixMilli())
	return nil
}
