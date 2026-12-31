# Several Households Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One Fytorium server serves many separate households, each with its own time zone.

**Architecture:** Household data already carries `household_id`. The request identity gains the household's time zone, and every date calculation takes that zone as a required argument. Login creates a household for a new account when `NEW_HOUSEHOLDS=true`. Species data stays shared, and only the server's household edits species names.

**Tech Stack:** SvelteKit, TypeScript, PostgreSQL with dbmate migrations, Vitest with Testcontainers, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-31-several-households-design.md`

## Global Constraints

- `NEW_HOUSEHOLDS` is `false` by default. Only the exact value `true` turns it on.
- `households.timezone` is nullable. Null means `HOUSEHOLD_TIMEZONE`.
- An account is identified by OIDC issuer and subject, never by email.
- No OIDC group name appears in code, settings, tests or docs. The provider decides who can log in.
- `/api/me` and `/api/meta` keep their current response fields. No Android change.
- No new dependency.
- Tests use synthetic data only. Commits have no co-author.
- Follow `docs/agent-workflow.md`. API and browser tests need Docker. Where Docker is missing, run typecheck and unit tests locally and the API tests in CI on the draft pull request.

## Review Focus

- A family member logs in before opening their invite: the invite must still work (Task 3).
- Two households are on different calendar dates at the same moment: each sees its own Today and gets its own reminder (Task 1).
- The owner changes the zone while a forecast is being fetched: the old answer must not be stored (Task 2).
- The same new account logs in twice at the same moment: one household, not two (Task 3).
- A household ID mix-up in a write, not only in a read: A's data must be unchanged after B's attempts (Task 4).

---

### Task 1: Every date uses the household's zone

**Files:**
- Create: `migrations/20261231100000_household_timezone.sql`
- Modify: `src/lib/server/clock.ts`, `auth.ts`, `app-auth.ts`, `tasks.ts`, `photos.ts`, `plants.ts`, `plant-lifecycle.ts`, `planta/import.ts`, `planta/commit.ts`, `weather/cache.ts`, `weather/events.ts`, `weather/open-meteo.ts`, `weather/worker.ts`, `notifications/worker.ts` (all in `src/lib/server/`)
- Modify: `src/routes/api/me/+server.ts`, `src/routes/api/meta/+server.ts`, `src/routes/__test/push-worker/+server.ts`, `src/routes/settings/notifications/+page.server.ts`, and the routes that call the changed functions
- Test: `tests/api/household-timezone.test.ts` (new), existing unit tests with `Identity` literals

**Interfaces:**
- Produces: `Identity['household']` is `{ id: string; name: string; timezone: string }`. `timezone` is `COALESCE(h.timezone, config().householdTimezone)`, never null.
- Produces: `calendarDate(at: Date | string, timezone: string): string`, `photoToday(timezone: string): string`, `fetchForecast(location: HouseholdLocation, timezone: string)`.
- Produces: `type HouseholdZone = Pick<Identity['household'], 'id' | 'timezone'>`, exported from `auth.ts`. It replaces the `household: string` parameter of `schedulePlantTasks`, `plantTasks`, `taskWeather`, `weatherReport`, `reconcileWeatherEvents`, `moveToGraveyard`, `speciesChanges`, `readPlant` and `stageImport`. Other functions keep their string parameter.

- [ ] **Step 1: Write the migration.** Up: `ALTER TABLE households ADD COLUMN timezone text;`. Down drops the column.
- [ ] **Step 2: Write the failing tests** in `household-timezone.test.ts`, with `createApiHarness({ testClock: true, weather, appEnv: { HOUSEHOLD_TIMEZONE: 'Europe/Oslo' } })`. Set zones directly in the database. Drop `households_singleton` in setup, as other API tests do today, and move a second member into household B. Set the clock to `2030-01-15T22:30:00Z`, which is 23:30 in Oslo and 00:30 the next day in Athens.
  - `a household without a zone uses the server zone`: `/api/meta` gives `timezone: 'Europe/Oslo'`, `today: '2030-01-15'`.
  - `households in different zones have different days`: household B with `Europe/Athens` gets `today: '2030-01-16'` from `/api/meta` and from `/api/tasks?view=today`. The same task due on 2030-01-15 is 0 days late for A and 1 day late for B.
  - `photo and watering dates follow the household day`: `taken_on` and `last_watered_on` of `2030-01-16` return 422 for A and 201 for B.
  - `the forecast request uses the household zone`: the fake weather server receives `timezone=Europe/Athens` for B.
  - `reminders follow the household clock and are sent once`: both members set 08:00. At `2030-01-16T06:00:00Z` only B gets one push. At `07:00:00Z` A gets one, and B gets no second one. Repeat across the change to summer time on 2030-03-31, where 08:00 is 05:00Z in Athens and 06:00Z in Oslo.
  - `me does not expose the zone`: `/api/me` `household` has exactly the keys `id`, `name`, `owner_name`.
- [ ] **Step 3: Run them.** `./scripts/gate server tests/api/household-timezone.test.ts`. Expected: FAIL, both households report 2030-01-15.
- [ ] **Step 4: Implement.** Make the zone argument of `calendarDate` required and follow the typecheck errors. Do not give it a default. The two SQL calls with `AT TIME ZONE` in `tasks.ts` and `planta/commit.ts` take `identity.household.timezone`. `api/me` lists its household fields instead of spreading the identity.
- [ ] **Step 5: Implement the workers.** The weather worker selects each household's effective zone. `runPushWorkerOnce` selects the distinct effective zones, then runs the existing member query once per zone, with that zone's local time and date and a filter on the zone.
- [ ] **Step 6: Confirm that no server-wide date is left.** `git grep -n householdTimezone -- src` lists only `config.ts` and the places that build the effective zone.
- [ ] **Step 7: Run** `./scripts/gate server tests/api/household-timezone.test.ts tests/api/tasks.test.ts tests/api/task-handling.test.ts tests/api/weather.test.ts tests/api/push-daily.test.ts tests/api/planta-dates.test.ts tests/api/meta.test.ts`. Expected: `GATE OK server`.
- [ ] **Step 8: Commit** `feat(server): each household has its own time zone`.

### Task 2: The owner sets the time zone

**Files:**
- Create: `src/lib/server/household-timezone.ts`, `src/routes/api/household/timezone/+server.ts`, `src/lib/HouseholdTimezoneForm.svelte`
- Modify: `src/lib/server/policy.ts`, `src/routes/settings/+page.server.ts`, `src/routes/settings/+page.svelte`, `api/openapi.yaml`, `tests/api/sharing-coverage.test.ts`
- Test: `tests/api/household-timezone.test.ts`

**Interfaces:**
- Consumes: `Identity['household'].timezone` from Task 1.
- Produces: `setTimezone(household: string, value: unknown): Promise<{ timezone: string }>` and `PUT /api/household/timezone` with body `{ "timezone": "Europe/Athens" }`, returning 200 with the same shape. Policy: `owner`. Coverage row: `{ PUT: ownerOnly(422) }`.

- [ ] **Step 1: Write the failing tests.**
  - `the owner sets the zone and today changes at once`: PUT returns 200 and `/api/meta` shows the new zone and date.
  - `unknown zones are refused`: `'Mars/Base'`, `''`, `null` and `5` return 422 with `Choose a valid time zone.`
  - `family and sitters cannot change the zone`: 403.
  - `a zone change refreshes the forecast and keeps the climate`: the forecast row is gone, the climate data is still there, and open weather events are resolved.
  - `a forecast fetched for the old zone is not stored`: hold the fake forecast answer, change the zone, release it. The old answer is not in `weather_cache`.
  - `a climate fetch interrupted by a zone change is retried`: the next worker tick requests climate again.
- [ ] **Step 2: Run** `./scripts/gate server tests/api/household-timezone.test.ts`. Expected: FAIL with 404 on the new route.
- [ ] **Step 3: Implement `setTimezone`.** Accept a string only if `Intl.DateTimeFormat` accepts it and `pg_timezone_names` has that exact name. Both use it. When the zone changes, in one transaction: update the zone, add 1 to `location_revision`, delete the forecast cache row, resolve open weather events, and set the climate row to the new revision. If the climate row has no data, also set its `attempted_at` to null, otherwise the worker waits a month.
- [ ] **Step 4: Implement the form** on Household settings, owner only: a labelled `<select>` from `Intl.supportedValuesOf('timeZone')` that always includes the current zone. When the browser's zone differs, show a button `Use this device's time zone (<zone>)`, which selects it. Text: `Due dates and reminders use this time zone.` Follow the busy, error and saved messages of `WeatherLocationForm.svelte`.
- [ ] **Step 5: Run** `./scripts/gate server tests/api/household-timezone.test.ts tests/api/sharing-coverage.test.ts tests/api/openapi.test.ts`. Expected: `GATE OK server`.
- [ ] **Step 6: Commit** `feat(web): owners choose their household's time zone`.

