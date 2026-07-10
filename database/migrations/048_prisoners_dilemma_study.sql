-- Prisoner's Dilemma study (Study 3 rerun / "Study 4"), served at
-- /study?slug=prisoners-dilemma. Experiment definitions live in code:
-- backend/src/research-studies/prisoners-dilemma.js.
--
-- status='draft' until launch so it never becomes the /study root fallback
-- (resolveStudy falls back to the most recently created ACTIVE study).
-- Flip to 'active' via the admin panel or:
--   UPDATE studies SET status = 'active' WHERE slug = 'prisoners-dilemma';

INSERT INTO studies (slug, title, blurb, estimated_minutes, status, recruitment_target_per_condition)
VALUES (
    'prisoners-dilemma',
    'Decision-Making in Repeated Business Interactions',
    'An interactive decision-making study where you play a series of short strategy games against a computer partner. Anonymous — no name or email collected. About 10–25 minutes depending on your assigned version.',
    18,
    'draft',
    40
)
ON CONFLICT (slug) DO NOTHING;
