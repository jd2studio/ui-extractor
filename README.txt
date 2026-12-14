
2026-12-11 — Phase 2 Part 2: Asset Preview & Individual Downloads
- Added an asset library to the completed extraction results.
- Asset inventory is read from the extraction manifest and displays file name, category and size.
- Image assets show inline thumbnails when available.
- Added category filtering, individual asset downloads, and multi-select ZIP download.
- Existing full-site ZIP and extracted-site preview remain available.
- Added server-side manifest-index validation and path containment checks for asset downloads.
- Validation performed: Node.js syntax checks passed for server.js and the browser frontend script.
- Live website extraction and Render deployment have not yet been verified in this environment.


2026-12-11 — Phase 2 Part 3: Screenshot Gallery
- Added a screenshot gallery to the completed extraction results.
- Supports full-size preview, individual screenshot download and selected screenshots ZIP.
- Screenshots are shown only when full-page screenshot capture was enabled for the extraction.
- Existing page discovery, manual page selection, asset browser, full ZIP and preview are preserved.
- Backend and frontend JavaScript syntax checks passed. Live extraction and Render deployment still need verification.

2026-12-13 — Phase 2 Part 4: Application Detection & Safe Guidance
- Extended the existing page-discovery request to inspect the landing page for likely authentication signals.
- Checks for password fields, username/email + password forms, authentication-style routes, and HTTP 401/403 responses.
- Reports a cautious heuristic result with detected signals, confidence label, final URL and HTTP status.
- Added an inline website-check summary and a confirmation guidance dialog before extraction when login protection appears likely.
- Guidance explains extraction limitations for authenticated applications and warns users not to share passwords or session cookies; it permits continuing only after explicit acknowledgement.
- Existing page selection, extraction modes, asset browser, screenshot gallery, ZIP downloads, backend extraction engine and API request shape remain unchanged. The discover response now additionally includes a `detection` object.
- Validation performed: `node --check server.js` passed; browser frontend script extracted from `public/index.html` and `node --check` passed.
- Not verified: live Playwright detection against real login-protected sites, live extraction, and Render deployment.
- Limitation: detection is heuristic and checks the initial landing page only. It may miss JavaScript-delayed login screens or protected subpages, and may flag public pages that contain sign-in forms.

2026-12-13 — Phase 2 Part 5 Supabase integration
- Added email/password sign-up and sign-in using Supabase Auth.
- Added server-side token verification, account summary endpoint, credit reservation, completion and refund calls.
- Added account credit display and Smart Generate Button state tracking.
- Added PHASE-2-PART-5-SETUP.md and .env.example.
- Requires SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY in the server environment.
- Live Supabase and Render integration tests are still required; see setup guide for known limitations.


[2026-12-13] Phase 5 combined build: added signup email-verification state with resend/change-email actions, forgot-password and password-recovery flows, stale auth-message clearing, account dashboard tabs (overview/profile/history), account credit refresh on dashboard load, and registered-user 5-page selection/extraction while preserving the existing single-file React + Express + Playwright architecture. SMTP remains deferred; see PHASE-5-COMBINED-SETUP.md for configuration and limitations.


2026-12-13 — Phase 6: Multi-page workspace and dashboard redesign
- Replaced the signed-in single-page dashboard tabs with separate Dashboard, Website Extractor, Extraction History, Profile and Settings pages.
- Added client-side URL routing for /dashboard, /extractor, /history, /profile and /settings, including browser back/forward support; Express serves the application shell for these routes.
- Added persistent sidebar navigation on desktop and compact horizontal navigation on mobile.
- Redesigned the dashboard using the supplied reference: free-plan/credit summary, refill status, credit utilization, recent extraction activity and quick action to start a new extraction.
- Kept the existing extractor experience, Supabase auth flow, account endpoint and Express/Playwright backend.
- Registered page selection remains limited to 5; guest selection remains limited to 2.
- Validation: Node.js syntax check passed for server.js and inline frontend script; ZIP integrity check passed. Live browser rendering, Supabase behaviour and Render deployment still require testing.


2026-12-13 — Phase 6.1 responsive workspace update
- Expanded the application shell to the full browser viewport width.
- Set the desktop workspace and sidebar to fit the viewport height, with the main content scrolling internally when needed.
- Added responsive tablet and mobile layouts, including compact sidebar navigation and single-column dashboard cards.
- Kept the existing pages, extractor functionality, API routes, and Supabase integration unchanged.

