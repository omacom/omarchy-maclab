-- Channel snapshots (spec section 22, "Performance run"): what one channel
-- of Omarchy's package repository (stable, rc or edge) shipped of the stack
-- when somebody asked the lab to measure it. packages is a JSON array of
-- each package's name, version, file, sha256 and signature, as the channel's
-- database had them; sha256 is of the channel and those packages, so the
-- same contents are the same snapshot.
CREATE TABLE perf_snapshots (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL CHECK (channel IN ('stable', 'rc', 'edge')),
  sha256 TEXT NOT NULL UNIQUE,
  packages TEXT NOT NULL,
  taken_at INTEGER NOT NULL
) STRICT;

-- Which enrollment of a Mac was asked to measure which snapshot, by whom and
-- when last: the scheduler measures it there, before any Release.
CREATE TABLE perf_asks (
  snapshot INTEGER NOT NULL REFERENCES perf_snapshots(id),
  enrollment TEXT NOT NULL,
  account_id INTEGER NOT NULL,
  asked_at INTEGER NOT NULL,
  PRIMARY KEY (snapshot, enrollment)
) STRICT;
