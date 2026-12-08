# Android connectivity and batch downloads implementation plan

> **For agentic workers:** Use the existing assigned agents for independent implementation and review; do not create overlapping workers.

**Goal:** Ship a Cadence APK that connects and authenticates to the website, has matching branding, and offers batch offline downloads; keep the show transcript horizontal padding identical in video and audio modes.

**Architecture:** Native requests use the production origin by default, an exact native CORS allowlist, and the existing hashed server sessions via Bearer authentication. A generated public catalog supplies a shared persistent serial download queue and a single downloads page. Files are stored by canonical media identity and only complete downloads become available for playback.

**Tech Stack:** React, Hono, Capacitor 9, Android, GitHub Actions, Node test runner.

**Spec:** User requests in this chat: fix Android networking/login; reuse website Cadence name/icon; match audio/video text horizontal spacing; provide a unified downloads page with filters, multi-select, queue, progress, pause and retry.

## Global constraints

- Never read, extract or call website API keys. Tests use isolated fixtures.
- Preserve application ID `com.gamay.english` and existing web Cookie behavior.
- Only explicit user actions start downloads. Queue restoration remains paused.
- Pause stops subsequent files after the active transfer completes.
- Only list actual source media; missing novel audio must not gain invented URLs.
- Keep pre-existing untracked rules and documents out of this release.

## Review focus

- Empty API-origin build inputs still connect to the production site.
- Invalid, expired and disabled-account sessions fail closed; untrusted origins receive no CORS permission.
- Raw media URLs, API media URLs and existing local files resolve to the same cached item.
- A failed transfer leaves no playable partial record; queue items never download concurrently.
- Large catalogs stay usable on mobile with filtering, paging and clear unknown sizes.

## Task 1: Native networking and authentication

- [x] Reproduce missing production origin, preflight and Bearer behavior with regression tests.
- [x] Update `nativeApp.ts`, native CORS middleware and authentication routes/middleware.
- [x] Verify native session lifecycle and unchanged web authentication.
- [x] Read-only independent review of the networking/authentication changes.

## Task 2: Branding and transcript padding

- [x] Match Capacitor and Android application names to Cadence.
- [x] Convert the website icon geometry into the Android adaptive icon foreground.
- [x] Match `ShowsPage.tsx` audio horizontal padding to the video values.
- [ ] Verify compiled APK branding and rendered video/audio spacing.

## Task 3: Batch offline downloads

- [x] Generate a deterministic catalog from public media metadata.
- [x] Add and test a persistent serial queue, cache identity normalization, pause/retry and partial-file handling.
- [x] Add `/downloads` with a navigation entry, filters, multi-select and visible queue status.
- [ ] Review and validate catalog coverage and mobile interactions.

## Task 4: Release

- [x] Run regression tests, typecheck and build; sync Capacitor.
- [ ] Commit only release files, push and verify the live website and native preflight.
- [ ] Build APK through the existing GitHub workflow, download and inspect the artifact.
- [ ] Deliver the APK with the precise scope of validation and any remaining device-testing limit.
