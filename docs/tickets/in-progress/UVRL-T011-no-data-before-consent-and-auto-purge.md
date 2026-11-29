---
id: UVRL-T011
title: Save nothing before consent; auto-delete PD platform IDs and unfinished sessions at 30 days
status: in-progress
priority: high
type: fix
owner: joe
created: 2026-11-28
updated: 2026-11-28
related-pr:
related-tickets: [UVRL-T010, UVRL-T009, PD-T007]
assigned-team: [Builder]
---

# Save nothing before consent; auto-delete PD platform IDs and unfinished sessions at 30 days

## Problem

The PD IRB revision (returned 2026-10-30, fixes 2026-11-26/28) says nothing is
stored before consent and that platform IDs and partial records are deleted 30
days after the session. The site did neither:

- `POST /study/start` ran from the Landing page, before consent, and wrote
  `study_participants`, `study_assignments`, and the Prolific ID.
- The platform-ID purge was manual only and skipped unfinished sessions.

## Acceptance Criteria

- [x] Landing calls `GET /study/begin`, which writes no rows and returns a signed consent ticket.
- [x] `POST /study/start` runs on "I agree", requires `consented: true` plus a valid ticket at least `CONSENT_MIN_SECONDS` old (max 24 h, same study), and stamps `consent_given_at` in the same transaction.
- [x] The Prolific ID stays in memory only until consent; a reload before consent returns to Landing.
- [x] Hourly job (`services/studyRetention.js`, started in `index.js`) for studies with `data_retention_days` (PD = 30): deletes unfinished sessions older than 30 days outright, and the platform-ID row of sessions completed over 30 days ago.
- [x] EJ (no `data_retention_days`) is untouched by the automatic purge.
- [x] Frontend tests pass (204/204).
- [x] Backend tests pass in CI (run 46230587008). CI Lint fails on 8 pre-existing frontend warnings in untouched files.

## Notes

- Non-consenters no longer count toward the recruitment quota (assignments are created at consent).
- The `/consent` consented:true path and its timing gate stay as defense in depth for pre-existing rows.
- EJ's IRB promises a different deletion rule (7 days / payment approval); set `data_retention_days` for EJ once that protocol is final.
