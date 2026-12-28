-- Keep sharing choices on the current enrollment only. Device JSON also
-- travels on the event stream and into history, so it cannot hold either.
ALTER TABLE devices ADD COLUMN globe_city TEXT NOT NULL DEFAULT '';
-- Only an enrolled Volunteer can turn on their portrait. For a Lab-owned
-- Mac, a Maintainer may instead identify themselves as the host.
ALTER TABLE devices ADD COLUMN globe_avatar INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devices ADD COLUMN globe_host INTEGER REFERENCES people(account_id) ON DELETE SET NULL;
-- A location from a profile or an inferred host in an imported snapshot
-- is distinct from a location shared directly through the editor.
ALTER TABLE devices ADD COLUMN globe_basis TEXT NOT NULL DEFAULT '' CHECK (globe_basis IN ('', 'profile', 'handle', 'assigned'));

-- A person can be on Fleet without hosting a Mac. This pin belongs to
-- their account and never moves a machine they borrow.
ALTER TABLE people ADD COLUMN globe_city TEXT NOT NULL DEFAULT '';
ALTER TABLE people ADD COLUMN globe_avatar INTEGER NOT NULL DEFAULT 0;
