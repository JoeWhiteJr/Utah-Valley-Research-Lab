---
id: UVRL-T003
title: Replace vulnerable xlsx@0.18.5 on spreadsheet upload
status: open
priority: high
type: security
owner: joe
created: 2026-07-09
updated: 2026-07-09
related-pr:
related-tickets:
---

# Replace vulnerable xlsx@0.18.5 on spreadsheet upload

## Problem
`backend/package-lock.json` freezes `xlsx` at 0.18.5, vulnerable to prototype pollution (CVE-2023-30533) and ReDoS (CVE-2024-22363), with no fix published to the npm registry (patches ship only from the SheetJS CDN, 0.20.2+). `XLSX.readFile()` is called on user-uploaded spreadsheets at `backend/src/routes/files.js:237` (preview) and `backend/src/services/textExtractorService.js:47` (RAG text extraction), so attacker-controlled input reaches the vulnerable parser directly.

## Acceptance Criteria
- [ ] `xlsx` is pinned to the SheetJS CDN build 0.20.2+ (`https://cdn.sheetjs.com/xlsx-0.20.2/xlsx-0.20.2.tgz` or newer) in `backend/package.json` — a routine `npm` version bump cannot fix this since 0.18.5 is the latest npm-published build
- [ ] Both call sites (`files.js:237`, `textExtractorService.js:47`) work against the replacement build
- [ ] Existing upload/preview/RAG-indexing tests pass against the new version
- [ ] `npm audit` no longer flags CVE-2023-30533 / CVE-2024-22363

## Context & Notes
Source: `/home/joe/AUDIT_2026-07-09/uvrl.md` (Finding "[HIGH] dependency/security — xlsx@0.18.5") and `/home/joe/AUDIT_2026-07-09/uvrl_opus.md` ("1. xlsx@0.18.5 prototype pollution / ReDoS — CONFIRMED (exploitability downgraded: authenticated-only)"). **Opus correction:** both sinks sit behind `authenticate` + `requireProjectAccess()` (`files.js:70`/upload path) — an anonymous internet user cannot reach them. Exploitation requires an authenticated lab member (researcher/viewer/lead) with project access who uploads a crafted `.xlsx`. This downgrades the finding from "unauthenticated public surface" to "authenticated, low-privilege reach" — but Opus still rates it High on impact because blast radius is server-side (the host storing participant data) and no npm-registry fix exists. MK_Labs shares this exact dependency (see MKL-T008); consider coordinating the fix across both repos.

## Implementation Plan
1. Replace the `xlsx` npm dependency with the SheetJS CDN tarball (pinned exact version) in `backend/package.json`
2. Verify `files.js:237` and `textExtractorService.js:47` still function against the new build's API
3. Re-run upload/preview/RAG-indexing test suites
4. Add `npm audit` (or Dependabot) to CI to catch this class of finding automatically
5. Cross-check with MKL-T008 (same vulnerable dependency in the forked MK_Labs repo) for a shared fix approach

## Retrospective
_Fill in when moving to done/: what went well, what didn't, what we'd do differently._
