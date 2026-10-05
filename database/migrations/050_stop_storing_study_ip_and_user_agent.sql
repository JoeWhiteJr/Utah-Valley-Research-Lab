-- Study participants: no IP address, IP hash, or browser user-agent string is
-- stored (IRB decisions 2026-10-05: repeat participation is handled by the
-- recruitment platform). The /start route no longer writes ip_hash or
-- user_agent and no longer blocks same-IP repeats (UVRL-T009).
--
-- The columns stay (nullable, unwritten) so older code paths and exports keep
-- working; this clears any values already recorded. Idempotent: safe to re-run
-- on every deploy.

UPDATE study_participants
SET ip_hash = NULL, user_agent = NULL
WHERE ip_hash IS NOT NULL OR user_agent IS NOT NULL;
