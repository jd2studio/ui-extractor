# Website UI Extractor

A browser-based website extraction tool that captures a local copy of a website, including its page structure and linked assets. The Phase 1 build focuses on a simple public demo, visible extraction progress, an approximate time estimate, cancellation, and a responsive light/dark interface.

> **Project status:** Phase 1 prototype. It is suitable for controlled testing, not unrestricted public production use.

## Features in Phase 1

- Public demo access without a mandatory login.
- Extract up to **2 pages per run** in the current demo configuration.
- Uses Playwright to render pages and collect website files.
- Captures HTML and supported resources such as CSS, JavaScript, images, fonts, and media where accessible.
- Shows extraction stage, page/asset progress, elapsed time, and an approximate remaining-time range.
- Allows a running extraction to be cancelled.
- Generates a ZIP of the extracted site when a job completes successfully.
- Provides a browser preview of the extracted site.
- Includes light and dark themes, with the preference saved in the browser.
- Exposes a health-check endpoint at `/health`.

Actual results depend on the target website, access restrictions, client-side rendering, network conditions, and resources that the source site makes available.

## Requirements

For local development:

- Node.js (use a current supported LTS release).
- npm.
- Playwright browser binaries and their required system dependencies.

For deployment, use the included Dockerfile and a host that supports Docker and Chromium/Playwright workloads.

## Run locally

From the project root:

```bash
npm install
npx playwright install chromium
npm start
```

Then open:

```text
http://localhost:3000
```

If Chromium reports missing Linux system libraries, install the Playwright browser dependencies for your operating system or use the included Docker setup.

## Deploy to Render

This repository includes `Dockerfile`, `render.yaml`, and `RENDER-DEPLOY.md` for a Render Docker Web Service deployment.

1. Upload the **contents** of this project folder to the root of a GitHub repository.
2. In Render, create a **New → Web Service** and connect that repository.
3. Choose the Docker deployment/runtime and use the repository's `Dockerfile`.
4. Deploy and wait for the build to complete.
5. Open the generated Render URL and test a small, public website first.

No `APP_USERNAME` or `APP_PASSWORD` environment variables are required for the Phase 1 public demo. See [RENDER-DEPLOY.md](RENDER-DEPLOY.md) for deployment notes and limitations.

## How extraction works

1. The user enters a website URL and selects the available extraction settings.
2. The frontend sends a request to `POST /api/extract`.
3. The server creates a job and runs the extraction through `extractor.js` and Playwright.
4. The frontend polls `GET /api/jobs/:id` to receive job status, progress, logs, and the approximate ETA.
5. When the job completes, the server packages the captured site into a ZIP.
6. The user can download the ZIP from `GET /api/jobs/:id/zip` or open the extracted-site preview.

### Progress and time estimate

The timer measures actual elapsed time. The remaining-time value is an estimate based on observed page and asset progress; it is not a guaranteed completion time. Websites with slow responses, large media, complex scripts, or blocked resources can take longer or produce incomplete results.

### Cancellation

The UI can request cancellation through `POST /api/jobs/:id/cancel`. The server asks the active Playwright browser job to stop. A cancelled run is marked as cancelled; **the current Phase 1 build does not generate a downloadable partial ZIP**.

## API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Health check; returns JSON status. |
| `POST` | `/api/extract` | Starts an extraction job; returns a job ID. |
| `GET` | `/api/jobs/:id` | Reads job status, progress, ETA, and new log entries. |
| `POST` | `/api/jobs/:id/cancel` | Requests cancellation of a running job. |
| `GET` | `/api/jobs/:id/zip` | Downloads the ZIP after successful completion. |
| `GET` | `/preview/:id/...` | Serves the captured website preview. |

## Project structure

```text
ui-extractor/
├── public/
│   └── index.html          # Frontend application
├── server.js               # Express server, job APIs, ZIP and preview routes
├── extractor.js            # Playwright-based extraction engine
├── package.json            # Project scripts and dependencies
├── package-lock.json       # Locked dependency tree
├── Dockerfile              # Container image configuration
├── render.yaml             # Render service configuration
├── RENDER-DEPLOY.md        # Render deployment instructions
├── PRODUCT-ROADMAP.md      # Product direction and future phases
└── README.md               # Project documentation
```

## Current limitations

- The Phase 1 demo is capped at two pages per extraction.
- Authentication, accounts, credits, payments, and the proposed three-day credit refill are **not implemented**.
- Selected-resource-only downloads and separate screenshot export workflows are planned for a later phase.
- A cancelled extraction does not currently produce a partial ZIP.
- Job snapshots are written to `output/_jobs` and restored on start; jobs that were running at restart are marked interrupted. On Render's free tier this folder is ephemeral, so history is lost on redeploy.
- Extracted files are stored on the server's local filesystem. On Render's free service, local files are ephemeral and can be lost after restarts or redeployments; download results promptly.
- Render free resources may be insufficient for large or media-heavy websites.
- The ETA is approximate and can change as more work is discovered.

## Security and responsible use

Only extract websites that you own or have permission to inspect. Respect website terms, copyright, access controls, and applicable laws. Do not use session cookies or other credentials unless you are authorized to access the relevant site.

Before opening this service to unrestricted public use, implement and test at least:

