# The website looks like the Android app

Status: approved by the owner on 2027-01-01 (option W1, main screens first).

## Why

iPhone users install the website on their home screen. It still has the old orange look and text links, while the Android app was redesigned. The two should look like one product.

## Goals

- L1. Every page uses the Android colours from `Theme.kt`, light and dark, following the device setting.
- L2. Every logged-in page has a tab bar: Today, Plants, Journal, More. Sitters have no Journal and no Plants list, as their permissions allow today. The bar respects the iPhone's bottom safe area.
- L3. Today and Upcoming match Android: a Today/Upcoming switch, one rounded card per section, rows with a round photo, late pill, snooze button and round check button. A receipt with Undo appears after each action.
- L4. Plants is a photo grid grouped by site, with search, Add plant and a menu that holds Sites and Graveyard.
- L5. The plant page has the large cover photo, name, species and site, then Care rows with the same controls as Today plus Skip. Based on, attributes and history follow.
- L6. Journal shows photo-first cards.
- L7. More is a new page with the rows of Android's More page that exist on the web, and Log out.
- L8. Settings, members, forms, import, sites and species pages get the colours and the tab bar. Their layout stays.
- L9. On a wide screen the same design is centred, at most 42rem wide.

## Not included

- Offline use, pull to refresh, page transitions, and the Android app itself.
- New layouts for the pages in L8. They can follow later.
- Server, API and database changes, except page loads that read existing data.

## Rules

- No new dependency. Icons are inline SVG in one file.
- Colours are CSS variables in one file. Pages contain no colour values of their own.
- Every control is at least 48 by 48 px, has an accessible name and a visible focus ring. Text contrast is at least 4.5:1 in both themes.
- Accessible names that browser tests and screen reader users rely on stay: `Done`, `Undo`, `Snooze 2 days`, `Skip`, `Plants`, `Add plant`, and the labels of form fields. Where a control moves, its test follows it. Assertions are not weakened.
- Receipts use the server's words and counts, as `batchScope` does today.
- Sitters see nothing new. Their page data stays limited by `sitterView`.

## Approaches

- **Chosen: restyle the existing Svelte pages.** Same data, same API, one shared layout and one file of colours.
- **A component library such as Material Web.** A new dependency and its own look to fight, for about ten components.
- **Port the Android screens to one shared codebase.** That is the migration the owner stopped.

## Checks

- All browser tests in both projects, in CI on a temporary branch, because pull request CI does not run them.
- New browser checks: tab bar per role, dark theme, no sideways scrolling on a phone in both themes, contrast of the theme colours.
- Screenshots of the main screens in light and dark, next to the Android reference images, shown to the owner before anything goes live.
- One independent review.
