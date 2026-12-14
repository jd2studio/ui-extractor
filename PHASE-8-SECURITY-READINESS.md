# Phase 8 — Security & Production Readiness

## Included in this build

### 8A — Deployment and runtime diagnostics
- Added `/health` remains available for Render health checks.
- Removed the Express technology-identifying `X-Powered-By` header.
- Added baseline `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, and `Permissions-Policy` headers.
- Kept the existing application routes and single-file React frontend architecture unchanged.

### 8B — Credit and account safeguards
- The existing server-side Supabase RPC flow remains the authority for registered-user credit reservation, completion and refunds.
- The browser does not receive the Supabase secret key.
- Account queries continue to use the signed-in user's access token and user ID.
- Credit reservation is performed before an authenticated extraction starts; failures/cancellations call the refund RPC.
- **Required external verification:** inspect the existing Supabase SQL functions and RLS policies in the project dashboard. This ZIP does not include the original SQL migration, so it cannot certify their correctness or atomicity.

### 8C — Extraction and API protections
- Added DNS resolution checks and rejection of localhost, private, loopback, link-local, reserved and non-public target addresses.
- Added URL validation to discovery, browser navigations/requests, and remote asset fetches to reduce SSRF exposure, including redirects and subresources.
- Added per-IP/per-endpoint in-memory rate limits: discovery 5 requests/minute and extraction start 3 requests/minute.
- Added a configurable simultaneous extraction cap (`MAX_CONCURRENT_EXTRACTIONS`, default 2).
- Increased newly generated job IDs to 128 bits; old 12-hex IDs remain readable for existing stored jobs.
- Added consistent ownership checks for job status, cancellation, ZIP, screenshot and asset endpoints. Authenticated jobs require the owning Supabase user.
- Existing path-containment checks for downloaded assets and screenshots remain in place.

## Important limitations before public launch

1. Rate limits and concurrency counts are per process and reset on restart. A shared Redis/database limiter is needed for multiple instances and stronger abuse resistance.
2. Render free filesystem storage is ephemeral. Job snapshots and extracted files can disappear on restart/redeploy; use durable object storage before promising persistent history/downloads.
3. Guest allowance is not yet a durable identity-based quota. Browser-local guest controls can be bypassed; enforce guest quotas with a server-side IP/device policy and privacy-aware retention before public launch.
4. The existing SQL RPC definitions were not present in this uploaded ZIP. Review/verify `reserve_extraction_credits`, `complete_extraction`, `refund_extraction_credits`, and `refresh_user_credits`, plus RLS, before enabling public paid usage.
5. The email service remains Supabase's default service; custom SMTP is deferred. Public confirmation email delivery is not ready for unrestricted signup.
6. No live Render, real Supabase, real target-site, browser/device or penetration testing was performed in this build environment.
7. DNS validation reduces SSRF risk but is not a substitute for network-level egress controls. For production, block private/link-local/metadata ranges at the container/network layer too.

## Configuration

Set these in Render Environment (do not commit secrets):

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY`
- Optional: `MAX_CONCURRENT_EXTRACTIONS=2`

Keep the Supabase secret key server-side only. Never put it in `public/index.html` or any browser-exposed variable.

## Local validation

```bash
npm install
node --check server.js
node --check extractor.js
npm start
```

Then verify `/health`, guest discovery, guest extraction, authenticated extraction, cross-account job access denial, cancellation, ZIP/assets/screenshots download, credit reservation/refund and Render restart behaviour.
