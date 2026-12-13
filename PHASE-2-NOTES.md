# Phase 2 – Initial implementation notes

## Included in this increment
- Extraction type selector: complete website, source + selected resources, screenshots only, selected resources.
- Resource category selection: CSS, JavaScript, images, fonts, video/audio.
- Backend filters asset downloads by selected category.
- Screenshot-only mode avoids external asset downloads while retaining the page capture and screenshot in the ZIP.
- Result metadata identifies the chosen extraction type and resource categories.

## Still planned for Phase 2
1. Sitemap and link-based page discovery with a selectable page list.
2. Asset inventory with previews, file sizes, checkboxes, and individual downloads.
3. Separate screenshot gallery and direct screenshot download.
4. Login-protected application detection and safe guidance modal.
5. Account system, credit ledger, 3-day refill schedule, and payment top-ups.

## Important behaviour
The current extractor still packages HTML page files as a local wrapper in all modes. “Screenshots only” means no external assets are downloaded; it does not mean the ZIP contains only PNG/JPEG files. “Selected resources” filters the resource categories downloaded, but it is not yet a standalone asset-picker UI.

The Phase 1 page cap (maximum 2 pages per extraction) remains unchanged. No authentication or payment processing has been enabled.

## Phase 2 Part 2 — Asset preview and downloads
- Added an asset inventory to the completed extraction result.
- Shows image thumbnails where supported, asset names, categories and file sizes.
- Users can filter by asset category.
- Users can download one asset or select multiple assets and download them as a ZIP.
- Full website ZIP and website preview remain available.
- Validation: server and frontend JavaScript syntax checks passed. Live extraction/deployment still requires testing.


## Phase 2 Part 3 — Screenshot gallery
- Added a dedicated screenshot gallery to completed extraction results.
- Displays captured full-page screenshots with page title/URL and file size.
- Added a larger image viewer, individual screenshot downloads and multi-select ZIP downloads.
- Screenshot files are read only from the extraction's `_extractor/screenshots` directory, with path containment checks on downloads.
- If screenshot capture was disabled, the gallery explains how to enable it and rerun extraction.
- Existing full website ZIP, asset browser, page discovery and preview remain available.
- Validation: Node.js syntax checks passed for the backend and frontend script. Live Playwright extraction and Render deployment still require verification.

## Phase 2 Part 4 — Application detection and safe guidance
- Page discovery now inspects the landing page for password fields, username/email + password forms, authentication-style URLs, and HTTP 401/403 responses.
- Returns a heuristic detection summary with confidence and signals; the frontend displays this result after link discovery.
- If authentication appears likely, users see a guidance dialog before starting extraction. It explains what cannot be extracted from private applications and warns users to protect session cookies and never share passwords.
- Users may go back or explicitly acknowledge the warning and continue.
- Detection is advisory, not a security boundary or guarantee. It checks only the initial page and may miss delayed authentication flows or protected subpages.
- Validation: backend and extracted frontend JavaScript syntax checks passed. Live Playwright and Render tests remain outstanding.
