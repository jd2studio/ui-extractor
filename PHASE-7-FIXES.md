# Phase 7 — Login, dashboard, responsive fixes + logo

## Fixed
- **Sign-in did nothing for signed-out users.** The auth modal was rendered inside the signed-in layout only. It now renders for everyone (sign in, create account, forgot/reset password).
- **Guest extractor was unreachable.** The public preview (2 pages) now shows the extractor directly; the "sign in to continue" dead end is gone.
- **Mobile could not scroll** (≤480px): the app frame clipped content at one screen height. Phones now use normal page scroll with a bottom tab bar.
- **Signed-out layout had no padding/max-width** (a later `.shell{padding:0}` rule broke it). It has its own container now.
- **Tablet layout** (761–900px) kept a 300px side card; it now stacks below 1100px and the sidebar collapses to an icon rail.
- **Light theme:** dashboard panels were hard-coded dark; "Preview extracted page" was white-on-white. Everything now uses theme variables.
- Auth success messages (e.g. "confirmation email sent") were shown in red. They now show as success.
- Flash of the signed-out page while the session loads: replaced by a loading screen.
- Credits were stale after an extraction: the account refreshes when a job finishes.
- Page scroll reset on navigation now targets the real scroll container.
- Page limit text ("up to 2 pages") now reflects guest vs signed-in.
- supabase-js is now served locally (`/vendor/supabase.js`, new dependency `@supabase/supabase-js`) instead of from a CDN. Run `npm install`.

## UI
- Real stat cards, tables (semantic `<table>`), SVG icons, readable type sizes (11–14px instead of 8–10px).
- Auth modal: tabs, show/hide password, autocomplete attributes, labelled fields, Escape to close.
- Theme toggle in the top bar; Dark/Light switch in Settings.

## Logo
Capture Pointer icon + wordmark. Files in `public/`:
`logo-icon.svg`, `logo-horizontal-{light,dark}.svg`, `logo-horizontal-tagline-{light,dark}.svg`,
`favicon.svg`, `favicon-32.png`, `apple-touch-icon.png`, `icon-512.png`. Wordmark text is outlined (no font needed).

## Tested
Headless Chrome with a mocked Supabase session, guest and signed-in, at 1440, 1024, 820 and 390px, dark and light:
no console errors, no horizontal overflow, sign-in modal opens, pages scroll on phones.
**Not tested:** real Supabase login, a live extraction, Render deploy.
