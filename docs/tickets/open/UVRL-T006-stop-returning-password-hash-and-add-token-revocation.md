---
id: UVRL-T006
title: Stop returning password_hash and add token revocation
status: open
priority: high
type: security
owner: joe
created: 2026-07-09
updated: 2026-07-09
related-pr:
related-tickets:
---

# Stop returning password_hash and add token revocation

## Problem
Three issues bundled from the Opus deep re-audit's new findings:
1. `backend/src/routes/applications.js` — the public `POST /api/applications` runs `INSERT ... RETURNING *` and returns `result.rows[0]` verbatim, which includes the `password_hash` column — the applicant's freshly-computed bcrypt hash (cost 12) is returned in the HTTP response. The admin `GET /api/applications` and `GET /:id` similarly return `a.*` (hash included).
2. `backend/src/routes/auth.js` `POST /reset-password` updates `password_hash` but never adds the user's outstanding tokens to `token_blocklist`. Combined with the 7-day localStorage token (UVRL-T005), a stolen/leaked token stays valid for up to 7 days *after* the victim resets their password.
3. `backend/package-lock.json` pins `multer@1.4.5-lts.2`, vulnerable to CVE-2025-47935 and CVE-2025-47944 (unhandled-exception / memory-leak DoS via malformed multipart requests); the `^1.4.5-lts.1` range in `package.json` can never resolve to the fixed 2.x line.

## Acceptance Criteria
- [ ] `password_hash` is excluded from all API responses in `applications.js` (public POST, admin GET list, admin GET :id) — select explicit columns or strip the field before serializing
- [ ] Password reset invalidates the user's outstanding tokens (e.g. a per-user `token_version`/`password_changed_at` claim checked in `authenticate`, or bulk-blocklist on reset)
- [ ] `multer` is upgraded to `^2.0.1`; existing `multerFactory.test.js`/upload tests pass
- [ ] Regression test: `POST /api/applications` response body does not contain `password_hash`
- [ ] Regression test: token issued before a password reset is rejected after the reset

## Context & Notes
Source: `/home/joe/AUDIT_2026-07-09/uvrl_opus.md`, "New findings Fable missed — N1 (password_hash echo), N2 (no token revocation on reset)" and the original `/home/joe/AUDIT_2026-07-09/uvrl.md` Medium finding "multer@1.4.5-lts.2". N1 and N2 are new findings from the Opus pass, not present in the original Fable audit. Opus notes N1's impact is limited (it's the applicant's own hash, not another user's), but it hands an attacker an offline-crackable artifact for a weak password; N2 compounds with the localStorage-JWT finding in UVRL-T005.

## Implementation Plan
1. Update `applications.js` INSERT/SELECT queries to explicit column lists excluding `password_hash` (public POST, admin list, admin detail)
2. Add a `token_version` or `password_changed_at` column to the users table if not present; check it in `authenticate` middleware; bump/set it on password reset
3. Upgrade `multer` to `^2.0.1` in `package.json`; verify diskStorage/fileFilter usage is API-compatible; re-run upload test suite
4. Add regression tests for both the password_hash omission and token-invalidation-on-reset
5. Deploy and verify no response includes `password_hash` via a manual API check

## Retrospective
_Fill in when moving to done/: what went well, what didn't, what we'd do differently._
