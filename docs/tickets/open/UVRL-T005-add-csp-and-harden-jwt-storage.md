---
id: UVRL-T005
title: Add CSP and harden JWT storage
status: open
priority: high
type: security
owner: joe
created: 2026-07-09
updated: 2026-07-09
related-pr:
related-tickets:
---

# Add CSP and harden JWT storage

## Problem
The 7-day JWT is stored in `localStorage` (`frontend/src/store/authStore.js:6,12,31,56,71`) and attached as a Bearer header (`frontend/src/services/api.js:46-48`), with a 7-day expiry set server-side (`backend/src/middleware/auth.js:127`). No Content-Security-Policy is set anywhere the SPA renders: `frontend/nginx.conf` has no security headers at all, and the production `deploy/ssl.conf` sets HSTS/X-Frame-Options/nosniff but no CSP. Any XSS or compromised npm dependency (e.g. the Quill/react-quill 1.3.7 XSS, CVE-2021-3163, noted separately in the same audit) could read the token and hold a week-long session on a system storing human-subjects data.

## Acceptance Criteria
- [ ] A Content-Security-Policy header (`default-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'`, tuned as needed) is set on both `frontend/nginx.conf` and the production `ssl.conf` template
- [ ] JWT expiry is shortened from 7 days, and/or the token moves to an `HttpOnly; Secure; SameSite=Lax` cookie set/cleared by the backend (keeping the existing blocklist logic)
- [ ] If the cookie migration is deferred, document why and confirm the CSP + shortened expiry ship as an interim mitigation

## Context & Notes
Source: `/home/joe/AUDIT_2026-07-09/uvrl.md` (Finding "[HIGH] security — 7-day JWT in localStorage, no CSP") and `/home/joe/AUDIT_2026-07-09/uvrl_opus.md` ("3. 7-day JWT in localStorage + no CSP — CONFIRMED (present), PARTIAL on exploitability"). **Opus correction:** every `dangerouslySetInnerHTML` sink in the codebase is wrapped in `DOMPurify.sanitize()` (`RichTextEditor.jsx:78`, `BookClub.jsx:313,430`, `VVC.jsx:632`), and those pages are all authenticated — no unsanitized injection point currently exists, so there is no *live* XSS→token-theft chain today. Opus downgrades effective severity to Medium (hardening, not an active hole), but still recommends fixing it: without a CSP and with a JS-readable 7-day token, any *future* XSS or dependency compromise becomes a silent full-account/admin takeover on a public site with no server-side revocation short of explicit logout.

## Implementation Plan
1. Draft and test a CSP policy against the current SPA (check for inline scripts/styles that would need `nonce`/`unsafe-inline` exceptions, or refactor them out)
2. Add the CSP header to `frontend/nginx.conf` and `deploy/ssl.conf`
3. Decide: shorten JWT expiry (quick win) vs. migrate to HttpOnly cookie (more thorough — coordinate with the existing token blocklist logic)
4. Implement chosen approach; verify login/logout/blocklist flows still work
5. Manually verify the CSP header is present via browser devtools / `curl -I` against the deployed site

## Retrospective
_Fill in when moving to done/: what went well, what didn't, what we'd do differently._
