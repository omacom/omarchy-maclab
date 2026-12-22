package server

import (
	"slices"
	"time"
)

// A checkpoint closes its copy of each open interval at the observation.
// A crash can lose the last minute (longer if writes fail), never fill
// the gap until the next start. A normal stop takes one last checkpoint.
func (s *Server) startFleetHistory() {
	tick := s.clock().NewTicker(time.Minute)
	s.startBg(func() {
		defer tick.Stop()
		for {
			select {
			case <-s.ctx.Done():
				if err := s.saveFleetHistory(); err != nil {
					s.log.Printf("saving Fleet timeline at stop: %v", err)
				}
				return
			case <-tick.C():
			}
			if err := s.saveFleetHistory(); err != nil {
				s.log.Printf("saving Fleet timeline: %v", err)
			}
		}
	})
}

const pruneFleet = `DELETE FROM fleet_intervals WHERE ended<=?
 OR NOT EXISTS (SELECT 1 FROM devices WHERE id=fleet_intervals.device_id)`

func (s *Server) saveFleetHistory() error {
	s.fleetSaveMu.Lock()
	defer s.fleetSaveMu.Unlock()

	type checkpoint struct {
		v     *dev
		id    string
		since time.Time
		spans []fleetInterval
	}
	// A step back moves the next write back too, even if the clock
	// catches up before the tick. Keep any earlier cut made during I/O.
	var changes []checkpoint
	var latest time.Time
	committed := false
	defer func() {
		if !committed {
			for _, c := range changes {
				c.v.mu.Lock()
				if c.since.Before(c.v.historySince) {
					c.v.historySince = c.since
				}
				c.v.mu.Unlock()
			}
		}
	}()
	for _, v := range s.allDevs() {
		v.mu.Lock()
		now := s.now().UTC()
		if now.After(latest) {
			latest = now
		}
		v.observeLocked(now)
		c := checkpoint{v: v, id: v.d.ID, since: v.historySince}
		v.historySince = now
		for i := len(v.history) - 1; i >= 0; i-- {
			span := v.history[i]
			if span.End.IsZero() {
				span.End = now
			}
			if span.End.Before(c.since) {
				break
			}
			if span.State != "" && span.End.After(span.Start) {
				c.spans = append(c.spans, span)
			}
		}
		v.mu.Unlock()
		changes = append(changes, c)
	}
	tx, err := s.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, c := range changes {
		if _, err := tx.Exec("DELETE FROM fleet_intervals WHERE device_id=? AND started>=?", c.id, c.since.UnixNano()); err != nil {
			return err
		}
		for _, span := range slices.Backward(c.spans) {
			if _, err := tx.Exec(`INSERT INTO fleet_intervals(device_id,started,ended,state)
 SELECT id,?,?,? FROM devices WHERE id=?
 ON CONFLICT(device_id,started) DO UPDATE SET ended=excluded.ended,state=excluded.state`,
				span.Start.UnixNano(), span.End.UnixNano(), span.State, c.id); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(pruneFleet, s.now().Add(-24*time.Hour).UnixNano()); err != nil {
		return err
	}
	if s.now().Before(latest) {
		return nil // The clock stepped back. Retry from the old cuts next tick.
	}
	err = tx.Commit()
	committed = err == nil
	return err
}

func (st *store) fleetHistory(now time.Time) (map[string][]fleetInterval, error) {
	if _, err := st.db.Exec("DELETE FROM fleet_intervals WHERE started>=?", now.UnixNano()); err != nil {
		return nil, err
	}
	if _, err := st.db.Exec("UPDATE fleet_intervals SET ended=? WHERE ended>?", now.UnixNano(), now.UnixNano()); err != nil {
		return nil, err
	}
	if _, err := st.db.Exec(pruneFleet, now.Add(-24*time.Hour).UnixNano()); err != nil {
		return nil, err
	}
	rows, err := st.db.Query("SELECT device_id,started,ended,state FROM fleet_intervals ORDER BY device_id,started")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	history := map[string][]fleetInterval{}
	for rows.Next() {
		var id, state string
		var start, end int64
		if err := rows.Scan(&id, &start, &end, &state); err != nil {
			return nil, err
		}
		history[id] = append(history[id], fleetInterval{time.Unix(0, start).UTC(), time.Unix(0, end).UTC(), state})
	}
	return history, rows.Err()
}
