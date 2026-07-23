---
id: UVRL-T002
title: Consolidate the three local clones to canonical /home/joe/uvrl
status: open
priority: low
type: chore
owner: joe
created: 2026-06-03
updated: 2026-06-03
related-pr:
related-tickets:
---

# Consolidate the three local clones to canonical /home/joe/uvrl

## Problem
Three local checkouts exist, all pointing at the same GitHub repo:

- `uvrl` — canonical, freshest
- `Utah-Valley-Research-Lab` — 1 commit stale
- `stats-lab-manager` — dead since Feb

There is a real risk of editing the wrong copy.

## Acceptance Criteria
- [ ] Confirm no unpushed work in the two stale clones (clean `git status`, nothing ahead of origin)
- [ ] Remove the two stale clones
- [ ] Document `/home/joe/uvrl` as the single working copy

## Retrospective
_Fill in when moving to done/: what went well, what didn't, what we'd do differently._
