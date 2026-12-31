# Several households on one server

Status: owner decisions recorded 2026-12-31. No code is written yet.

## Why

One Fytorium server should serve one household or many, with each household's plants kept apart. The first case is a new person with their own plants and an iPhone.

## Decided by the owner

- The same server and database serve all households. This works for every instance.
- Each household has its own time zone.
- Members choose when they get notifications.
- One account belongs to one household. Accounts come from the OIDC provider, authentik on the owner's server.
- Joining an existing household needs an invite.
- Households share the daily limits of the external services. Work over a limit can wait for the next days.
- The server admin can technically reach all data in the database and photo storage.

## Approaches

- **Chosen: several households in one database.** Plants, sites, care, photos, weather and invites already carry a household ID. The main blockers are the `households_singleton` index and the login code that relies on it.
- **One copy of Fytorium per household.** Needs no code, but every new household needs its own deployment, address and OIDC client. The owner asked for one instance.

## Design

### H1. New households

- A new setting, `NEW_HOUSEHOLDS`, is `false` by default. Existing servers keep today's behavior: after the first household, an account without an invite is refused.
- With `NEW_HOUSEHOLDS=true`, an account that logs in without an invite, and was never a member, becomes owner of its own new, empty household.
- The OIDC provider decides who can log in. Each server owner limits the Fytorium application to a group of their choice there. Fytorium has no group name in its code or settings and does not check groups. The README explains this next to `NEW_HOUSEHOLDS`.
- An account is identified by OIDC issuer and subject, as today, not by email. An email can change.
- A migration drops `households_singleton`. The existing advisory lock still serializes logins, so one account cannot create two households.

### H2. Invites

- Invites keep working for family and sitters.
- Someone can log in before opening their invite and get an empty household by accident. If they are the only member ever in that household and it has no plants, sites, import review or pending invites, accepting the invite moves them and deletes the empty household. The transaction locks that household row first. The server's household (H4) is never deleted this way.
- In all other cases an active member who opens another household's invite is refused, as today.
- A removed member stays refused until they get a new invite, as today. They do not get a new household.

### H3. Time zone per household

- `households.timezone` is a nullable IANA name. Null means the server's `HOUSEHOLD_TIMEZONE`, so existing households keep their current zone without a data change.
- The owner changes it in Household settings on the web. The page suggests the browser's zone. The server refuses unknown zones with 422.
- `calendarDate` takes the zone as a required argument, so the typecheck finds every caller. Today, Upcoming, late days, photo dates, import, rain and weather all use the household's zone.
- `/api/meta` returns the household's zone. The Android app already reads it from there.
- A zone change clears that household's forecast cache and resolves its open weather events, as a location change does. It keeps the climate cache.
- Stored care times do not change. Their calendar dates are worked out in the new zone, so an old entry close to midnight can move by one day.

### H4. Shared species data

- Species, species names, care source data and reference photos stay shared by the whole server.
- The first household is the server's household, marked by a column on `households`. The migration marks the existing one.
- Only the owner and family of the server's household can add or remove species names, because a name changes for everyone. Other households get 403 with a clear message, and the web hides those controls.
- Care value overrides are already stored per household and stay open to every household's owner and family.

### H5. Notifications

- Reminder time, reminders on or off, weather alerts and completion notices are already saved per member. They stay as they are.
- The push worker works out the local date and time for each household instead of once for the server. A member's 08:00 means 08:00 in their household's zone.

### H6. Shared daily limits

- Perenual and Open Plantbook jobs already wait in Postgres and continue the next day. No change.
- Photo identification is not queued. The person is waiting for the answer, and a queue would have to store their photos. The current "limit reached" message stays.

## Not included

- An account in two households, moving plants between households, or renaming or deleting a household.
- A server admin page that lists households.
- A time zone setting in the Android app. Android owners set it on the web.
- Hiding the species name controls in the Android app for other households. The server still refuses the change.
- The iPhone home screen work. It is a separate pull request after this one.

## Risks

- **Data leaking between households.** H7 tests this before the setting is turned on.
- **Rolling back.** The old code relies on the dropped index to refuse strangers. With the old version on the new database, any account that can log in would get its own household. Before a rollback, restrict who can use the app in the OIDC provider. The index can only be restored while there is one household.

## H7. Checks

- API: two households created through real login. Every route in the policy table that takes an ID or returns household data is called by household B with household A's IDs. The test fails when a route in the table has no case.
- API: `NEW_HOUSEHOLDS` off and on, two simultaneous first logins, invite acceptance from an empty and a non-empty household, and a removed member.
- API: two households in different zones around midnight and a daylight saving change, covering Today, late days, photo dates, forecast requests and reminders. Each reminder is sent once.
- API: species names are refused outside the server's household.
- Existing API tests that drop `households_singleton` themselves are updated.
- Browser: a second account logs in, sees an empty home and sets its time zone.
- README, CONTEXT.md and `api/openapi.yaml` are updated.

## Rollout

1. Merge and deploy with `NEW_HOUSEHOLDS` off. Check the existing household.
2. Check in the OIDC provider that only the intended group may use the Fytorium application.
3. Turn on `NEW_HOUSEHOLDS` in the deployment repository.
4. The new person logs in and sets their time zone.
