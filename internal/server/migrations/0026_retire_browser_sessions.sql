-- Record the one-time cleanup separately from the additive schema change.
CREATE TABLE retired_sessions (done INTEGER PRIMARY KEY CHECK (done = 1)) STRICT;
