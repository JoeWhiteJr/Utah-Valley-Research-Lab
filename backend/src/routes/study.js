const express = require('express');
const crypto = require('crypto');
const { body, param, validationResult } = require('express-validator');
const db = require('../config/database');
const logger = require('../config/logger');
const { authenticate, requireRole } = require('../middleware/auth');
const { createLimiter } = require('../middleware/rateLimiter');
const { getStudyConfig } = require('../research-studies');
const { buildCompletionUrl, formatDollars } = require('../research-studies/payment');
const { CONSENT_MIN_SECONDS, CONSENT_TICKET_MAX_SECONDS } = require('../research-studies/study-constants');
const { makeConsentTicket, readConsentTicket } = require('../services/consentTicket');
const { recordLimitHit, getLimitHits } = require('../services/studyMetrics');

const router = express.Router();

// Resolve a study by slug, or fall back to the most recently created active
// study when no slug is provided (the common case for /study root traffic).
// Returns { dbRow, config } or null when nothing matches.
async function resolveStudy(slug) {
  let dbRow;
  if (slug) {
    const result = await db.query(
      `SELECT id, slug, title, blurb, estimated_minutes, estimated_time_label, status, recruitment_target_per_condition
       FROM studies WHERE slug = $1`,
      [slug]
    );
    dbRow = result.rows[0];
  } else {
    const result = await db.query(
      `SELECT id, slug, title, blurb, estimated_minutes, estimated_time_label, status, recruitment_target_per_condition
       FROM studies WHERE status = 'active'
       ORDER BY created_at DESC LIMIT 1`
    );
    dbRow = result.rows[0];
  }
  if (!dbRow) return null;
  const config = getStudyConfig(dbRow.slug);
  if (!config) return null;
  return { dbRow, config };
}

const startLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 10,
  message: 'Too many study sessions started, please try again later'
});

const saveLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many save requests, please slow down'
});

// Recruitment-platform IDs (UVRL-T010). Accepts Prolific's standard URL
// params as forwarded by the frontend, or a Qualtrics Panels ID. Anything
// malformed is dropped (logged) rather than rejected, so a mangled link still
// lets the participant take part; the session is then recorded with
// platform = NULL, the same as a research-team tester.
const PLATFORMS = new Set(['prolific', 'qualtrics']);
const PLATFORM_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

function cleanPlatformId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return PLATFORM_ID_PATTERN.test(trimmed) ? trimmed : null;
}

function parsePlatformInfo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const platform = typeof raw.platform === 'string' ? raw.platform.trim().toLowerCase() : '';
  const pid = cleanPlatformId(raw.pid);
  if (!PLATFORMS.has(platform) || !pid) {
    if (raw.platform || raw.pid) logger.warn({ platform: raw.platform }, 'study /start: ignoring malformed platform info');
    return null;
  }
  return {
    platform,
    pid,
    study_id: cleanPlatformId(raw.study_id),
    session_id: cleanPlatformId(raw.session_id),
  };
}

function generateParticipantCode(studyConfig, experiment) {
  const prefix = studyConfig.experiments[experiment]?.prefix || 'XX';
  const random = crypto.randomBytes(12).toString('hex');
  return `${prefix}_${Date.now()}_${random}`;
}

// Pickers run inside the same transaction as the INSERT, gated by a Postgres
// advisory lock so concurrent /start calls can't all read the same counts and
// land in the same condition. The lock is held only for the picker + insert,
// not for the entire request. `xact_lock` auto-releases on COMMIT/ROLLBACK.
// The lock key is scoped per-study so concurrent /start calls on different
// studies don't serialize against each other.

async function pickBalancedConditionTx(client, studyId, studyConfig, experiment) {
  const experimentConfig = studyConfig.experiments[experiment];
  const conditions = experimentConfig?.conditions;
  if (!conditions) throw new Error(`Unknown experiment: ${experiment}`);

  const result = await client.query(
    `SELECT condition, COUNT(*)::int AS n
     FROM study_assignments
     WHERE study_id = $1 AND experiment = $2
     GROUP BY condition`,
    [studyId, experiment]
  );

  const counts = Object.fromEntries(conditions.map(c => [c, 0]));
  for (const row of result.rows) {
    if (row.condition in counts) counts[row.condition] = row.n;
  }

  // Drop any condition that has already hit its per-condition recruitment
  // target so the picker can't keep adding to a full bucket. When every
  // condition is at quota, signal exhaustion with null so the caller can
  // 410 the request instead of overshooting.
  const target = experimentConfig.recruitment_target_per_condition;
  const open = typeof target === 'number'
    ? conditions.filter(c => counts[c] < target)
    : conditions;
  if (open.length === 0) return null;

  const minCount = Math.min(...open.map(c => counts[c]));
  const candidates = open.filter(c => counts[c] === minCount);
  return candidates[Math.floor(Math.random() * candidates.length)];
}

