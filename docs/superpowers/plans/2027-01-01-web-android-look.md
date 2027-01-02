# Web Android Look Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement your task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The website's main screens look and work like the Android app's.

**Architecture:** The shared part is done and committed on `feat/web-android-look`: theme variables, icons, top bar, tab bar, the More page, and both on every page. Three tasks then restyle the main screens in parallel. The orchestrator merges them.

**Tech Stack:** SvelteKit, Svelte 5, TypeScript, Playwright.

**Spec:** `docs/superpowers/specs/2027-01-01-web-android-look-design.md`

## Global Constraints

- The spec's Rules apply to every task.
- No new dependency. No colour values outside `src/lib/theme.css`; `tests/unit/theme.test.ts` checks this.
- No server, API or database change, except page loads that read existing data. Every new page load keeps the sitter limits.
- Android reference images are in `android/app/src/test/screenshots/`. Do not change anything in `android/`.
- Tests keep what they prove. When a control moves, change how the test reaches it, not what it expects.
- Synthetic test data only. No co-author in commits.

## Shared interfaces (done)

- `theme.css` variables: `--primary --on-primary --selected --on-selected --background --text --muted --card --field --placeholder --outline --divider --error --on-error --receipt --on-receipt --receipt-action`, plus the classes `.button`, `.icon-button` and `.visually-hidden`.
- `Icon.svelte`: `{ name: IconName; size?: number }`. Add icons to its `paths` object, one per line, in alphabetical order.
- `TopBar.svelte`: `{ title: string; back?: { href: string; label: string }; actions?: Snippet }`. It renders the page's only `h1`.
- `TabBar.svelte`: shown by the root layout when `data.role` is set. 80 px high, fixed at the bottom.

## Review Focus

- A second tap while a request is running must not complete a task twice.
- A failed request keeps the row's state and says why.
- Long plant and site names at 360 px wide must not push the round button off the row.
- A batch receipt names the whole batch, and its Undo reverses the whole batch.
- A sitter never sees a link or control they may not use.

### Task 1: Today, Upcoming and care rows

**Files:**
- Create: `src/lib/TaskRow.svelte`, `src/lib/Receipt.svelte`, `src/lib/PlantCare.svelte`
- Modify: `src/lib/Today.svelte`, `src/lib/HomeFeed.svelte`, `src/lib/WeatherBanner.svelte`, `src/routes/+page.svelte`, `src/routes/upcoming/+page.svelte`, and in `src/routes/plants/[id]/` only the page load, the sitter block, the `Handle all tasks` block and the two loops that list tasks
- Test: `tests/browser/{tasks,task-handling,all-tasks,custom-tasks,feed,feed-followups,weather,sharing,notifications,new-household}.spec.ts`

- [ ] Top bar like `a15-mixed-groups-light.png`: title `Today` or `Upcoming`, Task view and, for owner and family, Add plant. Below it a Today/Upcoming switch made of two links, `aria-current` on the open one.
- [ ] One card per section with its heading, and rows as in `a15-many-photos-late-light.png`: round cover photo or initial, late pill (`7d late`, `2mo late` from 60 days), name, site line, snooze button, round check button. Upcoming groups by day with Today, Tomorrow or `Thursday 19 Nov`.
- [ ] Accessible names of the buttons: `Done`, `Undo`, `Snooze 2 days`. The row keeps its `article` with `data-task-type` and its label. A completed row shows a filled check whose name is `Undo`, or `Undo all N` for a batch.
- [ ] Owner and family get `Handle all tasks` on each Today care-type card with pending due or late tasks, through the existing `POST /api/tasks/:taskType/complete-all`.
- [ ] After each action a receipt appears above the tab bar for 10 seconds with the server's wording and Undo. It has `role="status"` and never covers the row it is about.
- [ ] Task view opens in a `<dialog>` with Sort, Filter and Show others' completed tasks, keeping their labels and `Save task view`.
- [ ] The feed cards, the home screen hint and the empty states (`Add your first plant` with Add plant and Import for the owner, `Nothing to do today`, and the sitter's text) use the same card style.
- [ ] `PlantCare.svelte` shows the plant page's Care rows with `TaskRow`, with Skip and, for owner and family on Repot, `Repot with new pot and soil`. Skip moves there from Today. Sitters get the same rows through the existing `GET /api/plants/:id/tasks`.

### Task 2: Plants and the plant page

**Files:**
- Modify: `src/lib/PlantList.svelte`, `src/lib/Thumbnail.svelte`, `src/lib/PlantRestore.svelte`, `src/routes/plants/+page.svelte`, `src/routes/plants/graveyard/+page.svelte`, `src/routes/sites/[id]/+page.svelte`, and `src/routes/plants/[id]/+page.svelte` except the parts Task 1 owns
- Test: `tests/browser/{plants,lifecycle,sites,species-picker,identification,names}.spec.ts`

- [ ] Plants like `native-plants-list-light.png`: top bar with Add plant and a menu holding Sites and Graveyard, search, then a photo grid grouped by site with name and site under each photo. Two columns at 360 px, more when wider.
- [ ] Plant page like `native-plants-detail-light.png`: top bar with back, edit (`Plant settings`) and a menu with Journal and Repot. Full-width cover photo or initial, name, species, site with the place icon. Then Care (Task 1), photos, Species and site, Based on, attributes and history as cards.
- [ ] Regions keep their names: `Care history`, `Based on`, `Species and site`, `Pot and plant attributes`.

### Task 3: Journal, photos and screenshots

**Files:**
- Modify: `src/lib/PhotoUpdates.svelte`, `src/lib/PhotoUpdateForm.svelte`, `src/routes/journal/+page.svelte`, `src/routes/plants/[id]/updates/+page.svelte`
- Create: `tests/browser/look.spec.ts`
- Test: `tests/browser/{photos,iphone}.spec.ts`

- [ ] Journal cards like `a06-journal-light.png`: photo first at 4:3 from the existing `/display` route, then plant link and date, cover, health and note. A menu per card holds Use as cover and Delete photo update.
- [ ] The add form shows the chosen photo at 4:3 with Take photo and Choose photo.
- [ ] `look.spec.ts`: the tab bar shows the right tabs for owner, family and sitter with the current one marked; no sideways scrolling on the main pages at 360 px in light and dark; every button and link in the tab bar and top bar is at least 48 px; and with `PLAYWRIGHT_KEEP_ARTIFACTS=1` it saves screenshots of Today, Upcoming, Plants, a plant page, Journal and More in light and dark with several synthetic plants and generated photos.

### Task 4: Merge, check and show (orchestrator)

- [ ] Merge the three branches, run all browser tests and the API suite in CI, and update `README.md` and `CONTEXT.md`.
- [ ] One independent review.
- [ ] Show the owner the screenshots next to the Android images. Merge and deploy only after a yes.
