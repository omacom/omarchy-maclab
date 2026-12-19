-- The docs hook's deliveries, by GitHub's delivery id, so that one is taken
-- once, across restarts too, kept for 7 days; and the commit each named,
-- with whether its fetch ended, so that a labd that stopped before it did
-- fetches it at its next start (docs.go).
CREATE TABLE IF NOT EXISTS docs_deliveries (
    id     TEXT PRIMARY KEY,
    at     INTEGER NOT NULL,
    commit_sha TEXT NOT NULL DEFAULT '',
    done   INTEGER NOT NULL DEFAULT 0
);
