---
id: UVRL-T001
title: Restore production: renew expired SSL cert + install auto-renewal
status: in-progress
priority: high
type: bug
owner: joe
created: 2026-06-03
updated: 2026-06-03
related-pr:
related-tickets:
---

# Restore production: renew expired SSL cert + install auto-renewal

## Problem
`utahvalleyresearchlab.com` is **DOWN**. The Let's Encrypt certificate (valid 2026-02-09 → 2026-05-10) expired and never auto-renewed because `setup-ssl.sh` installed no renewal timer. The app, server, and database on EC2 (`3.13.75.86`) are healthy — only the cert is broken.

Joe is actively working this in a separate terminal as of 2026-06-03.

## Acceptance Criteria
- [ ] SSH into the box: `ssh -i ~/.ssh/UVRL_WEbsite_key_0226.pem ubuntu@3.13.75.86`
- [ ] Force-renew the cert: `sudo certbot renew --force-renewal`
- [ ] Restart the frontend: `sudo docker compose -f ~/uvrl/docker-compose.ec2.yml restart frontend`
- [ ] `curl https://utahvalleyresearchlab.com/api/health` returns 200
- [ ] A certbot renewal timer is installed and verified: `systemctl list-timers | grep certbot`
- [ ] `setup-ssl.sh` is updated so fresh deploys install the renewal timer

## Context & Notes
- Cert expiry was found in the portfolio audit on 2026-06-03.
- The Jun 3 incident-response session got stuck on SSH access.

## Retrospective
_Fill in when moving to done/: what went well, what didn't, what we'd do differently._