async function pickBalancedExperimentTx(client, studyId, studyConfig) {
  const experiments = Object.keys(studyConfig.experiments);
  const result = await client.query(
    `SELECT experiment, COUNT(*)::int AS n
     FROM study_assignments
     WHERE study_id = $1
     GROUP BY experiment`,
    [studyId]
  );
  const counts = Object.fromEntries(experiments.map(e => [e, 0]));
  for (const row of result.rows) {
    if (row.experiment in counts) counts[row.experiment] = row.n;
  }

  // Drop any experiment whose total assigned has reached its full capacity
  // (target_per_condition × number_of_conditions). When every experiment is
  // full, return null and let the caller respond with 410.
  const open = experiments.filter(e => {
    const cfg = studyConfig.experiments[e];
    const target = cfg.recruitment_target_per_condition;
    if (typeof target !== 'number') return true;
    const capacity = target * cfg.conditions.length;
    return counts[e] < capacity;
  });
  if (open.length === 0) return null;

  const minCount = Math.min(...open.map(e => counts[e]));
  const candidates = open.filter(e => counts[e] === minCount);
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function unavailableStudyResponse(res, requestedSlug, resolved) {
  if (!resolved) {
    return res.status(404).json({
      error: { message: requestedSlug
        ? `Study "${requestedSlug}" not found.`
        : 'No active study available right now. Please check back later.'
      }
    });
  }
  if (resolved.dbRow.status !== 'active') {
    return res.status(403).json({
      error: { message: 'This study is not currently recruiting participants.' }
    });
  }
  return null;
}

// Landing page "Begin Study". Writes NOTHING to the database (PD IRB revision
// 2026-11-28: no data before consent). Returns the study's title for the
// consent screen and a signed consent ticket that POST /start requires.
router.get('/begin', startLimiter, async (req, res, next) => {
  try {
    const requestedSlug = (req.query.slug || '').trim() || null;
    const resolved = await resolveStudy(requestedSlug);
    const unavailable = unavailableStudyResponse(res, requestedSlug, resolved);
    if (unavailable) return unavailable;
    const { dbRow: study, config: studyConfig } = resolved;
    // Read-only quota peek so a full study says so before the consent form.
    // /start re-checks under the advisory lock.
    if (!await pickBalancedExperimentTx(db, study.id, studyConfig)) {
      return res.status(410).json({
        error: { message: 'This study is no longer recruiting participants.' }
      });
    }
    res.json({
      study_slug: study.slug,
      study_title: study.title,
      consent_ticket: makeConsentTicket(study.slug),
    });
  } catch (error) {
    next(error);
  }
});

// Start a study session at the moment of consent: assign experiment +
// condition, create the participant row with consent_given_at stamped, and
// store the platform ID. Requires `consented: true` and the consent ticket
// from GET /begin, so no row exists for anyone who has not agreed.
// Atomic under load via pg_advisory_xact_lock.
// No IP address, IP hash, or user agent is stored and there is no same-IP
// repeat block: per the 2026-10-05 IRB decisions, repeat participation is
// handled by the recruitment platform (one submission per participant ID).
// Resolves study by ?slug=... or falls back to the most recently created active study.
router.post('/start', startLimiter, async (req, res, next) => {
  const client = await db.getClient();
  try {
    const requestedSlug = (req.query.slug || req.body?.slug || '').trim() || null;
    const platformInfo = parsePlatformInfo(req.body?.platform);
    const resolved = await resolveStudy(requestedSlug);
    const unavailable = unavailableStudyResponse(res, requestedSlug, resolved);
    if (unavailable) return unavailable;
    const { dbRow: study, config: studyConfig } = resolved;

    if (req.body?.consented !== true) {
      return res.status(400).json({ error: { message: 'Consent is required to start the study' } });
    }
    const ticket = readConsentTicket(req.body?.consent_ticket, study.slug);
    if (!ticket.ok || ticket.ageSeconds > CONSENT_TICKET_MAX_SECONDS) {
      return res.status(400).json({
        error: { message: 'Your session expired. Please reload the study link and try again.' }
      });
    }
    // Server-side mirror of the client-side read-time gate in Consent.jsx.
    if (ticket.ageSeconds < CONSENT_MIN_SECONDS) {
      return res.status(403).json({ error: { message: 'Consent submitted too quickly' } });
    }

    await client.query('BEGIN');
    // Serialize concurrent assignment picks so balance counts remain consistent.
    // Scoping the key per-study lets /start calls on different studies run in
    // parallel instead of serializing through a single global lock.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, ['study_balance:' + study.id]);

    const experiment = await pickBalancedExperimentTx(client, study.id, studyConfig);
    const condition = experiment
      ? await pickBalancedConditionTx(client, study.id, studyConfig, experiment)
      : null;
    // Picker returns null when every experiment / condition is at its
    // recruitment target. Roll back without creating participant or
    // assignment rows so we never overshoot the quota.
    if (!experiment || !condition) {
      await client.query('ROLLBACK');
      return res.status(410).json({
        error: { message: 'This study is no longer recruiting participants.' }
      });
    }
    const code = generateParticipantCode(studyConfig, experiment);

    const participant = await client.query(
      `INSERT INTO study_participants (participant_code, study_id, consent_given_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP) RETURNING id, participant_code, consent_given_at`,
      [code, study.id]
    );
    const assignment = await client.query(
      `INSERT INTO study_assignments (participant_id, experiment, condition, study_id)
       VALUES ($1, $2, $3, $4) RETURNING id, experiment, condition, assigned_at`,
      [participant.rows[0].id, experiment, condition, study.id]
    );
    // Platform ID goes to its own table, never next to responses. A row is
    // written for every session (platform NULL for testers) so the PD bonus
    // has somewhere to live.
    await client.query(
      `INSERT INTO study_platform_ids
         (participant_code, study_id, platform, platform_pid, platform_study_id, platform_session_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [code, study.id, platformInfo?.platform ?? null, platformInfo?.pid ?? null,
        platformInfo?.study_id ?? null, platformInfo?.session_id ?? null]
    );
    await client.query('COMMIT');

    res.status(201).json({
      participant_code: participant.rows[0].participant_code,
      assignment_id: assignment.rows[0].id,
      study_slug: study.slug,
      study_title: study.title,
      experiment: assignment.rows[0].experiment,
      condition: assignment.rows[0].condition,
      platform: platformInfo?.platform ?? null,
      consent_given_at: participant.rows[0].consent_given_at,
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

// Public list of active studies for the homepage card and /participate page.
// Returns only metadata that's safe to expose unauthenticated.
router.get('/list', async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT slug, title, blurb, estimated_minutes, estimated_time_label, created_at
       FROM studies WHERE status = 'active'
       ORDER BY created_at DESC`
    );
    res.json({ studies: result.rows });
  } catch (error) {
    next(error);
  }
});

// Record consent + demographics. Idempotent: subsequent calls update.
// Consent stamping requires an explicit `consented: true` body flag — the
// same endpoint is reused for the post-game demographics POST, which must NOT
// be able to back-stamp consent for a participant who never saw the consent
// screen (closes one half of the quota-poisoning attack chain).
//
// Runs inside a transaction with a per-participant advisory lock so that two
// concurrent /consent calls for the same participant_code are serialized — the
// same xact-lock pattern used by /finish and /snapshot.
router.post('/consent', [
  body('participant_code').isString().trim().isLength({ min: 6, max: 64 }),
  // { nullable: true } so the frontend's `demographics: null` on the initial
  // consent submit (before the post-game demographics form) doesn't trip
  // .isObject() — express-validator's default .optional() only treats
  // undefined as missing and lets null fall through to the type check.
  body('consented').optional({ nullable: true }).isBoolean(),
  body('demographics').optional({ nullable: true }).isObject()
], async (req, res, next) => {
  const client = await db.getClient();
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Validation failed', details: errors.array() } });
    }
    const { participant_code, demographics } = req.body;
    const consented = req.body.consented === true;

    await client.query('BEGIN');
    // Per-participant advisory lock serializes concurrent /consent calls for
    // the same code. Scoped to 'consent:' so it doesn't collide with other
    // lock namespaces (study_balance, study_finish, snapshot_cap).
    // `xact_lock` auto-releases on COMMIT/ROLLBACK.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      ['consent:' + participant_code]
    );

    // Server-side mirror of the client-side consent read-time gate in
    // Consent.jsx. A bot/script that POSTs /consent directly bypasses the
    // client timer, so enforce CONSENT_MIN_SECONDS server-side too. Only
    // applied on the first /consent call (before consent_given_at is set) so
    // a returning participant submitting demographics isn't rejected.
    const existing = await client.query(
      `SELECT consent_given_at,
              EXTRACT(EPOCH FROM (NOW() - created_at))::float AS sec
       FROM study_participants
       WHERE participant_code = $1`,
      [participant_code]
    );

    if (existing.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: { message: 'Participant not found' } });
    }

    if (existing.rows[0].consent_given_at === null
        && existing.rows[0].sec < CONSENT_MIN_SECONDS) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: { message: 'Consent submitted too quickly' } });
    }

    // Gate BEFORE any write: a demographics-only call (no `consented: true`)
    // on a participant who has not yet consented must be rejected WITHOUT
    // touching the row. The prior code ran the UPDATE first and 409'd after,
    // meaning demographics were already written to the DB when the 409 fired.
    // We have consent_given_at from the SELECT above — use it to bail early.
    if (!consented && !existing.rows[0].consent_given_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: { message: 'Consent must be recorded before demographics' }
      });
    }

    // Merge-on-write: a second /consent call (e.g. browser-back from debrief
    // re-submitting the demographics form) must not wipe earlier-submitted
    // fields. Postgres JSONB || concat with RHS winning on key collision keeps
    // the union and the latest values for shared keys.
    //
    // Branch on `consented`: only stamp consent_given_at when the caller
    // explicitly opted in. Demographics-only calls leave consent untouched.
    const result = consented
      ? await client.query(
          `UPDATE study_participants
           SET consent_given_at = COALESCE(consent_given_at, CURRENT_TIMESTAMP),
               demographics = COALESCE(demographics, '{}'::jsonb) || $2::jsonb,
               updated_at = CURRENT_TIMESTAMP
           WHERE participant_code = $1
           RETURNING id, consent_given_at`,
          [participant_code, demographics || {}]
        )
      : await client.query(
          `UPDATE study_participants
           SET demographics = COALESCE(demographics, '{}'::jsonb) || $2::jsonb,
               updated_at = CURRENT_TIMESTAMP
           WHERE participant_code = $1
           RETURNING id, consent_given_at`,
          [participant_code, demographics || {}]
        );

    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: { message: 'Participant not found' } });
    }

    await client.query('COMMIT');
    res.json({ ok: true, consent_given_at: result.rows[0].consent_given_at });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

