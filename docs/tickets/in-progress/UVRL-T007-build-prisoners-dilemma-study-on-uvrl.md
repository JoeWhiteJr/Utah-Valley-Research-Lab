---
id: UVRL-T007
title: Build the Prisoner's Dilemma study (Study 3 rerun) on the UVRL platform
status: in-progress
priority: high
type: feat
owner: joe
created: 2026-07-10
updated: 2026-07-10
related-pr:
related-tickets: [PD-T001, PD-T002]
assigned-team:
---

# Build the Prisoner's Dilemma study (Study 3 rerun) on the UVRL platform

## Problem

The original Study 3 platform (Django on Railway) is owned by an outside developer who wants
substantial payment for continued access. Rather than pay, we rebuild the experiment natively
on UVRL's existing research-study framework (`backend/src/research-studies/`), which already
provides consent, demographics, session persistence, recruitment targets, and CSV export
(currently hosting the effort-justification study).

We have everything needed without the Django source: the full design spec
(`/home/joe/Prisoners-Dilemma/docs/codebook.md`, README quick-facts) and the exact expected
output shape (`analysis/clean_csv.py` parses the original exports).

## Design (per Joe, 2026-07-10)

- **Exact Study 3 replication for now** — engine must be config-driven so conditions can be
  adjusted later (e.g., new schedules to discriminate the two-engine theory).
- 2×3 between-subjects: Stakes (Low/High framing) × Schedule (100% Cooperate / Alternating / Static)
- Training games of 8 rounds: High = 25 training + 1 extinction; Low = 6 training + 1 extinction
- Extinction game: single 30-round game, bot always defects
- Payoffs in prison years (lower is better); encoding 0 = cooperate, 1 = betray
- Bot ("Chris") strategy is the IV; scripted per schedule
- **NEW vs Study 3: collect basic demographics** (framework's existing Demographics step) —
  fixes the declared limitation
- IRB: covered/amendable per Joe — not a ship blocker

## Acceptance Criteria

- [ ] New study config registered in `backend/src/research-studies/` following the
      effort-justification pattern; PD game engine is schedule/config-driven
- [ ] Frontend PD game UI under `frontend/src/pages/study/` using the existing flow
      (Landing → Consent → Demographics → games → Debrief → Done)
- [ ] Random assignment across the 6 cells honoring `recruitment_target_per_condition`
- [ ] Round-level data persisted; sessions resumable (WelcomeBack flow)
- [ ] CSV export whose columns can be ingested by the Prisoners-Dilemma repo's
      `analysis/clean_csv.py` (or a documented near-equivalent mapping)
- [ ] **Verification:** simulated end-to-end sessions run locally in all 6 conditions; exported
      data passes through the existing cleaning pipeline; bot behavior verified against each
      schedule round-by-round
- [ ] Backend tests (Jest) for engine + routes pass; existing test suite unaffected
- [ ] Built on branch `feature/pd-study`; PR opened after local verification (ship after review)

## Context & Notes

- Base branch: `main` (study framework fully merged there)
- Prod site is live again (SSL fixed) — deployment path clear
- Original data/analysis live in `/home/joe/Prisoners-Dilemma` (local-only repo, keep PII
  constraints in mind — no participant data crosses into UVRL)

## Retrospective

(fill on completion)
