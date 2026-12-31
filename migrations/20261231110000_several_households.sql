-- migrate:up
DROP INDEX households_singleton;
ALTER TABLE households ADD COLUMN is_server boolean NOT NULL DEFAULT false;
-- households_singleton allowed one row at most, so this marks the server's household.
UPDATE households SET is_server = true;
CREATE UNIQUE INDEX households_server ON households (is_server) WHERE is_server;

-- migrate:down
-- Refuse rollback while there is more than one household, rather than deleting one.
CREATE UNIQUE INDEX households_singleton ON households ((true));
DROP INDEX households_server;
ALTER TABLE households DROP COLUMN is_server;
