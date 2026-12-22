package server

import "time"

// A checkpoint closes its copy of each open interval at the observation.
// A crash can lose the last minute (longer if writes fail), never fill
// the gap until the next start. A normal stop takes one last checkpoint.
func (s *Server) startFleetHistory() {
	tick := s.clock().NewTicker(time.Minute)
	s.startBg(func() {
		defer tick.Stop()
		since := s.start
		for {
			select {
			case <-s.ctx.Done():
				if err := s.saveFleetHistory(since); err != nil {
					s.log.Printf("saving Fleet timeline at stop: %v", err)
				}
				return
			case <-tick.C():
			}
			at := s.now()
			if err := s.saveFleetHistory(since); err != nil {
				s.log.Printf("saving Fleet timeline: %v", err)
			} else {
				since = at
			}
		}
	})
}

const pruneFleet = `DELETE FROM fleet_intervals WHERE ended<=?
 OR NOT EXISTS (SELECT 1 FROM devices WHERE id=fleet_intervals.device_id)`

func (s *Server) saveFleetHistory(since time.Time) error {
	type record struct {
		id   string
		span fleetInterval
	}
	// Copy the open interval and anything closed since the last successful
	// checkpoint. Release every Mac before taking the database writer.
	var changes []record
	for _, v := range s.allDevs() {
		v.mu.Lock()
		now := s.now()
		v.observeLocked(now)
		for i := len(v.history) - 1; i >= 0; i-- {
			span := v.history[i]
			if span.End.IsZero() {
				span.End = now
			}
			if span.End.Before(since) {
				break
			}
			if span.State != "" && span.End.After(span.Start) {
				changes = append(changes, record{v.d.ID, span})
			}
		}
		v.mu.Unlock()
	}
	tx, err := s.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, c := range changes {
		if _, err := tx.Exec(`INSERT INTO fleet_intervals(device_id,started,ended,state)
 SELECT id,?,?,? FROM devices WHERE id=?
 ON CONFLICT(device_id,started) DO UPDATE SET ended=excluded.ended`,
			c.span.Start.UnixNano(), c.span.End.UnixNano(), c.span.State, c.id); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(pruneFleet, s.now().Add(-24*time.Hour).UnixNano()); err != nil {
		return err
	}
	return tx.Commit()
}

func (st *store) fleetHistory(now time.Time) (map[string][]fleetInterval, error) {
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
