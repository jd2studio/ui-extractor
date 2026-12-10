# Website UI Extractor — Phase 1 (Render test deployment)

This package serves the UI, extraction API, and extracted-site preview from one Render Docker Web Service.

## Deploy

1. Upload the **contents** of this folder to the root of your GitHub repository.
2. In Render, choose **New → Web Service** and connect the repository.
3. Select the Docker runtime / Dockerfile deployment. `render.yaml` uses `./Dockerfile`.
4. Choose a plan suitable for the test workload and deploy.
5. No `APP_USERNAME` or `APP_PASSWORD` variables are required in this Phase 1 public demo.

## Phase 1 changes

- Public demo access without HTTP Basic Auth.
- Maximum 2 pages per extraction in the current demo.
- Elapsed timer and a live estimated remaining-time range. The ETA is calculated from observed page/asset work and is approximate; it is not a guaranteed finish time.
- Real cancellation endpoint that closes the active Playwright browser and stops the job.
- Live progress stage, page counts and asset counts.
- Light/dark theme toggle with saved preference in the browser.

## Important limitations

- This is a Phase 1 prototype, not yet ready for unrestricted public launch. Before opening it broadly, add rate limits, per-user quotas, SSRF/private-network protections, concurrency limits, job persistence/cleanup, and abuse monitoring.
- Render free instances have limited RAM/CPU; Chromium may fail on large pages.
- The filesystem is ephemeral. Download ZIPs promptly; files can disappear after restarts or redeploys.
- Cancellation stops the active browser job. A cancelled run does not currently create a downloadable partial ZIP.
- Authentication, credits, payment and the 3-day credit refill are intentionally deferred to a later phase.

## Local development

`npm install` then `npm start`.
