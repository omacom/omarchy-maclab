package reports

// JobCores contains only the numeric observations for this job and its
// enrollment. Store them separately so disagreement remains detectable.
type JobCores struct {
	LogCPU, LogGPU, FleetCPU, FleetGPU int
	Conflict                           bool
}

type JobReport struct {
	PublicID, Job string
	LogOnly       bool // Both axes already have evidence. Only retry the original log.
}

// MissingJobCores is the backlog for labd. Never fetch private job data on a
// public page request. Reports already carrying both counts need no lookup;
// fleet fallback alone does not satisfy missing boot-log counts so a later
// recovered boot log is still read and checked for disagreement.
func (s *Store) MissingJobCores() ([]JobReport, error) {
	rows, err := s.db.Query(`SELECT public_id, lab_job,
		(log_cpu_cores != 0 OR fleet_cpu_cores != 0 OR json_extract(body, '$.machine.cpu_cores') IS NOT NULL)
		AND (log_gpu_cores != 0 OR fleet_gpu_cores != 0 OR json_extract(body, '$.machine.gpu_cores') IS NOT NULL)
		FROM reports
		WHERE hidden_at IS NULL AND lab_job != '' AND log_core_conflict = 0 AND (
			(log_cpu_cores = 0 AND json_extract(body, '$.machine.cpu_cores') IS NULL)
			OR (log_gpu_cores = 0 AND json_extract(body, '$.machine.gpu_cores') IS NULL))
		ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []JobReport
	for rows.Next() {
		var r JobReport
		if err := rows.Scan(&r.PublicID, &r.Job, &r.LogOnly); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// SaveJobCores only adds missing evidence. Recheck the association in the
// write, including the kernel and board, in case the report went away.
func (s *Store) SaveJobCores(r JobReport, board, kernel string, c JobCores) error {
	if r.Job == "" || board == "" || kernel == "" || c == (JobCores{}) {
		return nil
	}
	_, err := s.db.Exec(`UPDATE reports SET
		log_cpu_cores = CASE WHEN log_cpu_cores = 0 THEN ?1 ELSE log_cpu_cores END,
		log_gpu_cores = CASE WHEN log_gpu_cores = 0 THEN ?2 ELSE log_gpu_cores END,
		fleet_cpu_cores = CASE WHEN fleet_cpu_cores = 0 THEN ?3 ELSE fleet_cpu_cores END,
		fleet_gpu_cores = CASE WHEN fleet_gpu_cores = 0 THEN ?4 ELSE fleet_gpu_cores END,
		log_core_conflict = log_core_conflict OR ?9
		WHERE public_id = ?5 AND lab_job = ?6 AND hidden_at IS NULL
		AND json_extract(body, '$.machine.board') = ?7 AND json_extract(body, '$.machine.kernel') = ?8
		AND ((log_cpu_cores = 0 AND ?1 > 0) OR (log_gpu_cores = 0 AND ?2 > 0)
		OR (fleet_cpu_cores = 0 AND ?3 > 0) OR (fleet_gpu_cores = 0 AND ?4 > 0) OR (log_core_conflict = 0 AND ?9))`,
		c.LogCPU, c.LogGPU, c.FleetCPU, c.FleetGPU, r.PublicID, r.Job, board, kernel, c.Conflict)
	return err
}
