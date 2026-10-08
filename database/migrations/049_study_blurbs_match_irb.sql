-- Participant-facing study listing text (shown on /participate) brought in
-- line with the IRB drafts (UVRL-T009). Blurbs are the "Description" from each
-- study's Prolific listing (lab-project-docs/IRB/{EJ,PD}/submission_2026-09-28/
-- *_Recruitment_Email_2026-09-28.md):
--   * PD: drops "computer partner", which revealed the scripted partner before
--     the game and contradicted the declared deception.
--   * EJ: title matches the Prolific listing; the old title named the
--     hypothesis ("Effort Justification") that the consent withholds.
--   * Both: laptop or desktop required; no "anonymous" (drafts say
--     "confidential"); no em dashes.
--   * Both: time shown on the listing card matches the drafts exactly
--     ("10 to 15 minutes" / "10 to 25 minutes") via a new nullable
--     estimated_time_label column; cards fall back to estimated_minutes.
-- Deploys re-run every migration, so every statement is idempotent and each
-- UPDATE only fires while the row still holds the original seed value (or the
-- label is still unset). An admin's later edit is never clobbered.

ALTER TABLE studies ADD COLUMN IF NOT EXISTS estimated_time_label TEXT;

UPDATE studies
SET blurb = 'Researchers at Utah Valley University are studying how people make decisions in repeated interactions. You will answer a few background questions, read a short, made-up business scenario, and then play a series of short strategy games with a partner on the research team''s study website. Some details of the game are explained at the end. A laptop or desktop computer is required. Participation is voluntary, and you may stop at any time.'
WHERE slug = 'prisoners-dilemma'
  AND blurb IN (
    'An interactive decision-making study where you play a series of short strategy games against a computer partner. Anonymous — no name or email collected. About 10–25 minutes depending on your assigned version.',
    -- earlier draft of this migration (before the 2026-10-08 listing revision)
    'Researchers at Utah Valley University are studying how people make decisions in repeated interactions. You will answer a few background questions, read a short, made-up business scenario, and then play a series of short strategy games with a partner on the research team''s study website (https://utahvalleyresearchlab.com). Some details of the game are explained at the end. A laptop or desktop computer is required. Participation is voluntary, and you may stop at any time.'
  );

UPDATE studies
SET blurb = 'Researchers at Utah Valley University are studying how people make decisions during short online tasks. You will complete one short task (a simple game, a set of hypothetical job descriptions, or a short card-memory task) and answer a few questions about yourself. Some details about the task will be explained at the end. A laptop or desktop computer is required; phones and tablets cannot be used.'
WHERE slug = 'effort-justification'
  AND blurb = 'A short interactive study exploring how people respond to feedback during structured tasks. Anonymous — no name or email collected. About 10–15 minutes.';

UPDATE studies
SET title = 'Decision-Making in Short Online Tasks'
WHERE slug = 'effort-justification'
  AND title = 'Effort Justification & Behavioral Persistence';

UPDATE studies SET estimated_time_label = '10 to 15 minutes'
WHERE slug = 'effort-justification' AND estimated_time_label IS NULL;

UPDATE studies SET estimated_time_label = '10 to 25 minutes'
WHERE slug = 'prisoners-dilemma' AND estimated_time_label IS NULL;