// Payload size guard shared by /snapshot and /save. Returns true when the
// payload would push past the 64KB cap so the route handler can 429 + log +
// increment the limit-hit counter. Keeping this as a runtime check (rather
// than an express-validator custom) lets us own the response shape and
// instrument the hit before the body validator short-circuits the request.
const MAX_PAYLOAD_BYTES = 64000;
function payloadTooBig(payload) {
  try {
    return Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES;
  } catch (_e) {
    // If JSON.stringify throws (circular refs, etc.) treat as oversize so we
    // don't accept a payload we can't measure.
    return true;
  }
}

// Mid-game snapshot. Fire-and-forget from the iframe; failures shouldn't block the game.
// The COUNT + INSERT pair runs inside a transaction guarded by a per-assignment
// advisory lock so two concurrent /snapshot calls can't both observe count < 200
// and both insert past the cap. `xact_lock` auto-releases on COMMIT/ROLLBACK.
router.post('/snapshot', saveLimiter, [
  body('participant_code').isString().trim().isLength({ min: 6, max: 64 }),
  body('payload').isObject().withMessage('payload must be a JSON object'),
], async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: { message: 'Validation failed', details: errors.array() } });
  }
  const { participant_code, payload } = req.body;

  // Payload-size guard runs BEFORE the DB lookup so a 100MB POST doesn't burn
  // a DB roundtrip before the 64KB cap rejects it. study_id is unknown at this
  // point so recordLimitHit is called with null — it silently skips the write
  // rather than recording against the wrong study.
  if (payloadTooBig(payload)) {
    recordLimitHit(null, 'payload_too_big').catch(() => {});
    logger.warn(
      { kind: 'payload_too_big', participant_code, route: '/snapshot' },
      'Study limit hit'
    );
    return res.status(429).json({ error: { message: 'Payload exceeds 64KB limit' } });
  }

  const assignmentLookup = await db.query(
    `SELECT a.id, a.study_id
     FROM study_assignments a
     JOIN study_participants p ON p.id = a.participant_id
     WHERE p.participant_code = $1
     ORDER BY a.assigned_at DESC LIMIT 1`,
    [participant_code]
  );

  if (assignmentLookup.rows.length === 0) {
    return res.status(404).json({ error: { message: 'Assignment not found' } });
  }
  const assignment = assignmentLookup.rows[0];

  const client = await db.getClient();
  try {
    // Transaction + per-assignment advisory lock so concurrent /snapshot
    // calls can't both observe count < 200 and both insert (PR #122).
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['snapshot_cap:' + assignment.id]
    );
    const cnt = await client.query(
      'SELECT COUNT(*)::int AS n FROM study_responses WHERE assignment_id = $1 AND is_snapshot = true',
      [assignment.id]
    );
    if (cnt.rows[0].n >= 200) {
      await client.query('ROLLBACK');
      recordLimitHit(assignment.study_id, 'snapshot_cap').catch(err =>
        logger.warn({ err }, 'studyMetrics record failed')
      );
      logger.warn(
        { kind: 'snapshot_cap', study_id: assignment.study_id, participant_code, route: '/snapshot' },
        'Study limit hit'
      );
      return res.status(429).json({ error: { message: 'Snapshot limit reached for this session' } });
    }
    await client.query(
      `INSERT INTO study_responses (assignment_id, payload, is_snapshot, submitted_at)
       VALUES ($1, $2, true, CURRENT_TIMESTAMP)`,
      [assignment.id, payload]
    );
    await client.query('COMMIT');
    return res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

