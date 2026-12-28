package server

import (
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// An absent action is not offered. An empty sentence means it can be
// asked for now. The write checks again, with the actual arguments.
type macActsShown struct {
	Run         *string `json:"run,omitempty"`
	Boot        *string `json:"boot,omitempty"`
	Compare     *string `json:"compare,omitempty"`
	Performance *string `json:"performance,omitempty"`
	Reset       *string `json:"reset,omitempty"`
	Prove       *string `json:"prove,omitempty"`
	Handle      *string `json:"handle,omitempty"`
	End         *string `json:"end_lease,omitempty"`
}

type jobActs struct {
	Done           bool   `json:"done,omitempty"`
	PublishCompare string `json:"publish_compare,omitempty"`
	Publish        bool   `json:"publish,omitempty"`
	Cancel         bool   `json:"cancel"`
	Retry          bool   `json:"retry"`
}

func (s *Server) jobOffers(who actor, j *api.Job) jobActs {
	v := s.dev(j.Spec.Device)
	done := j.State == api.JobDone
	a := jobActs{Cancel: !done && s.may(who, v, toCancel(j)) == nil, Retry: done && j.Spec.Performance == nil && s.may(who, v, toBeOfferedRetry(j)) == nil}
	if j.Spec.Compare != nil && j.Result.Compare != nil {
		a.Done = v != nil && s.handsWaiting(v) == j.ID && s.may(who, v, toPressDone(j)) == nil
		if mayPublishCompare(who.Person, j) {
			a.PublishCompare = j.ID
		}
	}
	if o := j.Result.OMT; o != nil {
		a.Publish = done && o.ReportState == api.ReportNotPublished && o.KnownGood && j.Spec.InstalledManifest == "" && j.Spec.Mesa == nil && !s.Preview() && s.may(who, v, toPublish(j)) == nil
	}
	return a
}

func mayPublishCompare(p Person, j *api.Job) bool {
	return p.isMaintainer() && j.Spec.Compare != nil && j.State == api.JobDone && j.Result.Compare != nil && j.Result.Compare.Published == nil
}

func (s *Server) compareControls(v *dev, d DeviceView, p Person, row *macRow) {
	if id := s.handsWaiting(v); id != "" {
		if j, err := s.store.job(id); err == nil && s.may(actorFor(p), v, toPressDone(j)) == nil {
			row.HandsJob = id
		}
	}
	if !p.isMaintainer() {
		return
	}
	// Offer the newest unpublished Compare from this enrollment. Older
	// ones remain available from their job pages.
	jobs, err := scanJobs(s.store.db.Query(`SELECT json_remove(data,'$.events','$.result.tests','$.result.kernel_events')
 FROM jobs WHERE device=? AND state='done' AND json_extract(data,'$.device_id')=?
 AND json_extract(data,'$.result.compare') IS NOT NULL
 AND json_extract(data,'$.result.compare.published') IS NULL
 ORDER BY created DESC LIMIT 1`, d.Name, d.ID))
	if err == nil && len(jobs) > 0 && mayPublishCompare(p, jobs[0]) {
		row.PublishCompare = jobs[0].ID
	}
}

type jobShown struct {
	Start int     `json:"start"`
	Job   webJob  `json:"job"`
	Acts  jobActs `json:"acts"`
	Next  int     `json:"next"`
	More  bool    `json:"more"`
}

// Events are append-only. Offsets refer to stored events, including
// repeated messages and messages containing more than one line.
func (s *Server) hJobView(w http.ResponseWriter, r *http.Request) {
	if !s.personAsks(w, r) {
		return
	}
	j, err := s.store.job(r.PathValue("id"))
	if err != nil {
		httpErr(w, 404, "No such job.")
		return
	}
	n := len(j.Events)
	start := max(0, n-256)
	if raw := r.URL.Query().Get("offset"); raw != "" {
		start, err = strconv.Atoi(raw)
		if err != nil || start < 0 || start > n {
			httpErr(w, 400, "Invalid job offset.")
			return
		}
	}
	next := min(start+256, n)
	s.withReport(j)
	writeJSON(w, jobShown{start, showJob(j, start, next), s.jobOffers(actorOf(r), j), next, next < n})
}

func (s *Server) hJobList(w http.ResponseWriter, r *http.Request) {
	if !s.personAsks(w, r) {
		return
	}
	jobs, err := s.store.jobs(r.URL.Query().Get("device"), jobsShown, false)
	if err != nil {
		s.pageFailed(w, err)
		return
	}
	list := []listedJob{}
	for _, j := range jobs {
		if s.seesJob(callerOf(r), j) {
			list = append(list, listJob(j))
		}
	}
	writeJSON(w, list)
}

func (s *Server) hJobLog(w http.ResponseWriter, r *http.Request) {
	if !s.personAsks(w, r) {
		return
	}
	j, err := s.store.job(r.PathValue("id"))
	if err != nil {
		httpErr(w, 404, "No such job.")
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", `attachment; filename="job.log"`)
	for _, e := range j.Events {
		if _, err := fmt.Fprintln(w, e.Time.Format(time.RFC3339Nano), e.Msg); err != nil {
			return
		}
	}
}

type bootSample struct {
	Time    time.Time `json:"time"`
	Seconds float64   `json:"seconds"`
	Job     string    `json:"job"`
}
type macBoots struct {
	Name    string       `json:"name"`
	Samples []bootSample `json:"samples"`
}
type bootLatency struct {
	From time.Time  `json:"from"`
	To   time.Time  `json:"to"`
	Macs []macBoots `json:"macs"`
}
type fleetInterval struct {
	Start time.Time `json:"start"`
	End   time.Time `json:"end"`
	State string    `json:"state"`
}
type macIntervals struct {
	Name      string          `json:"name"`
	Intervals []fleetInterval `json:"intervals"`
}
type fleetTimeline struct {
	From time.Time      `json:"from"`
	To   time.Time      `json:"to"`
	Macs []macIntervals `json:"macs"`
}

// Only this process's current observation has an open end.
func (v *dev) observeLocked(now time.Time) {
	// Compare wall times even when the clock also supplies monotonic readings.
	now = now.UTC()
	if now.Before(v.historySince) {
		v.historySince = now
	}
	v.mapHistory = recordInterval(trimHistory(v.mapHistory, now, now.Add(-mapTable.retention)), now, v.mapStateLocked(now))
	v.history = trimHistory(v.history, now, now.Add(-chartTable.retention))
	if v.heard.IsZero() && v.d.State == v.storedState {
		return
	}
	v.storedState = ""
	state := ""
	switch v.d.State {
	case api.StateReady:
		if !v.heard.IsZero() {
			state = "idle"
		}
	case api.StateBusy, api.StateNeedsHands, api.StateRecovering:
		state = string(v.d.State)
	}
	v.history = recordInterval(v.history, now, state)
}

func trimHistory(h []fleetInterval, now, cutoff time.Time) []fleetInterval {
	for len(h) > 0 && !h[len(h)-1].Start.Before(now) {
		h = h[:len(h)-1]
	}
	if n := len(h); n > 0 && h[n-1].End.After(now) {
		h[n-1].End = now
	}
	for len(h) > 0 && !h[0].End.IsZero() && !h[0].End.After(cutoff) {
		h = h[1:]
	}
	return h
}

func recordInterval(h []fleetInterval, now time.Time, state string) []fleetInterval {
	if n := len(h); n > 0 && h[n-1].End.IsZero() {
		if h[n-1].State == state {
			return h
		}
		h[n-1].End = now
	}
	return append(h, fleetInterval{Start: now, State: state})
}

func (s *Server) fleetCharts(out *macsShown, c caller, playback bool) error {
	now := s.now().UTC()
	out.Timeline = fleetTimeline{now.Add(-24 * time.Hour), now, []macIntervals{}}
	out.Latency = bootLatency{now.Add(-30 * 24 * time.Hour), now, []macBoots{}}
	for _, r := range out.Rows {
		for _, slot := range r.Slots {
			for i := range slot.Macs {
				row := &slot.Macs[i]
				v := s.dev(row.Name)
				if v == nil {
					row.Globe = nil
					continue
				}
				spans := macIntervals{row.Name, []fleetInterval{}}
				v.mu.Lock()
				// A replacement can take the same name between macsOf and
				// this lookup. Never attach its history to the old pin.
				if v.forgotten || v.d.State == api.StateLeft || v.d.ID != row.enrollmentID {
					v.mu.Unlock()
					row.Globe = nil
					continue
				}
				v.observeLocked(s.now())
				id := v.d.ID
				if playback && row.Globe != nil {
					row.Globe.History = playbackSpans(v.mapHistory, now.Add(-mapTable.retention), now)
				}
				for _, i := range v.history {
					if i.End.IsZero() || i.End.After(now) {
						i.End = now
					}
					if i.State != "" && i.End.After(out.Timeline.From) && i.End.After(i.Start) {
						spans.Intervals = append(spans.Intervals, i)
					}
				}
				v.mu.Unlock()
				if row.Globe != nil {
					if err := s.globeActivity(row.Globe, row.Name, id, row.Job, c, now); err != nil {
						return err
					}
					if !playback {
						if err := s.store.globeJoined(row.Globe, id); err != nil {
							return err
						}
					}
				}
				if playback && row.Globe != nil {
					if err := s.store.globeRecords(row.Globe, id, now.Add(-mapTable.retention), now); err != nil {
						return err
					}
				}
				out.Timeline.Macs = append(out.Timeline.Macs, spans)
				boots := macBoots{row.Name, []bootSample{}}
				if err := s.fleetBoots(&boots, id, c, out.Latency.From, now); err != nil {
					return err
				}
				out.Latency.Macs = append(out.Latency.Macs, boots)
			}
		}
	}
	return nil
}

// Read just the sample and the fields seesJob needs. The partial index
// follows edits, publication and deletion in the job's own transaction.
func (s *Server) fleetBoots(boots *macBoots, id string, c caller, from, to time.Time) error {
	rows, err := s.store.db.Query(`SELECT created,id,json_extract(data,'$.result.boot_seconds'),
 coalesce(json_type(data,'$.spec.compare')='object',0), json_extract(data,'$.result.compare.published')
 FROM jobs INDEXED BY jobs_boot WHERE device=? AND json_extract(data,'$.device_id')=? AND created>? AND created<=?
 AND json_extract(data,'$.result.booted')=1 AND json_extract(data,'$.result.boot_seconds')>0
 ORDER BY created DESC`, boots.Name, id, from.UnixNano(), to.UnixNano())
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var b bootSample
		var created int64
		var compare bool
		var published *string
		if err := rows.Scan(&created, &b.Job, &b.Seconds, &compare, &published); err != nil {
			return err
		}
		if s.visibleFleetJob(c, b.Job, id, boots.Name, compare, published) {
			b.Time = time.Unix(0, created).UTC()
			boots.Samples = append(boots.Samples, b)
		}
	}
	return rows.Err()
}
