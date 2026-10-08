---
id: UVRL-T009
title: Match study consent/debrief text to fall 2026 IRB drafts (EJ + PD)
status: in-progress
priority: high
type: fix
owner: joe
created: 2026-09-30
updated: 2026-10-08
related-pr:
related-tickets: [UVRL-T007, EJ-T003]
assigned-team: [Builder]
---

# Match study consent/debrief text to fall 2026 IRB drafts (EJ + PD)

## Problem

The UVU IRB will receive screenshot exports of the UVRL study site for the Effort
Justification (EJ) and Prisoner's Dilemma (PD) fall 2026 submissions, so the
participant-facing text must match the IRB drafts exactly. Today it does not:

- Both studies share one generic consent marked DRAFT that says "no direct benefit",
  says data cannot be withdrawn, and lists david.benson@uvu.edu as the contact.
- `Debrief.jsx` has no `iterated_pd` entry, so PD participants see the EJ debrief and
  the Chris deception is never disclosed.
- The PD listing blurb says "computer partner" while the game says Chris "makes real
  choices too" (contradicts the declared deception).
- Participant-facing text contains em dashes (e.g., "I agree — start the task").

Source of truth: `lab-project-docs/IRB/{EJ,PD}/submission_2026-09-28/` consent and
debrief drafts, plus the PD Cayuse "Platform changes required before launch" paragraph.

## Acceptance Criteria

- [ ] Consent page renders the EJ draft for EJ experiments and the PD draft for `iterated_pd`;
      no DRAFT markers; contact is Dr. Phillip Witt; [CONFIRM: ...] placeholders visible;
      internal team notes (e.g., "Display note:") dropped.
- [ ] Arm-specific compensation paragraphs: course arm shown by default via a named
      constant with a TODO (arm routing is a later ticket).
- [ ] Debrief page renders the PD draft for PD (discloses scripted Chris, fixed pattern,
      all-testify final game, true purpose, withdrawal wording) and the EJ draft for EJ
      (Task A/B/C section chosen by experiment).
- [ ] PD landing/listing wording no longer says "computer partner" and does not reveal the bot.
- [ ] No em dashes in participant-facing text on the consent, debrief, landing, and PD game
      screens; consent button reads "I agree, start the task".
- [ ] No new features (payment page, Qualtrics redirect, withdraw backend, gold/inventory).
- [ ] Frontend tests (`npx vitest run`) and `npm run build` pass.

## Notes

Gaps where the drafts promise something the platform cannot do yet are listed in the
Retrospective when this closes.

### 2026-10-05: re-synced to panel-only drafts

Both IRB packages moved to panel-only recruitment (Prolific primary, Qualtrics
Panels fallback; no UVU students, credit, or gift cards). See
`lab-project-docs/IRB/DECISIONS_2026-10-05.md`. Changes:

- Consent: one version per study; arm machinery (`RECRUITMENT_ARMS`,
  `DEFAULT_RECRUITMENT_ARM`, `arm` props) removed. EJ $3.00 flat, PD $6.00 +
  $0 to $5 bonus. Office of Research contact and continuing-is-consent
  statement verbatim. Checkbox label per draft.
- Debrief: results-email opt-in removed; student/credit wording gone; buttons
  "Continue: get my completion code and return to Prolific" (EJ) / "Continue" (PD).
- Done page: "Return to Prolific to get paid" with the completion code.
  Prolific PID intake and redirect NOT built (separate ticket).
- Landing: eligibility line verbatim per study; "Confidential", not "Anonymous".
- /participate: "Anonymous" badges and copy changed to "Confidential".
- Migration 049: guarded updates set each listing blurb to the Prolific listing
  Description and the EJ title to "Decision-Making in Short Online Tasks".
- Earlier in this ticket: PD background questions moved before the game.

### 2026-10-05 (later): IP/user-agent storage removed, desktop required

Per the "Follow-up decisions" in DECISIONS_2026-10-05.md:

- Backend `/start`: `hashIp()` and the 24-hour same-IP completion block removed;
  `ip_hash` and `user_agent` are no longer written, and the admin participant
  detail no longer returns them. Tests prove a second session from the same IP
  is accepted and both columns stay NULL. Migration 050 NULLs existing values
  (columns kept, nullable).
- Privacy policy section 8: no longer claims user-agent / network-address hash
  collection; retention now 5 years then deleted; 7-day withdrawal.
- Consent: desktop-required eligibility + procedure sentences and the
  "We do not store your IP address" / 5-year retention confidentiality text,
  verbatim per study. Landing eligibility and Device line match.
- 049: listing blurbs updated to the desktop-required Prolific descriptions;
  new nullable `studies.estimated_time_label` ("10 to 15 minutes" /
  "10 to 25 minutes") shown on /participate cards, falling back to
  `estimated_minutes`.

### 2026-10-08: re-synced after Jared's review (lab-project-docs 655bad6)

- EJ title "Decision-Making in Short Online Tasks" (no "A Study of") on consent
  and debrief.
- Platform-ID wording: held for payment and withdrawal requests, deleted once
  payment is complete and the 7-day withdrawal window has closed (EJ consent +
  debrief).
- PD debrief "Your version" line now "schedule (x); serious|minor scenario";
  placeholders match the new draft brackets.
- 049: PD listing blurb drops the website link (guard also matches the earlier
  049 text).
- Career Choice in-game demographics left unchanged pending Joe's decision.

## Retrospective