// Final save. Persists the final JSONB payload only. `completed_at` is set by
// the separate /finish endpoint after the participant clicks Finish on the
// Debrief page — without that split, anyone who closes the tab on the
// Demographics page (which is rendered AFTER /save) leaves a "completed" row
// with empty demographics.
router.post('/save', saveLimiter, [
  body('participant_code').isString().trim().isLength({ min: 6, max: 64 }),
  body('payload').isObject().withMessage('payload must be a JSON object'),
], async (req, res, next) => {
  const client = await db.getClient();
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Validation failed', details: errors.array() } });
    }
    const { participant_code, payload } = req.body;

    await client.query('BEGIN');

    const assignment = await client.query(
      `SELECT a.id AS assignment_id, p.id AS participant_id, a.study_id
       FROM study_assignments a
       JOIN study_participants p ON p.id = a.participant_id
       WHERE p.participant_code = $1
       ORDER BY a.assigned_at DESC LIMIT 1`,
      [participant_code]
    );

    if (assignment.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: { message: 'Assignment not found' } });
    }

    const { assignment_id, study_id: studyId } = assignment.rows[0];

    if (payloadTooBig(payload)) {
      await client.query('ROLLBACK');
      recordLimitHit(studyId, 'payload_too_big').catch(err =>
        logger.warn({ err }, 'studyMetrics record failed')
      );
      logger.warn(
        { kind: 'payload_too_big', study_id: studyId, participant_code, route: '/save' },
        'Study limit hit'
      );
      return res.status(429).json({ error: { message: 'Payload exceeds 64KB limit' } });
    }

    // Idempotent: a partial unique index on (assignment_id) WHERE is_snapshot = false
    // allows ON CONFLICT to merge retries / double-submits into a single final row
    // instead of inflating the export.
    await client.query(
      `INSERT INTO study_responses (assignment_id, payload, is_snapshot)
       VALUES ($1, $2, false)
       ON CONFLICT (assignment_id) WHERE is_snapshot = false
       DO UPDATE SET payload = EXCLUDED.payload, submitted_at = CURRENT_TIMESTAMP`,
      [assignment_id, payload]
    );

    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

// Payment context for one participant: study completion settings, platform
// row, and the final (non-snapshot) response payload. Used by /finish and
// /payment-summary (UVRL-T010).
async function loadPaymentContext(participantCode) {
  const result = await db.query(
    `SELECT s.slug, s.completion_code, s.completion_redirect_url,
            pi.platform, pi.platform_pid, pi.bonus_cents,
            (SELECT sr.payload FROM study_responses sr
              WHERE sr.assignment_id = a.id AND sr.is_snapshot = false
              ORDER BY sr.submitted_at DESC LIMIT 1) AS payload
     FROM study_participants p
     JOIN study_assignments a ON a.participant_id = p.id
     JOIN studies s ON s.id = a.study_id
     LEFT JOIN study_platform_ids pi ON pi.participant_code = p.participant_code
     WHERE p.participant_code = $1
     ORDER BY a.assigned_at DESC
     LIMIT 1`,
    [participantCode]
  );
  return result.rows[0] || null;
}

// Compute the payment summary from the saved round data (server-side, never
// from client-reported scores) and store bonus_cents on the platform row.
// Returns null for studies without a `payment` config or with no rounds.
async function computeAndStorePayment(participantCode, ctx) {
  const config = getStudyConfig(ctx.slug);
  if (!config?.payment || !ctx.payload) return null;
  const bonusCents = config.payment.computeBonusCents(ctx.payload);
  if (bonusCents === null) return null;
  await db.query(
    `UPDATE study_platform_ids SET bonus_cents = $2 WHERE participant_code = $1`,
    [participantCode, bonusCents]
  );
  const baseCents = config.payment.base_cents;
  return {
    base_cents: baseCents,
    bonus_cents: bonusCents,
    total_cents: baseCents + bonusCents,
  };
}

// Completion redirect, only for sessions that arrived with a platform ID and
// whose study has an admin-set completion code. Otherwise null, and the Done
// page shows the participant code with no redirect.
function completionInfo(ctx) {
  if (!ctx?.platform_pid || !ctx.completion_code) return null;
  const redirectUrl = buildCompletionUrl(ctx.completion_redirect_url, {
    code: ctx.completion_code,
    pid: ctx.platform_pid,
  });
  if (!redirectUrl) return null;
  return { platform: ctx.platform, code: ctx.completion_code, redirect_url: redirectUrl };
}

// Participant-facing payment summary, shown after the final PD game and
// before the debrief ("You will see your base, bonus, and total on the screen
// at the end of the game."). Requires the final response to be saved.
router.post('/payment-summary', saveLimiter, [
  body('participant_code').isString().trim().isLength({ min: 6, max: 64 }),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Validation failed', details: errors.array() } });
    }
    const { participant_code } = req.body;
    const ctx = await loadPaymentContext(participant_code);
    if (!ctx) {
      return res.status(404).json({ error: { message: 'Participant not found' } });
    }
    if (!getStudyConfig(ctx.slug)?.payment) {
      return res.status(404).json({ error: { message: 'This study has no payment summary' } });
    }
    if (!ctx.payload) {
      return res.status(409).json({ error: { message: 'No study response recorded yet' } });
    }
    const summary = await computeAndStorePayment(participant_code, ctx);
    if (!summary) {
      return res.status(409).json({ error: { message: 'No game rounds recorded' } });
    }
    res.json(summary);
  } catch (error) {
    next(error);
  }
});

