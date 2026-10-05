-- Prolific / Qualtrics Panels integration (UVRL-T010).
--
-- study_platform_ids: the recruitment platform's participant ID for each
-- session, kept OUT of study_participants / study_responses so it never lands
-- in a response or analysis export. Used only to approve payment and pay the
-- PD bonus, then purged by an admin (POST /api/study/platform-ids/purge).
-- One row per participant; platform is NULL for sessions that arrived without
-- a platform ID (research-team testers).
--
-- studies.completion_code / completion_redirect_url: per-study completion
-- code (set by an admin from the platform's study settings; seeded NULL) and
-- the redirect template ({code} and optional {pid} are substituted).
--
-- Deploys re-run every migration, so everything here is idempotent.

CREATE TABLE IF NOT EXISTS study_platform_ids (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    participant_code VARCHAR(64) NOT NULL UNIQUE
        REFERENCES study_participants(participant_code) ON DELETE CASCADE,
    study_id UUID NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    platform VARCHAR(20) CHECK (platform IN ('prolific', 'qualtrics')),
    platform_pid VARCHAR(128),
    platform_study_id VARCHAR(128),
    platform_session_id VARCHAR(128),
    bonus_cents INTEGER CHECK (bonus_cents BETWEEN 0 AND 500),
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_study_platform_ids_study
    ON study_platform_ids(study_id);

ALTER TABLE studies ADD COLUMN IF NOT EXISTS completion_code TEXT;
ALTER TABLE studies ADD COLUMN IF NOT EXISTS completion_redirect_url TEXT
    DEFAULT 'https://app.prolific.com/submissions/complete?cc={code}';
