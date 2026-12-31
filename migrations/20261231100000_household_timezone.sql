-- migrate:up
-- Null means the server's HOUSEHOLD_TIMEZONE.
ALTER TABLE households ADD COLUMN timezone text;

-- migrate:down
ALTER TABLE households DROP COLUMN timezone;
