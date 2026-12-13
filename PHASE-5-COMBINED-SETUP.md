# Phase 5 Combined Build — Authentication, Dashboard & Credits

This build combines Phase 5A, 5B and 5C on the existing single-file React + Express + Playwright architecture.

## Included
- Signup confirmation state replaces the form after Supabase signup when email confirmation is required.
- Resend signup confirmation email.
- Change email by returning to the signup form with the address prefilled.
- Sign-in and sign-out clear stale auth messages.
- Forgot-password email request.
- Password recovery callback and password update screen.
- Account dashboard tabs: Overview, Profile and History.
- Credit balance and refill timestamp display.
- Account endpoint refreshes an expired 3-day credit allowance before returning account data.
- Registered users can select/extract up to 5 pages; guests remain limited to 2.
- Existing extractor UI and engine are retained.

## Required Supabase configuration
Use the existing SQL schema/functions already installed in the Supabase project.

Authentication:
- Site URL: `https://ui-extractor.onrender.com`
- Redirect URL: `https://ui-extractor.onrender.com/**`
- Keep email provider enabled.
- Keep email confirmation enabled for beta testing.
- Custom SMTP remains deferred. Supabase's default email service is restricted and is not suitable for unrestricted public registration.

## Render environment variables
Set these in Render → Service → Environment:
- `SUPABASE_URL=https://hkvfhsmbkyiemrlqnsvo.supabase.co`
- `SUPABASE_PUBLISHABLE_KEY=<your publishable key>`
- `SUPABASE_SECRET_KEY=<your secret key>`

Never put the secret key in browser code, `.env.example`, or GitHub.

## Local setup
1. Extract this ZIP.
2. Copy `.env.example` to `.env`.
3. Add your Supabase keys to `.env`.
4. Run `npm install`.
5. Run `npm start`.
6. Open `http://localhost:3000`.

The browser loads Supabase JS v2 from jsDelivr; an internet connection is required for authentication.

## Important limitations / before public launch
- SMTP is intentionally deferred. Supabase's default email service has recipient and rate limitations; keep this as a private beta until custom SMTP is configured.
- The dashboard currently shows the latest 20 extraction-history rows, not lifetime analytics.
- Credit refill is applied when the account endpoint or a reservation checks the account; no scheduled background job is configured.
- Render's local filesystem is not durable across instance replacement. Extraction outputs and job snapshots need persistent storage/object storage for reliable production history/downloads.
- Payment checkout and paid plans are not included.
- Google OAuth is not configured.
- Test email confirmation, resend, forgot password, password recovery, sign-out, account balance, 5-page registered extraction, 2-page guest limit, success commit, failure/cancel refund before production deployment.
