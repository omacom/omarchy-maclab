-- Time Machine stores just the observed state of the current enrollment.
-- Borrowers come from the existing Lease record, locations from current shares.
CREATE TABLE globe_intervals (
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  started INTEGER NOT NULL,
  ended INTEGER NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY (device_id, started)
);

CREATE INDEX lease_record_playback ON lease_record(device_id, at, id);