// Mark assignment + participant as completed. Called from the Debrief page's
// final "Finish" button — NOT from Demographics — so a participant who closes
// the tab between /save and Debrief is correctly counted as in-progress
// rather than as a finished session with missing demographics.
//
// Idempotent: a double-clicked Finish button (or any retry after a successful
// write) must not re-stamp completed_at and corrupt duration calculations. The
// UPDATEs gate on `completed_at IS NULL`; rowCount tells us whether THIS call
// was the first-time finish or a no-op repeat. The per-study advisory lock
// closes the race where two concurrent /finish calls for the same participant
// could both observe NULL before either commits.
router.post('/finish', saveLimiter, [
  body('participant_code').isString().trim().isLength({ min: 6, max: 64 }),
], async (req, res, next) => {
  const client = await db.getClient();
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Validation failed', details: errors.array() } });
    }
    const { participant_code } = req.body;

    await client.query('BEGIN');

    // Gate /finish on proof of real participation: the participant must have
    // an actual consent stamp AND at least one non-snapshot response row. This
    // closes the quota-poisoning chain where a bot could POST /start → /save
    // → /finish in milliseconds to burn a recruitment slot without ever
    // touching the consent screen or generating game data. The existence
    // check runs first so 404 vs 403 doesn't leak "this participant_code is
    // real but hasn't consented" to an attacker probing codes.
    const proof = await client.query(
      `SELECT p.id AS participant_id, a.id AS assignment_id, a.study_id,
              p.consent_given_at, sr.id AS response_id
       FROM study_participants p
       JOIN study_assignments a ON a.participant_id = p.id
       LEFT JOIN study_responses sr
         ON sr.assignment_id = a.id AND sr.is_snapshot = false
       WHERE p.participant_code = $1
       ORDER BY a.assigned_at DESC
       LIMIT 1`,
      [participant_code]
    );

    if (proof.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: { message: 'Participant not found' } });
    }
    if (!proof.rows[0].consent_given_at) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: { message: 'Consent not recorded' } });
    }
    if (!proof.rows[0].response_id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: { message: 'No study response recorded' } });
    }

    const { assignment_id, participant_id, study_id } = proof.rows[0];

    // Per-study lock so two concurrent /finish calls for the same participant
    // can't both pass the `completed_at IS NULL` gate. Scoped by study so
    // /finish calls on different studies don't serialize on a single key.
    // `xact_lock` releases on COMMIT/ROLLBACK.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      ['study_finish:' + study_id]
    );

    const assignmentUpdate = await client.query(
      `UPDATE study_assignments
       SET completed_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND completed_at IS NULL
       RETURNING completed_at`,
      [assignment_id]
    );
    const participantUpdate = await client.query(
      `UPDATE study_participants
       SET completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND completed_at IS NULL
       RETURNING completed_at`,
      [participant_id]
    );

    // rowCount === 0 on both UPDATEs means completed_at was already set —
    // this is a repeat call (double-click, retry, race loser). Return the
    // existing timestamp instead of NULL so the client can still show it.
    const firstFinish = assignmentUpdate.rowCount > 0 || participantUpdate.rowCount > 0;
    let completed_at;
    if (firstFinish) {
      completed_at = (assignmentUpdate.rows[0]?.completed_at)
        ?? (participantUpdate.rows[0]?.completed_at);
    } else {
      const existing = await client.query(
        `SELECT completed_at FROM study_assignments WHERE id = $1`,
        [assignment_id]
      );
      completed_at = existing.rows[0]?.completed_at ?? null;
    }

    await client.query('COMMIT');

    // After the completion commit: final PD bonus (same function as the
    // on-screen summary) and the platform completion redirect, if any.
    const ctx = await loadPaymentContext(participant_code);
    const payment = ctx ? await computeAndStorePayment(participant_code, ctx) : null;
    res.json({
      ok: true,
      already_completed: !firstFinish,
      completed_at,
      payment,
      completion: completionInfo(ctx),
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

// Admin: per-experiment recruitment counts for one study. ?slug= optional;
// defaults to the most recently created active study.
router.get('/stats', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const requestedSlug = (req.query.slug || '').trim() || null;
    const resolved = await resolveStudy(requestedSlug);
    if (!resolved) {
      return res.status(404).json({ error: { message: 'Study not found' } });
    }
    const { dbRow: study, config: studyConfig } = resolved;

    const result = await db.query(
      `SELECT experiment, condition,
              COUNT(*)::int AS assigned,
              COUNT(completed_at)::int AS completed
       FROM study_assignments
       WHERE study_id = $1
       GROUP BY experiment, condition
       ORDER BY experiment, condition`,
      [study.id]
    );

    const target = study.recruitment_target_per_condition || null;

    const stats = {};
    for (const exp of Object.keys(studyConfig.experiments)) {
      stats[exp] = { conditions: {}, total_assigned: 0, total_completed: 0 };
      for (const cond of studyConfig.experiments[exp].conditions) {
        stats[exp].conditions[cond] = { assigned: 0, completed: 0 };
      }
    }
    for (const row of result.rows) {
      if (!stats[row.experiment]) continue;
      stats[row.experiment].conditions[row.condition] = {
        assigned: row.assigned,
        completed: row.completed
      };
      stats[row.experiment].total_assigned += row.assigned;
      stats[row.experiment].total_completed += row.completed;
    }

    // Decorate each condition with target + status when a target is set on the
    // study. Status: 'on_track' (<90%) | 'near_complete' (90-99%) | 'met' (100%) |
    // 'over' (>100%). Lets the admin UI surface "stop recruiting" without
    // computing in the browser.
    if (target) {
      for (const exp of Object.keys(stats)) {
        for (const cond of Object.keys(stats[exp].conditions)) {
          const c = stats[exp].conditions[cond];
          c.target = target;
          const pct = target > 0 ? (c.completed / target) * 100 : 0;
          c.progress_pct = Math.round(pct);
          c.status = pct >= 100 ? (pct > 100 ? 'over' : 'met')
                  : pct >= 90 ? 'near_complete'
                  : 'on_track';
        }
      }
    }

    res.json({
      study: {
        slug: study.slug,
        title: study.title,
        recruitment_target_per_condition: target,
      },
      stats,
    });
  } catch (error) {
    next(error);
  }
});