- SSRF protection, including blocking localhost, private, link-local, and cloud metadata addresses, with DNS-rebinding-aware checks.
- Rate limits, per-user/IP quotas, and concurrency limits.
- Strong job isolation and resource/time limits.
- Safe handling of uploaded or extracted content and preview isolation.
- Automatic cleanup and durable storage appropriate to the product.
- Abuse monitoring, operational logging, and clear acceptable-use rules.

## Product direction

The intended product direction is public free access with a future credits-based paid path, both light and dark themes, and user choice between extraction output types. The roadmap is documented in [PRODUCT-ROADMAP.md](PRODUCT-ROADMAP.md). Planned account credits and a three-day refill are proposals for a later phase, not active functionality in this build.

## License

No license has been specified yet. Add a `LICENSE` file before distributing or publishing this project if you intend to grant others reuse rights.

## Phase 2 – extraction choices (initial implementation)

The Phase 2 starter adds an extraction-type selector:

- **Complete website** – captures pages and all supported resource categories.
- **Website source + selected resources** – captures page HTML and only the selected resource categories.
- **Screenshots only** – captures page screenshots without downloading external resource files.
- **Selected resources** – captures the page wrapper and downloads only the selected resource categories.

Resource categories can be selected independently: CSS, JavaScript, images, fonts, and video/audio. Unselected assets are not downloaded by the extractor; references may remain pointed at their original online URLs.

The existing Phase 1 page limit remains in effect (maximum 2 pages per run). Page discovery/sitemap selection, individual asset preview/download, account credits, authentication, and payments are not included in this initial Phase 2 increment yet.

### Phase 2 deployment update

Replace these files in the existing GitHub repository:

- `public/index.html`
- `extractor.js`
- `server.js`

Keep the existing `Dockerfile`, `package.json`, `package-lock.json`, `render.yaml`, and other deployment files unchanged. Commit the changes and allow Render to deploy.

## React frontend update

The Phase 2 interface is implemented as a React 18 application using React hooks and a component-driven UI. The frontend is served from `public/index.html`; no separate frontend build step is required for the current deployment. React and HTM are loaded as browser ES modules from `esm.sh`, so the deployed browser needs internet access to load those frontend libraries. The existing Express API routes and extraction engine remain in place.

For a later production-hardening pass, vendor/bundle the React dependencies locally (for example with Vite) so the UI does not depend on a third-party CDN at runtime.


## Speed optimisation update
- Browser navigation now waits for `domcontentloaded` plus a short settle delay instead of waiting for full `load` and `networkidle` (which can be held open by analytics, chat widgets, and streaming requests).
- Lazy-load scrolling is bounded to a short pass rather than up to 120 scroll steps.
- Lazy scrolling and full-page screenshots are off by default; users can enable them when fidelity matters more than speed.
- Asset request timeouts are shorter, and ZIP compression uses a faster setting to reduce finalisation time.
- These changes prioritise faster, more predictable extraction. Some pages may need the optional lazy-scroll or screenshot settings enabled for a more complete capture.

## React frontend structure (single file, no build step)

The frontend is a single-file React 18 application in `public/index.html` (UI components and styles included). There is no Vite, no JSX and no build step.

- React, ReactDOM and htm are installed from npm and served by Express from `node_modules` at `/vendor/react.js`, `/vendor/react-dom.js` and `/vendor/htm.js`. No CDN is needed for scripts. Only the Google Fonts stylesheet is loaded from the internet; if it is unreachable the UI falls back to system fonts.
- Express serves `public/` and falls back to `public/index.html` for unknown non-API routes.
- Run locally with `npm install` then `npm start` (default port 3000).
- Docker/Render: the Dockerfile only runs `npm install --omit=dev`; there is nothing to build.

## Update — 2026-12-11: Manual page selection

- Added a **Discover website links** action to scan same-origin links on the entered website.
- The discovered list includes the homepage and up to 100 internal page links, with labels and URLs.
- Users can manually select up to two pages before starting extraction.
- When selected URLs are provided, the extractor processes only those URLs instead of automatically crawling the first links it finds.
- Added `POST /api/discover` for page discovery. Existing extraction API and response shape remain compatible.
- The existing two-page maximum is unchanged.
- Job persistence, ZIP generation, preview serving, extraction modes, themes and responsive styling are retained.
- Validation performed: JavaScript syntax checks and static project checks. A live browser extraction and Render deployment must still be tested in the deployment environment.


## Phase 2 Part 3 — Screenshot gallery

Completed extraction results now include a screenshot gallery when full-page screenshot capture is enabled. The gallery supports image previews, a larger viewer, individual screenshot downloads, and downloading selected screenshots as a ZIP. If screenshot capture was disabled, the gallery displays a clear message explaining how to enable it and rerun the extraction.

Validation performed: `node --check server.js` and a separate `node --check` of the browser frontend script passed. A live Playwright extraction and Render deployment have not been verified in this environment.

## Phase 2 Part 4 — Application detection
The page-discovery step now checks the landing page for common authentication indicators and displays safe-use guidance before extraction when login protection appears likely. Detection is heuristic and advisory; it does not guarantee that all protected pages or delayed login flows will be identified. See `PHASE-2-NOTES.md` for details and validation status.


## Phase 5 combined build
See `PHASE-5-COMBINED-SETUP.md` for Supabase configuration, local setup, testing checklist and known limitations.
