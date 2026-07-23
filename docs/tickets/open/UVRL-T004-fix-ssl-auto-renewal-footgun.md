---
id: UVRL-T004
title: Fix SSL auto-renewal footgun
status: open
priority: high
type: security
owner: joe
created: 2026-07-09
updated: 2026-07-09
related-pr:
related-tickets:
---

# Fix SSL auto-renewal footgun

## Problem
`deploy/init-ssl.sh` obtains the Let's Encrypt cert with `certbot certonly --standalone` (~line 40-49) and installs a `certbot renew --quiet` cron. Once the dockerized nginx is up and holding ports 80/443, standalone renewal needs the port and fails silently (`--quiet` suppresses output) — certificate expiry and a full-site TLS outage follow roughly 90 days after deploy. The newer `deploy/setup-ssl.sh` (webroot mode, used by `.github/workflows/setup-ssl.yml`) renews correctly via the `/var/www/certbot` mount in `deploy/nginx.conf:41-43`, but the two scripts install conflicting crontab entries and each removes the other's (`grep -v 'certbot renew'`), so whichever ran last wins. `deploy/AWS-DEPLOYMENT.md:262` documents the broken standalone path. `deploy/setup-ssl.sh:42` also falls back to `--register-unsafely-without-email` when `CERTBOT_EMAIL` is unset, removing the last line of defense (expiry-warning emails).

## Acceptance Criteria
- [ ] `deploy/init-ssl.sh` is deleted or deprecated so only the webroot path (`setup-ssl.sh`) remains
- [ ] `deploy/setup-ec2.sh` and `deploy/AWS-DEPLOYMENT.md` are updated to reference the webroot script, not standalone
- [ ] `CERTBOT_EMAIL` is required (no silent `--register-unsafely-without-email` fallback)
- [ ] If a cert was already issued in standalone mode on the live host, it is reissued once with `certbot certonly --webroot -w /var/www/certbot -d ... --force-renewal` to rewrite the renewal config
- [ ] `sudo certbot renew --dry-run` passes on the live production host

## Context & Notes
Source: `/home/joe/AUDIT_2026-07-09/uvrl.md` (Finding "[HIGH] security (infra) — deploy/init-ssl.sh") and `/home/joe/AUDIT_2026-07-09/uvrl_opus.md` ("2. SSL renewal silently fails on documented deploy path — CONFIRMED (latent); PARTIAL because the automated path is correct"). **Opus correction:** the CI/automated deploy path (`.github/workflows/setup-ssl.yml:28`) already runs `setup-ssl.sh` (webroot) — the correct script — so a by-the-book GitHub Actions deploy is not currently broken. The risk is real but conditional: it only triggers if an operator manually follows `deploy/AWS-DEPLOYMENT.md:262` (which documents standalone) or runs `init-ssl.sh` directly, and running `init-ssl.sh` after `setup-ssl.sh` would clobber the working webroot renewal cron with the broken standalone one. Impact is availability (TLS outage), not data disclosure.

## Implementation Plan
1. Delete or clearly deprecate `deploy/init-ssl.sh`
2. Update `deploy/setup-ec2.sh:128` and `deploy/AWS-DEPLOYMENT.md:262` to document only the webroot (`setup-ssl.sh`) path
3. Require `CERTBOT_EMAIL` in `setup-ssl.sh` (fail instead of falling back to `--register-unsafely-without-email`)
4. On the live host, verify the current cert's renewal config (`/etc/letsencrypt/renewal/*.conf` — check `authenticator = webroot` vs `standalone`); reissue via webroot with `--force-renewal` if it's still standalone
5. Run `sudo certbot renew --dry-run` on the live host and confirm success
6. Add a note/reminder to check cert expiry to the ops runbook

## Retrospective
_Fill in when moving to done/: what went well, what didn't, what we'd do differently._
