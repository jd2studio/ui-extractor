Static public assets are served from this folder.

================================================================
2026-12-11 - Revert React + Vite component conversion to single-file React
================================================================
WHY
  The Vite build (npm run build -> dist/) added a build step and a second frontend toolchain to the
  Render Docker image. The frontend is back to one file that needs no build.

FRONTEND FILES CHANGED
  + public/index.html     NEW (rebuilt): React 18 + htm UI, all CSS inline, ExtractionModes and
                          FeaturesPanel components defined in the same file. App logic, markup and CSS were
                          carried over unchanged from src/App.jsx, src/components/*, src/styles.css.
                          NOTE: the uploaded zip did not contain the old public/index.html, so this file was
                          reconstructed from the Vite sources, not restored from a backup.
  - src/ (App.jsx, main.jsx, components/*.jsx, styles.css)   removed
  - index.html (Vite root entry), vite.config.js             removed

OTHER FILES CHANGED
  server.js      static dir dist -> public; SPA fallback file dist/index.html -> public/index.html;
                 added GET /vendor/{react,react-dom,htm}.js (served from node_modules, whitelisted names).
                 No API route, response format, job logic or extraction logic changed.
  package.json   removed devDependency "vite" and scripts "dev" and "build". react, react-dom and htm stay
                 (they are now served to the browser). Only script left: "start": "node server.js".
  Dockerfile     removed "RUN npm run build && npm prune"; install is now "npm install --omit=dev".
  README.md      replaced the stale "Vite" section; job-persistence limitation corrected.
  extractor.js, render.yaml, .dockerignore: unchanged.

BACKEND
  extractor.js unchanged. server.js API unchanged (/health, POST /api/extract, GET /api/jobs/:id,
  POST /api/jobs/:id/cancel, GET /api/jobs/:id/zip, /preview/:id/...).

TESTS RUN (sandbox, Node 22, Chromium via Playwright 1.63; local test site; production command
`PORT=10000 NODE_ENV=production HOST=0.0.0.0 npm start`)
  PASS  server starts; /health 200; / serves public/index.html; /vendor/*.js 200; path traversal on /vendor blocked
  PASS  React renders, no page errors; 4 mode cards, 5 resource checkboxes, features panel
  PASS  no console errors except Google Fonts (blocked by the sandbox network)
  PASS  all 4 extraction types (complete, source, screenshots, resources) + faithful capture mode: finish,
        logs stream, ZIP downloads (valid zip), preview serves with sandbox CSP
  PASS  progress panel reaches 100% with page/asset counts
  PASS  cancellation: Stop button -> "Extraction stopped", form usable again
  PASS  unknown job -> 404; frontend calls reached POST /api/extract, GET /api/jobs/:id, POST .../cancel, GET .../zip
  PASS  light/dark toggle, saved across reload
  PASS  no horizontal overflow at 1440, 820, 390 and 320 px
  PASS  clean-directory simulation of the Dockerfile steps (npm install --omit=dev, vite not installed, npm start)
  NOT RUN  real "docker build": no Docker daemon in the sandbox. Run it yourself before deploying.
  NOT RUN  anything against a live public website (sandbox network allowlist).
  Bug found and fixed during testing: duplicate "const html" declaration blanked the page.

KNOWN ISSUES
  - Docker image build and the Render deploy itself are unverified (see above).
  - "Screenshots only" saves no screenshot unless "Save full-page screenshots" is ticked: the UI sends
    screenshot=false by default and extractor.js honours it. Pre-existing; not changed in this rollback.
  - Job history: server.js already writes snapshots to output/_jobs and restores them on start (running
    jobs become "interrupted"). Render free-tier disk is ephemeral, so history is lost on redeploy.
    Left untouched, as requested.
  - package-lock.json was not in the uploaded zip. Run "npm install" once and commit the new lock file
    (the old one in your repo still lists vite).
  - Google Fonts is still loaded from fonts.googleapis.com (fonts only).

2026-12-11 update: Added internal-link discovery and manual selection of up to two pages before extraction.

2026-12-19 update — Phase 8 guest page quota (branch: phase-8-guest-ip-limit)
- Added Supabase migration supabase/migrations/20261219_guest_ip_page_limit.sql. It creates a server-only usage table and atomic RPCs for reserving and finalizing guest pages.
- Guest allowance is now designed as a combined maximum of 2 pages per IP in a rolling 24-hour window, not 2 pages per request. Completed pages count for 24 hours; unfinished reservations expire after 30 minutes; failed/cancelled jobs are refunded.
- IP addresses are stored only as HMAC-SHA256 digests. Set optional GUEST_LIMIT_SECRET in Render Environment to a long random secret; if omitted, the server uses SUPABASE_SECRET_KEY. Never expose either secret in the browser.
- Updated server.js to reserve guest pages before starting, finalize on success, and refund on failure/cancellation/interruption.
- Updated public/index.html to display remaining guest pages and the backend's quota error.
- REQUIRED BEFORE DEPLOY: run the migration in Supabase SQL Editor, then set GUEST_LIMIT_SECRET in Render (recommended), deploy this branch, and test two pages, a third-page attempt, expiry, failed/cancelled extraction, and signed-in credit extraction.
- Verification status: GitHub branch edits committed; no live Supabase/Render test or automated test run has been performed. Do not merge/deploy until the migration and quota behaviour are verified.
