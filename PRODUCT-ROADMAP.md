# Website Extractor — Product Direction

## Product decisions

- Audience: public free access, with a Pro path later.
- Business model: credits rather than immediate mandatory subscriptions.
- Theme: light and dark modes.
- Default flow: let the user choose the extraction output.

## Phase 1 — Core extraction experience (current build)

- Keep the existing extraction engine.
- Show elapsed time, estimated remaining-time range, progress stage, page counts and asset counts.
- Let users cancel a running extraction.
- Offer a clean responsive interface with light/dark theme selection.
- Public demo cap: maximum 2 pages per run.
- Keep the current full-site ZIP and preview flow.

## Phase 2 — Extraction choices and credits

Proposed extraction choices:

1. Visual capture: full-page PNG screenshots, desktop/mobile viewport.
2. Working website copy: HTML, CSS, JavaScript and downloaded assets in a ZIP.
3. Selected resources: choose images, fonts, CSS, JS, video/audio and other resources before download.

Proposed free usage policy (confirm before implementation):

- Anonymous visitors: one or two normal pages per extraction, with limited downloadable output.
- Signed-in users: an allowance equivalent to five page credits.
- Refill the signed-in allowance every three days.
- Show remaining credits and next refill time before the user starts.
- Deduct credits only when a successful downloadable result is generated; define refund rules for failed/cancelled jobs.

The exact meaning of the anonymous download allowance, credit cost per page, and whether unused credits roll over must be finalized before billing/auth implementation.

## Phase 3 — Product features

- Page discovery and sitemap selection.
- Asset browser and selective downloads.
- Design-token export.
- Extraction quality report.
- Job history and retry.

## Public-launch requirements

Before unrestricted public access, add rate limiting, per-user/IP quotas, SSRF and private-network protections, concurrency limits, durable temporary storage, automatic cleanup, job isolation, observability and abuse monitoring. Do not expose the current prototype as an unrestricted public service.

## Phase 2 progress update — 2026-12-11
- Part 1: Internal link discovery and manual selection of up to two pages implemented.
- Part 2: Asset inventory, image previews, category filtering, individual downloads and selected-assets ZIP implemented.
- Part 3: Screenshot gallery, full-size viewer, individual screenshot downloads and selected-screenshots ZIP implemented.
- Remaining Phase 2 items: app-detection guidance; account and credit system; payment top-ups.

## Phase 2 progress update — 2026-12-13
- Part 4: Landing-page application/authentication signal detection and safe guidance dialog implemented.
- Part 4 detection is heuristic and advisory; real-site coverage and deployment still require testing.
- Remaining Phase 2 items: account and credit system; payment top-ups.
