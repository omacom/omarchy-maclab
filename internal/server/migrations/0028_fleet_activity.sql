-- A long-running job can finish today even when its creation lies outside
-- the daily counter. Compare instants across offsets without scanning history.
CREATE INDEX jobs_activity ON jobs (device, state, julianday(json_extract(data,'$.updated')));