// Admin: per-condition funnel from /study/start through completion. The five
// step counts let us see where participants drop off — landed (started a
// session), consented (signed the form), responded (saved a final payload),
// demographics (filled the demographics form), completed (clicked Finish on
// debrief). Numbers are de-duplicated to one row per assignment.
router.get('/:slug/funnel', authenticate, requireRole('admin'), [
  param('slug').isString().trim().isLength({ min: 1, max: 64 }),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Invalid slug', details: errors.array() } });
    }
    const resolved = await resolveStudy(req.params.slug);
    if (!resolved) {
      return res.status(404).json({ error: { message: 'Study not found' } });
    }
    const { dbRow: study } = resolved;

    const result = await db.query(
      `SELECT
         a.condition,
         a.experiment,
         COUNT(*) FILTER (WHERE p.id IS NOT NULL)::int AS landed,
         COUNT(*) FILTER (WHERE p.consent_given_at IS NOT NULL)::int AS consented,
         COUNT(*) FILTER (WHERE final_resp.id IS NOT NULL)::int AS responded,
         COUNT(*) FILTER (WHERE p.demographics IS NOT NULL AND p.demographics::text <> '{}')::int AS demographics,
         COUNT(*) FILTER (WHERE a.completed_at IS NOT NULL)::int AS completed
       FROM study_assignments a
       LEFT JOIN study_participants p ON p.id = a.participant_id
       LEFT JOIN study_responses final_resp
         ON final_resp.assignment_id = a.id AND final_resp.is_snapshot = false
       WHERE a.study_id = $1
       GROUP BY a.experiment, a.condition
       ORDER BY a.experiment, a.condition`,
      [study.id]
    );

    res.json({
      study: { slug: study.slug, title: study.title },
      funnel: result.rows,
    });
  } catch (error) {
    next(error);
  }
});

// Admin: DB-backed counter of 429 limit hits for the past 7 days, scoped to a
// single study. Used by the admin Research Studies page to surface "is anything
// misbehaving" during launch. Persisted across restarts via study_limit_hits.
router.get('/:slug/limit-hits', authenticate, requireRole('admin'), [
  param('slug').isString().trim().isLength({ min: 1, max: 64 }),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Invalid slug', details: errors.array() } });
    }
    const resolved = await resolveStudy(req.params.slug);
    if (!resolved) {
      return res.status(404).json({ error: { message: 'Study not found' } });
    }
    const { dbRow: study } = resolved;

    // Returns [{day, payload_too_big, snapshot_cap}, ...] newest-first, 7 days.
    const rows = await getLimitHits(study.id);
    // Surface today's counters as limit_hits_today for backwards compat with
    // the existing LimitHitsCard shape, and include the full history for
    // trending. If there's no row for today the counters default to 0.
    const today = new Date().toISOString().slice(0, 10);
    const todayRow = rows.find(r => r.day === today);
    const limit_hits_today = {
      payload_too_big: todayRow?.payload_too_big ?? 0,
      snapshot_cap: todayRow?.snapshot_cap ?? 0,
    };
    res.json({
      study: { slug: study.slug, title: study.title },
      limit_hits_today,
      limit_hits_7d: rows,
    });
  } catch (error) {
    next(error);
  }
});

