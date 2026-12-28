-- A later edit (e.g. publishing a Compare) keeps the first completion time.
-- Updated still bounds the search, including jobs from before this migration.
ALTER TABLE jobs ADD COLUMN completed TEXT;
CREATE INDEX jobs_activity ON jobs (device, state, julianday(json_extract(data,'$.updated')));
