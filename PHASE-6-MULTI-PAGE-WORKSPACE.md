# Phase 6 — Multi-page Workspace

## Pages
- `/dashboard` — account overview, free-plan credits, refill information, credit utilization and recent extractions.
- `/extractor` — existing website discovery, page selection, extraction options, progress, asset library and screenshot gallery.
- `/history` — extraction history and credit usage.
- `/profile` — account email, account creation date and verification status.
- `/settings` — theme preference, password reset entry point and sign-out.

## Navigation
Signed-in users get a persistent left sidebar on desktop and a compact horizontal navigation on small screens. Routes support browser back/forward navigation. The Express catch-all route serves `public/index.html` for application routes.

## Dashboard design
The dashboard follows the uploaded reference's composition while retaining UI Extractor branding: dark surfaces, purple accent, green-toned rewards panel, free-plan credit card, credit utilization panel and recent extraction table.

## Local test
1. Configure the existing Supabase environment variables as described in `PHASE-5-COMBINED-SETUP.md`.
2. Run `npm install`.
3. Run `npm start`.
4. Sign in and verify that `/dashboard` opens.
5. Use the sidebar to visit each page and test browser back/forward.
6. Open `/extractor`, run a permitted test capture, and confirm progress/results still work.
7. Test the layout at desktop and mobile widths.

## Important
This build has passed static JavaScript syntax and archive checks only. It has not been live-tested against Supabase or deployed to Render. Keep the current production deployment unchanged until these checks pass. SMTP remains deferred.