// Public: anonymous follow-up signup. Email is stored in a SEPARATE table from
// participant data — no foreign key, no participant_code, no way to relink to
// a specific response. Keeps the consent form's anonymity promise intact.
// Idempotent: same email + same study collapses on the unique constraint.
//
// participant_code is required as proof-of-participation (bot gate): we verify
// it maps to a participant who has actually completed the study, but we do
// NOT persist it next to the email — the storage row remains (study_id, email)
// only, preserving the consent form's anonymity guarantee.
router.post('/follow-up', saveLimiter, [
  body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
  body('study_slug').optional().isString().trim().isLength({ min: 1, max: 64 }),
  body('participant_code').isString().isLength({ min: 6, max: 64 }),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Validation failed', details: errors.array() } });
    }
    const { email, participant_code } = req.body;
    const requestedSlug = (req.body.study_slug || '').trim() || null;
    const resolved = await resolveStudy(requestedSlug);
    if (!resolved) {
      return res.status(404).json({ error: { message: 'Study not found' } });
    }
    const { dbRow: study } = resolved;

    // Proof-of-participation check: the participant_code must map to a
    // participant whose assignment is marked complete AND belongs to the
    // resolved study. Without the study_id filter a completion code from any
    // study could be used to seed any other study's mailing list (cross-study
    // IDOR). (Schema note: study_assignments.participant_id → study_participants.id;
    // we go through the assignments row because completed_at lives there.)
    const proof = await db.query(
      `SELECT p.id FROM study_participants p
       JOIN study_assignments a ON a.participant_id = p.id
       WHERE p.participant_code = $1
         AND a.completed_at IS NOT NULL
         AND a.study_id = $2`,
      [participant_code, study.id]
    );
    if (!proof.rows[0]) {
      return res.status(403).json({ error: { message: 'Follow-up requires a completed participation' } });
    }

    // CRITICAL: do NOT include participant_code in the INSERT. The whole point
    // of the SEPARATE signups table is that email cannot be relinked to a
    // specific response. participant_code is consumed above as a gate only.
    await db.query(
      `INSERT INTO study_follow_up_signups (study_id, email)
       VALUES ($1, $2)
       ON CONFLICT (study_id, email) DO NOTHING`,
      [study.id, email]
    );
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Defends against CSV formula injection (OWASP). Participant payload is
// fully attacker-controlled (jsPsych fetch body), and admins open these CSVs
// in Excel/Sheets/Numbers — values starting with =, +, -, @ would otherwise
// execute as formulas. Prefix a single quote and force-quote so the prefix
// survives a round-trip.
function csvField(value) {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'object' ? JSON.stringify(value) : String(value);
  const needsFormulaEscape = /^[=+\-@\t\r]/.test(s);
  if (needsFormulaEscape) s = "'" + s;
  if (needsFormulaEscape || /[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
function csvRow(values) {
  return values.map(csvField).join(',') + '\n';
}

// CSV export for one experiment within one study. ?slug= optional; defaults to
// the most recently created active study. Export columns come from the per-study
// config so each study can ship its own DV layout.
//
// We read all rows into memory in a single pool query rather than streaming with
// a dedicated client + REPEATABLE READ transaction. Academic studies have at most
// thousands of participants, so the result set is small. The old approach held a
// pool connection for the entire multi-minute download, starving /start and /save
// during peak traffic. A mild trade-off is that a row inserted between the query
// and the res.write loop may appear or not appear — acceptable for a data export.
router.get('/export/:experiment', authenticate, requireRole('admin'), async (req, res, next) => {
  const EXPORT_WARN_THRESHOLD = 50_000;
  try {
    const requestedSlug = (req.query.slug || '').trim() || null;
    const resolved = await resolveStudy(requestedSlug);
    if (!resolved) {
      return res.status(404).json({ error: { message: 'Study not found' } });
    }
    const { dbRow: study, config: studyConfig } = resolved;
    const { experiment } = req.params;
    const experimentConfig = studyConfig.experiments[experiment];
    if (!experimentConfig) {
      return res.status(400).json({ error: { message: 'Invalid experiment for this study' } });
    }
    // Optional alternate layout (?view=games etc.) from the experiment config.
    // A view supplies its own columns and may expand one participant row into
    // many CSV rows (e.g., one row per game). Default: exportColumns, 1:1.
    const view = (req.query.view || '').trim() || null;
    let columns = experimentConfig.exportColumns;
    let expand = (d) => [d];
    if (view) {
      const viewConfig = experimentConfig.exportViews?.[view];
      if (!viewConfig) {
        return res.status(400).json({ error: { message: 'Invalid export view for this experiment' } });
      }
      columns = viewConfig.columns;
      if (viewConfig.expand) expand = viewConfig.expand;
    }
    if (!columns) {
      return res.status(500).json({ error: { message: 'Export columns not defined for this experiment' } });
    }

    // Single pooled query — connection is returned to the pool as soon as the
    // query completes, before any bytes are written to the response.
    // participant_seq numbers participants by assignment order; assignments are
    // never deleted, so the numbering is stable across exports (used by studies
    // whose export layout needs a numeric participant ID).
    const result = await db.query(
      `SELECT p.participant_code, a.condition, a.assigned_at, a.completed_at,
              p.demographics, r.payload,
              (ROW_NUMBER() OVER (ORDER BY a.assigned_at ASC, p.participant_code ASC))::int AS participant_seq
       FROM study_responses r
       JOIN study_assignments a ON a.id = r.assignment_id
       JOIN study_participants p ON p.id = a.participant_id
       WHERE r.is_snapshot = false
         AND a.study_id = $1
         AND a.experiment = $2
       ORDER BY a.completed_at ASC NULLS LAST, p.participant_code ASC`,
      [study.id, experiment]
    );

    if (result.rows.length >= EXPORT_WARN_THRESHOLD) {
      logger.warn({ rows: result.rows.length, study_id: study.id, experiment }, 'study export over 50k rows');
    }

    const filename = view
      ? `${study.slug}_${experiment}_${view}.csv`
      : `${study.slug}_${experiment}_responses.csv`;
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
    res.write(csvRow(columns.map(c => c[0])));
    for (const row of result.rows) {
      for (const item of expand(row)) {
        res.write(csvRow(columns.map(c => c[1](item))));
      }
    }
    res.end();
  } catch (error) {
    logger.error({ err: error }, 'Failed to export study responses');
    if (!res.headersSent) return next(error);
    res.end();
  }
});

// Admin: list recent participants for one study. ?slug= optional; defaults to
// the most recently created active study. Filter by experiment + completion state,
// paginate via limit + offset. Validation is manual against per-study config.
router.get('/participants', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const requestedSlug = (req.query.slug || '').trim() || null;
    const resolved = await resolveStudy(requestedSlug);
    if (!resolved) {
      return res.status(404).json({ error: { message: 'Study not found' } });
    }
    const { dbRow: study, config: studyConfig } = resolved;

    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const experiment = req.query.experiment;
    const completed = req.query.completed;

    if (experiment && !Object.keys(studyConfig.experiments).includes(experiment)) {
      return res.status(400).json({ error: { message: 'Invalid experiment filter for this study' } });
    }
    if (completed && !['true', 'false', 'all'].includes(completed)) {
      return res.status(400).json({ error: { message: 'Invalid completed filter' } });
    }

    const where = [`a.study_id = $1`];
    const params = [study.id];
    if (experiment) {
      params.push(experiment);
      where.push(`a.experiment = $${params.length}`);
    }
    if (completed === 'true') where.push(`a.completed_at IS NOT NULL`);
    if (completed === 'false') where.push(`a.completed_at IS NULL`);
    const whereSql = `WHERE ${where.join(' AND ')}`;

    params.push(limit, offset);
    const result = await db.query(
      `SELECT p.participant_code, a.experiment, a.condition,
              p.created_at, a.completed_at,
              (p.consent_given_at IS NOT NULL) AS consented
       FROM study_assignments a
       JOIN study_participants p ON p.id = a.participant_id
       ${whereSql}
       ORDER BY p.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ study: { slug: study.slug, title: study.title }, participants: result.rows });
  } catch (error) {
    next(error);
  }
});

// Admin: full detail for one participant — assignment + every response payload.
router.get('/participants/:code', authenticate, requireRole('admin'), [
  param('code').isString().trim().isLength({ min: 6, max: 64 })
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Invalid participant code' } });
    }
    const { code } = req.params;

    const participant = await db.query(
      `SELECT id, participant_code, consent_given_at, demographics,
              completed_at, created_at, updated_at, study_id
       FROM study_participants WHERE participant_code = $1`,
      [code]
    );
    if (participant.rows.length === 0) {
      return res.status(404).json({ error: { message: 'Participant not found' } });
    }
    const p = participant.rows[0];

    const studyRow = await db.query(
      `SELECT slug, title FROM studies WHERE id = $1`,
      [p.study_id]
    );

    const assignment = await db.query(
      `SELECT id, experiment, condition, assigned_at, completed_at
       FROM study_assignments WHERE participant_id = $1
       ORDER BY assigned_at DESC LIMIT 1`,
      [p.id]
    );
    const a = assignment.rows[0] || null;

    const responses = a
      ? await db.query(
          `SELECT id, payload, is_snapshot, submitted_at
           FROM study_responses WHERE assignment_id = $1
           ORDER BY submitted_at ASC`,
          [a.id]
        )
      : { rows: [] };

    res.json({
      participant: p,
      study: studyRow.rows[0] || null,
      assignment: a,
      responses: responses.rows,
    });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Admin: recruitment-platform settings, payment CSVs, platform-ID purge
// (UVRL-T010). Platform IDs are only ever read here, never in the response
// exports above.

const PURGE_DEFAULT_DAYS = 14;
// Withdrawal can be requested by platform ID for 7 days after completion, so a
// purge may never reach inside that window.
const PURGE_MIN_DAYS = 8;
const COMPLETION_CODE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// List every study's completion settings.
router.get('/panel-settings', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT slug, title, status, completion_code, completion_redirect_url
       FROM studies ORDER BY created_at ASC`
    );
    res.json({ studies: result.rows });
  } catch (error) {
    next(error);
  }
});

// Set one study's completion code and redirect template. Send
// completion_code: null to turn the redirect off. The template must be https
// and contain {code}.
router.put('/:slug/panel-settings', authenticate, requireRole('admin'), [
  param('slug').isString().trim().isLength({ min: 1, max: 64 }),
  body('completion_code').optional({ nullable: true }).isString().trim()
    .matches(COMPLETION_CODE_PATTERN).withMessage('Completion code may use letters, numbers, _ and - only'),
  body('completion_redirect_url').optional().isString().trim()
    .isLength({ min: 10, max: 500 })
    .custom((v) => v.startsWith('https://') && v.includes('{code}'))
    .withMessage('Redirect URL must start with https:// and contain {code}'),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: { message: 'Validation failed', details: errors.array() } });
    }
    const sets = [];
    const params = [req.params.slug];
    if (Object.prototype.hasOwnProperty.call(req.body, 'completion_code')) {
      params.push(req.body.completion_code || null);
      sets.push(`completion_code = $${params.length}`);
    }
    if (req.body.completion_redirect_url !== undefined) {
      params.push(req.body.completion_redirect_url);
      sets.push(`completion_redirect_url = $${params.length}`);
    }
    if (sets.length === 0) {
      return res.status(400).json({ error: { message: 'Nothing to update' } });
    }
    const result = await db.query(
      `UPDATE studies SET ${sets.join(', ')} WHERE slug = $1
       RETURNING slug, title, status, completion_code, completion_redirect_url`,
      params
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: { message: 'Study not found' } });
    }
    res.json({ study: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

async function findStudyBySlug(slug) {
  const result = await db.query(`SELECT id, slug FROM studies WHERE slug = $1`, [slug]);
  return result.rows[0] || null;
}

// Prolific bulk bonus upload: platform_pid,amount (dollars, 2 decimals) for
// completed sessions that arrived from Prolific with a computed bonus > $0.
router.get('/:slug/payments/bonuses.csv', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const study = await findStudyBySlug(req.params.slug);
    if (!study) return res.status(404).json({ error: { message: 'Study not found' } });
    const result = await db.query(
      `SELECT pi.platform_pid, pi.bonus_cents
       FROM study_platform_ids pi
       JOIN study_participants p ON p.participant_code = pi.participant_code
       WHERE pi.study_id = $1
         AND pi.platform = 'prolific'
         AND pi.platform_pid IS NOT NULL
         AND pi.bonus_cents > 0
         AND p.completed_at IS NOT NULL
       ORDER BY p.completed_at ASC`,
      [study.id]
    );
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=${study.slug}_prolific_bonuses.csv`);
    res.write(csvRow(['platform_pid', 'amount']));
    for (const row of result.rows) {
      res.write(csvRow([row.platform_pid, formatDollars(row.bonus_cents)]));
    }
    res.end();
  } catch (error) {
    next(error);
  }
});

// Completed platform IDs, for approving submissions on the platform.
router.get('/:slug/payments/approvals.csv', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const study = await findStudyBySlug(req.params.slug);
    if (!study) return res.status(404).json({ error: { message: 'Study not found' } });
    const result = await db.query(
      `SELECT pi.platform, pi.platform_pid, p.completed_at
       FROM study_platform_ids pi
       JOIN study_participants p ON p.participant_code = pi.participant_code
       WHERE pi.study_id = $1
         AND pi.platform_pid IS NOT NULL
         AND p.completed_at IS NOT NULL
       ORDER BY p.completed_at ASC`,
      [study.id]
    );
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=${study.slug}_completed_platform_ids.csv`);
    res.write(csvRow(['platform', 'platform_pid', 'completed_at']));
    for (const row of result.rows) {
      res.write(csvRow([row.platform, row.platform_pid, new Date(row.completed_at).toISOString()]));
    }
    res.end();
  } catch (error) {
    next(error);
  }
});