### Task 3: New accounts get their own household

**Files:**
- Create: `migrations/20261231110000_several_households.sql`, `tests/api/new-households.test.ts`
- Modify: `src/lib/server/config.ts`, `src/lib/server/auth.ts`, `src/lib/server/household.ts`, `src/routes/auth/not-member/+page.server.ts`
- Modify: every API test that runs `DROP INDEX households_singleton` or recreates it. Find them with `git grep -l households_singleton -- tests`.

**Interfaces:**
- Produces: `config().newHouseholds: boolean`. Column `households.is_server boolean NOT NULL DEFAULT false`, with at most one true row.
- Produces: `releaseEmptyHousehold(client: pg.PoolClient, memberId: string, household: string): Promise<boolean>` in `household.ts`. It locks the household row `FOR UPDATE` and returns true only if the household may be deleted. It deletes nothing.

- [ ] **Step 1: Write the migration.** Up: drop `households_singleton`, add `is_server`, set it to true for the existing household, create `CREATE UNIQUE INDEX households_server ON households (is_server) WHERE is_server`. Down: drop the index and column and recreate `households_singleton`. Down fails when there is more than one household, which is intended.
- [ ] **Step 2: Write the failing tests.** The default harness covers the setting off. A second harness sets `appEnv: { NEW_HOUSEHOLDS: 'true' }`.
  - Off: the first account becomes owner of the server's household. A second account without an invite goes to `/auth/not-member` and no household row is added.
  - On: a second account becomes `owner` of a different household, with no plants and `is_server` false. The Android login (`appLogin`) does the same and returns a `code`.
  - On: two simultaneous logins of one new account leave one new household and one member.
  - On: an owner of an empty household opens a family invite and becomes `family` in the inviting household. The empty household is gone.
  - On: the same with one site, one plant, a pending invite or a second member is refused, and nothing changes.
  - On: the owner of the server's household is refused even when it is empty.
  - On: a removed member without an invite is still refused and gets no household.
