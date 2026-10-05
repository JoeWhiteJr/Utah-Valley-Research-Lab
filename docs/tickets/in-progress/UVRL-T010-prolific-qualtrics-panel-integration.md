---
id: UVRL-T010
title: Prolific/Qualtrics panel integration (ID intake, completion redirect, PD bonus)
status: in-progress
priority: high
type: feat
owner: joe
created: 2026-10-05
updated: 2026-10-05
related-pr:
related-tickets: [UVRL-T009, UVRL-T007]
assigned-team: [Builder]
---

# Prolific/Qualtrics panel integration (ID intake, completion redirect, PD bonus)

## Problem

Per `lab-project-docs/IRB/DECISIONS_2026-10-05.md`, EJ and PD recruit only
through Prolific (Qualtrics Panels as fallback). The IRB drafts promise that
participants arrive with their platform ID, are paid on completion through the
platform, are redirected back with a completion code, and (PD) see a base +
bonus + total on screen with the bonus paid within 7 days. The site has none of
this: no ID intake, no redirect, no bonus calculation, no payment export.

## Acceptance Criteria

- [x] `/study` reads Prolific's `PROLIFIC_PID`, `STUDY_ID`, `SESSION_ID`, or
      `panel=qualtrics&panel_pid=...` (plus optional `panel_study_id`,
      `panel_session_id`) and sends them with `/start`. Missing ID still starts
      a session (testers) with `platform = NULL`.
- [x] Platform IDs live only in `study_platform_ids` (one row per participant),
      never in the response export, games export, or admin participant detail.
- [x] Per-study `completion_code` + `completion_redirect_url` (template,
      Prolific default `https://app.prolific.com/submissions/complete?cc={code}`);
      codes seeded NULL. Done page: with platform ID and a code set, show the
      code, a "Return to Prolific" button, and auto-redirect after a countdown;
      otherwise show the participant code with no redirect.
- [x] PD bonus computed server-side from saved round data over ALL rounds:
      $5 x (3 - avg years per round) / 3, rounded up to $0.25, clamped to
      $0 to $5; stored as `bonus_cents`.
- [x] PD participants see "Base payment $6.00, Bonus $X.XX, Total $Y.YY"
      after the final game and before the debrief, from the same server code.
- [x] Admin-only CSVs: Prolific bulk bonus (`platform_pid,amount`) and
      completed platform IDs for approval.
- [x] Admin-only purge of platform-ID rows for sessions completed more than N
      days ago (default 14). Nothing scheduled automatically.
- [x] Backend jest + frontend vitest cover the above; build + eslint pass.

## Operations: purging platform IDs

Platform IDs are needed only to approve payment and pay bonuses. After payment
is approved AND the 7-day withdrawal window has passed (withdrawal can be
requested by platform ID), an admin runs the purge:

    POST /api/study/platform-ids/purge   {"days": 14}

(or the "Purge platform IDs" button on Admin > Research Studies). It deletes
`study_platform_ids` rows for participants whose session completed more than
`days` days ago (default 14, minimum 8 so the 7-day withdrawal window is never
cut short). Rows for sessions that never completed are not touched. Nothing
runs on a schedule; this is a manual step after each payment batch.

## Build notes (2026-10-05)

- Migration 051: `study_platform_ids` (FK participant_code, ON DELETE CASCADE),
  `studies.completion_code` (NULL), `studies.completion_redirect_url`
  (default Prolific template).
- Backend: `/start` accepts `{ platform: { platform, pid, study_id, session_id } }`;
  `POST /payment-summary`; `/finish` returns `payment` + `completion`;
  admin `GET /panel-settings`, `PUT /:slug/panel-settings`,
  `GET /:slug/payments/bonuses.csv`, `GET /:slug/payments/approvals.csv`,
  `POST /platform-ids/purge`. Bonus math in `research-studies/payment.js`.
- Frontend: `platformParams.js`, Payment step (PD), Done redirect with a
  5-second countdown, admin "Recruitment platform" card on Research Studies.
- Admin sets the completion code: Admin > Research Studies > "Recruitment
  platform (Prolific / Qualtrics)" card, or `PUT /api/study/<slug>/panel-settings`.

## Retrospective