// Delete platform-ID rows for sessions completed more than `days` days ago
// (default 14, minimum 8). Manual extra; studies with data_retention_days are
// also purged automatically every hour (services/studyRetention.js).
router.post('/platform-ids/purge', authenticate, requireRole('admin'), [
  body('days').optional().isInt({ min: PURGE_MIN_DAYS, max: 3650 }).toInt(),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: { message: `days must be a whole number of at least ${PURGE_MIN_DAYS}`, details: errors.array() },
      });
    }
    const days = req.body.days ?? PURGE_DEFAULT_DAYS;
    const result = await db.query(
      `DELETE FROM study_platform_ids pi
       USING study_participants p
       WHERE p.participant_code = pi.participant_code
         AND p.completed_at IS NOT NULL
         AND p.completed_at < NOW() - make_interval(days => $1)`,
      [days]
    );
    logger.info({ deleted: result.rowCount, days }, 'study platform IDs purged');
    res.json({ deleted: result.rowCount, days });
  } catch (error) {
    next(error);
  }
});

// Exposed for unit testing — the route handler is the contract for production
// callers, these helpers let tests exercise the quota logic without seeding
// hundreds of rows through HTTP.
router._test = {
  parsePlatformInfo,
  pickBalancedConditionTx,
  pickBalancedExperimentTx,
  generateParticipantCode,
};

module.exports = router;