- [ ] **Step 3: Run** `./scripts/gate server tests/api/new-households.test.ts`. Expected: the "On" tests FAIL.
- [ ] **Step 4: Implement login.** Inside the existing advisory lock, an unknown account without an invite creates the server's household if there is none, creates a normal one if `newHouseholds` is true, and is refused otherwise.
- [ ] **Step 5: Implement the invite move.** A household may be deleted when it is not the server's, the member is its only row in `members` including removed ones, and it has no rows in `plants`, `sites`, `custom_tasks`, `import_staging`, `care_actions`, `care_events` or `photo_updates`, and no pending invite. Then move the member with the invite's role, set `completion_notices_enabled` to false, delete the old household's used or expired `household_invites`, and delete the household. Sitter shares are added by the existing code.
- [ ] **Step 6: Change the refusal text** to `Not a member. Ask the owner for an invite.` Update tests that check the old text.
- [ ] **Step 7: Update the tests that dropped the index.** Remove the drop and recreate lines only. Keep their assertions.
- [ ] **Step 8: Run** `./scripts/gate server tests/api/new-households.test.ts tests/api/login.test.ts tests/api/sharing.test.ts tests/api/app-login.test.ts` plus each file changed in Step 7. Expected: `GATE OK server`.
- [ ] **Step 9: Commit** `feat(server): new accounts can get their own household`.

### Task 4: Prove that households stay separate

**Files:**
- Create: `tests/api/household-isolation.test.ts`
- Modify: any query the test proves wrong

**Interfaces:**
- Consumes: `NEW_HOUSEHOLDS=true` and real login from Task 3.
- Produces: `cases: Record<string, Case>` keyed by `METHOD /route`, for example `GET /api/plants/[id]`. A case is one of: foreign ID with expected 404, or 409 or 422 where the route already answers that; list or page that must not contain A's data; or `shared` with a one-line reason.

