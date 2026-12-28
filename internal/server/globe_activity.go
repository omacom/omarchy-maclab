package server

import (
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// Only phase, time and outcome cross the map boundary. Test names, output,
// job specifications and submitter details stay out of the activity feed.
type globeJob struct {
	ID      string `json:"id"`
	Phase   string `json:"phase"`
	At      int64  `json:"at_ms"`
	Outcome string `json:"outcome,omitempty"`
}

// The jobs_device index bounds the read to the last day. Include an older
// job still on this Mac, but don't count its tests in today's totals.
func (s *Server) globeActivity(place *globePlace, name, id, active string, c caller, now time.Time) error {
	from := now.Add(-24 * time.Hour).UnixNano()
	rows, err := s.store.db.Query(`WITH recent AS (
 SELECT id,created,state,data FROM jobs WHERE device=?1 AND created>=?2 AND created<=?3
 UNION ALL SELECT id,created,state,data FROM jobs WHERE id=?4 AND device=?1 AND created<?2
 )
 SELECT id,created,state,coalesce(json_extract(data,'$.outcome'),''),json_extract(data,'$.updated'),
 coalesce(json_type(data,'$.spec.compare')='object',0),json_extract(data,'$.result.compare.published'),
 (SELECT count(*) FROM json_each(data,'$.result.tests') WHERE json_extract(value,'$.passed')=1)
 FROM recent WHERE json_extract(data,'$.device_id')=?5 AND state!='queued'
 ORDER BY created DESC`, name, from, now.UnixNano(), active, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	completed := 0
	for rows.Next() {
		var item globeJob
		var created int64
		var updated string
		var compare bool
		var published *string
		var passed int
		if err := rows.Scan(&item.ID, &created, &item.Phase, &item.Outcome, &updated, &compare, &published, &passed); err != nil {
			return err
		}
		if !s.visibleFleetJob(c, item.ID, id, name, compare, published) {
			continue
		}
		when, err := time.Parse(time.RFC3339Nano, updated)
		if err != nil || when.IsZero() {
			when = time.Unix(0, created)
		}
		item.At = when.UnixMilli()
		if item.Phase == string(api.JobDone) {
			if created >= from {
				place.Passed += passed
			}
			completed++
			if completed > 10 {
				continue
			}
		} else if item.ID != active && item.Phase != string(api.JobBuilding) {
			continue
		}
		place.Activity = append(place.Activity, item)
	}
	return rows.Err()
}

func (s *Server) visibleFleetJob(c caller, job, id, name string, compare bool, published *string) bool {
	j := api.Job{ID: job, DeviceID: id, Spec: api.JobSpec{Device: name}}
	if compare {
		j.Spec.Compare = &api.CompareSpec{}
		if published != nil {
			var at time.Time
			if err := at.UnmarshalText([]byte(*published)); err == nil {
				j.Result.Compare = &api.CompareResult{Published: &at}
			}
		}
	}
	return s.seesJob(c, &j)
}
