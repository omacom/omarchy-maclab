-- The docs hook's deliveries, by GitHub's delivery id, so that one is taken
-- once, across restarts too. Kept for 7 days (docs.go).
CREATE TABLE IF NOT EXISTS docs_deliveries (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL
);