- [ ] **Step 1: Write the test.** Use `photos: true`. Household A, through the API, has a site, a plant, a custom task, a photo, a care event, a batch, a pending invite, a second member, a push device, a location and a Planta import review. Every name in A contains `HOUSEHOLD-A-ONLY`. Household B logs in through real login with one plant of the same species.
  - `every policy route has a case`: compare the keys of `cases` with the routes found on disk, the same way `sharing-coverage.test.ts` does. A new route without a case fails.
  - `B cannot reach A through <route>`: B's owner calls the route with A's IDs in the path and, for writes, a valid body with A's IDs. The status matches the case. The response body never contains `HOUSEHOLD-A-ONLY` or any of A's IDs, except an ID that B sent.
  - `A is unchanged after B's attempts`: the rows of A in every table with a `household_id` column, found through `information_schema.columns`, are the same before and after. Compare A's stored photo objects too.
  - `care overrides stay in their household`: A's override for the shared species does not change B's schedule.
  - `notices stay in their household`: a completion in A sends no push to B.
- [ ] **Step 2: Run** `./scripts/gate server tests/api/household-isolation.test.ts`. Expected: PASS where the code is already right. Treat each failure as a real leak: fix the query, not the test.
- [ ] **Step 3: Check that the test can fail.** Remove `AND p.household_id = $2` from `getPlant` for one run and confirm FAIL. Put it back with the edit tool.
- [ ] **Step 4: Commit** `test(api): every route keeps households separate`.

### Task 5: Only the server's household edits species names

**Files:**
- Modify: `src/lib/server/auth.ts`, `src/lib/server/app-auth.ts`, `src/lib/server/policy.ts`, `src/lib/server/notifications/worker.ts`, `src/routes/species/[gbifKey]/+page.server.ts`, `src/routes/species/[gbifKey]/+page.svelte`
- Test: `tests/api/new-households.test.ts`, `tests/unit/policy.test.ts`

**Interfaces:**
- Consumes: `households.is_server` from Task 3.
- Produces: `Identity['household'].isServer: boolean`, not returned by `/api/me`. Policy action `'names'`: refuses sitters like `edit`, and refuses other households with 403 `Species names are shared by the whole server. Only the server's household can change them.`

- [ ] **Step 1: Write the failing tests.** In household B, POST `/names` and DELETE `/names/[id]` return 403 with that message and leave `species_names` unchanged. POST `/names/refresh` still returns 202, because it only fetches public names again. In A, owner and family can still add and remove names. B's species page has no `Add name` or `Remove` button.
- [ ] **Step 2: Run** `./scripts/gate server tests/api/new-households.test.ts`. Expected: FAIL, B gets 201.
- [ ] **Step 3: Implement** the action and use it for `/api/species/[gbifKey]/names` and `/api/species/[gbifKey]/names/[id]`. The page load returns `canEditNames`, which controls the add form and the Remove buttons. Refresh stays under `canEdit`.
- [ ] **Step 4: Run** `./scripts/gate server tests/api/new-households.test.ts tests/api/names.test.ts tests/api/sharing-coverage.test.ts tests/api/household-isolation.test.ts`. Expected: `GATE OK server`.
- [ ] **Step 5: Commit** `feat(server): only the server's household edits shared species names`.

### Task 6: Browser test and docs

**Files:**
- Create: `tests/browser/new-household.spec.ts`
- Modify: `compose.yaml`, `README.md`, `CONTEXT.md`, `android/README.md` if it states one household per server

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the browser test.** With `NEW_HOUSEHOLDS: "true"` on the app in `compose.yaml`: a new synthetic account logs in and sees `No plants yet`, sets `Europe/Athens` in Household settings, reloads and still sees it, and the notifications page shows `Time zone: Europe/Athens`. The first account's plants are not listed. Existing browser tests that expect a refused stranger move to the API tests from Task 3.
- [ ] **Step 2: Run** `./scripts/gate browser`. Expected: `GATE OK browser`.
- [ ] **Step 3: Update the docs.** README: `NEW_HOUSEHOLDS`, its default, that the OIDC provider must limit the Fytorium application to the server owner's chosen group before turning it on, the time zone setting and its API, shared daily limits, and the rollback warning from the spec. CONTEXT.md: the Household, Name index and Due date entries. Remove the statements that one instance serves one household and that strangers are always refused.
- [ ] **Step 4: Commit** `docs: several households on one server`.
- [ ] **Step 5: Run the full checks** once, by CI on the draft pull request plus `./scripts/gate browser` on a machine with Docker.
