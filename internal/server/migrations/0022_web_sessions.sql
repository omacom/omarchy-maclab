-- The web's sessions (websessions.go). labd keeps none of them: per person
-- the time before which none counts, the cuts the web is still to apply to
-- its store, and the sessions reported ended, while a pass could name them.
-- Times are microseconds on the wall clock, in whole milliseconds.
ALTER TABLE people ADD COLUMN sessions_from INTEGER;
CREATE TABLE web_cuts (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL,
  at         INTEGER NOT NULL,
  erase      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX web_cuts_account ON web_cuts (account_id);
CREATE TABLE web_sessions_ended (
  session TEXT PRIMARY KEY,
  until   INTEGER NOT NULL
);
