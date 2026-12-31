import { error } from '@sveltejs/kit';
import { now } from './clock';
import { config } from './config';
import { db, withTransaction } from './db';

// Intl and Postgres both convert dates, so both must know the name.
async function knownZone(name: string) {
  try { new Intl.DateTimeFormat('en', { timeZone: name }); }
  catch { return false; }
  return !!(await db().query('SELECT name FROM pg_timezone_names WHERE name = $1', [name])).rowCount;
}
export async function setTimezone(household: string, value: unknown): Promise<{ timezone: string }> {
  if (typeof value !== 'string' || !await knownZone(value)) error(422, 'Choose a valid time zone.');
  await withTransaction(async (client) => {
    const { rows: [current] } = await client.query('SELECT COALESCE(timezone, $2) AS timezone FROM households WHERE id = $1 FOR UPDATE', [household, config().householdTimezone]);
    await client.query('UPDATE households SET timezone = $2 WHERE id = $1', [household, value]);
    if (current.timezone === value) return;
    // The new revision refuses answers still being fetched for the old zone.
    const { rows: [{ location_revision }] } = await client.query('UPDATE households SET location_revision = location_revision + 1 WHERE id = $1 RETURNING location_revision', [household]);
    await client.query("DELETE FROM weather_cache WHERE household_id = $1 AND kind = 'forecast'", [household]);
    // Climate does not depend on the zone. Without data, a refused first fetch must not wait a month for its retry.
    await client.query("UPDATE weather_cache SET location_revision = $2, attempted_at = CASE WHEN data IS NULL THEN NULL ELSE attempted_at END WHERE household_id = $1 AND kind = 'climate'", [household, location_revision]);
    await client.query('UPDATE weather_events SET resolved_at = $2 WHERE household_id = $1 AND resolved_at IS NULL', [household, now()]);
  });
  return { timezone: value };
}
