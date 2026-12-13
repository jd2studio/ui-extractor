# Phase 6.1 — Full-width responsive dashboard and free preview

## Changes
- Workspace uses full browser width and viewport height on desktop.
- Sidebar remains full-height on desktop and becomes compact horizontal navigation on phones.
- Dashboard cards adapt to desktop, tablet and mobile widths.
- Supabase JS CDN fallback added (jsDelivr then unpkg) to reduce sign-in failures caused by a blocked CDN.
- Authentication initialization errors are more descriptive.
- Landing page offers a free preview without requiring sign-in.
- Guest preview is limited to one successful extraction of up to two pages per browser. After success, Start Extraction is disabled and prompts sign-in. Failed/cancelled jobs do not consume the preview.
- Signed-in users can choose up to five pages, subject to available credits.

## Test locally
1. Configure `.env` using `.env.example`.
2. Run `npm install`.
3. Run `npm start`.
4. Test free preview, guest lockout after success, sign-in modal, login, dashboard and mobile layout.

## Important
Guest usage is tracked in browser localStorage and is not fraud-proof. Before public launch, enforce guest allowances server-side with abuse controls. Live Supabase and browser testing are still required.