2026-12-14 — Phase 8: Security and production-readiness baseline
- Added baseline HTTP security headers and disabled the Express X-Powered-By header.
- Added per-IP in-memory rate limits for website discovery (5/minute) and extraction starts (3/minute), using Render's forwarded client IP.
- Added public DNS/IP validation to reject localhost, private, loopback, link-local, reserved and non-public target addresses.
- Applied outbound URL validation to discovery browser requests, extraction browser requests/redirects, and remote asset fetches to reduce SSRF risk.
- Added a configurable simultaneous extraction limit (MAX_CONCURRENT_EXTRACTIONS; default 2).
- Increased newly generated extraction job IDs to 128-bit random identifiers while retaining compatibility with existing 12-hex stored job IDs.
- Added consistent owner verification across job status, cancellation, ZIP, screenshot and asset endpoints; signed-in jobs require the owning Supabase account.
- Existing server-side Supabase credit reservation/completion/refund calls and file path containment checks remain in place.
- Validation performed: `node --check server.js` and `node --check extractor.js` passed; archive packaging/integrity checked.
- Not verified: live Render deployment, real Supabase RPC/RLS atomicity, browser UI, real website extraction, multi-instance throttling, durable storage or penetration testing.
- Known launch blockers: in-memory throttling resets on restart; Render free filesystem is ephemeral; guest quotas need durable server-side enforcement; inspect the original Supabase SQL/RLS; SMTP remains deferred. See PHASE-8-SECURITY-READINESS.md.

2026-12-14 — Fix: valid URLs rejected with "Enter a valid http(s) URL."
- Symptom: https://plainvanillaweb.com/index.html (and other valid URLs) showed "Enter a valid http(s) URL." on the Extractor page.
- Cause: the URL was valid. server.js isPublicIp() only accepted IPv6 addresses starting with 2000:, 2600:, 2a00: or 2c00:, so any host with an AAAA record outside those prefixes (for example Cloudflare's 2606:4700::) was treated as non-public and rejected. Both /api/discover and /api/extract then replaced every validation failure with the same generic "Enter a valid http(s) URL." message, hiding the real reason.
- server.js: isPublicIp() now accepts IPv6 global unicast (2000::/3) and still rejects loopback, link-local, unique-local (fc00::/7), Teredo (2001::/32), documentation (2001:db8::/32, 3fff::/20) and 6to4 (2002::/16). IPv4 rules and the "all DNS records must be public" rule are unchanged.
- server.js: new normalizeTargetUrl() trims whitespace, adds https:// only when no scheme was typed, and leaves explicit schemes (javascript:, file:, ftp:, data: ...) in place so they are rejected. Parsing is done by the built-in URL constructor (no restrictive regex). Used by both /api/discover and /api/extract.
- server.js: validation errors now return the specific message (invalid URL, private/local address, hostname could not be resolved, ...) instead of always "Enter a valid http(s) URL.".
- public/index.html: new normalizeUrl() (trim, URL constructor, http/https only). Discover Links and Start Extraction both validate with it and send the normalized URL (target.href) to /api/discover and /api/extract. Invalid URLs show an error and send no request. A stale error is cleared when the URL field is edited.
- Unchanged: extraction engine, SSRF/DNS protections for private ranges, rate limits, UI design and all other features.
- Tests run (sandbox, DNS stubbed because the sandbox cannot reach the internet; plainvanillaweb.com was NOT contacted):
  * Server validation, 36 checks, all passed: https://plainvanillaweb.com/, https://plainvanillaweb.com/index.html, https://example.com/page?test=1, http://example.com, hash fragments, leading/trailing whitespace, scheme-less input; javascript:, file:, ftp:, data:, empty and "http://" rejected; localhost, private IPs, credentials and private-resolving hosts still blocked; 15 IPv6 range checks.
  * Browser test against the running app, all passed: the four required URLs (plus whitespace and scheme-less variants) are accepted by both Discover and Start with no validation error and the normalized URL in the request body; bad protocols show the error and send no request.
- Not verified: real DNS/AAAA records for plainvanillaweb.com (the Cloudflare-style IPv6 address was simulated), live discovery/extraction of that site, and the Render deployment. Please retest https://plainvanillaweb.com/index.html after deploying.
