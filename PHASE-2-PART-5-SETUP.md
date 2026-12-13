# Phase 2 Part 5 — Supabase Accounts & Credits

## Included in this update
- Supabase email/password sign-up and sign-in modal in the existing single-file React UI.
- Session-aware account strip showing available credits and next refill time.
- Express endpoints `/api/config` and `/api/account`.
- Server-side access-token verification against Supabase Auth.
- Registered extraction credit reservation before the Playwright job starts.
- Credit commit after successful extraction and refund after failure/cancellation.
- Guest extraction remains limited to 2 pages.
- Generate button remains disabled after a completed run until extraction inputs/settings change.

## Render environment variables
Set these under Render → UI Extractor service → Environment:

- `SUPABASE_URL=https://hkvfhsmbkyiemrlqnsvo.supabase.co`
- `SUPABASE_PUBLISHABLE_KEY=<your sb_publishable key>`
- `SUPABASE_SECRET_KEY=<your Supabase secret key>`

Never put `SUPABASE_SECRET_KEY` in frontend code or commit it to GitHub. `.env.example` contains placeholders only.

## Supabase Auth settings
- Site URL: `https://ui-extractor.onrender.com`
- Redirect URL: `https://ui-extractor.onrender.com/**`
- For local testing, add `http://localhost:3000/**`.
- Email provider enabled; email confirmation can remain enabled.

## Database
Run the Phase 2 Part 5 SQL setup script previously supplied in Supabase SQL Editor. It creates profiles, credit_accounts, credit_transactions and extraction_history plus the backend-only RPC functions.

## Local setup
1. Copy `.env.example` to `.env` and replace placeholders with your keys.
2. Install dependencies with `npm install`.
3. Start with `npm start`.
4. Open `http://localhost:3000`.

The browser loads Supabase JS v2 from jsDelivr. An internet connection is required for the sign-in UI library.

## Important testing notes / limitations
- The project has not been tested against your live Supabase project or Render deployment from this environment.
- Credit reservation/refund RPC calls require the SQL script to have been run successfully and a valid Supabase secret key configured on Render.
- The SQL refill function is applied when credits are checked/reserved; no scheduled background refill is configured.
- The existing manual page picker remains capped at 2 selected links. The registered credit balance is 5, but expanding manual selection to 5 pages is a separate UI/backend change.
- Render local filesystem job snapshots are not durable across instance replacement. Persistent extraction job recovery remains a separate task.
- Google OAuth is not configured; email/password is implemented in this phase.
- Do not treat this as production-verified until sign-up, email confirmation, login, reservation, successful completion, failure refund and logout have been tested.
