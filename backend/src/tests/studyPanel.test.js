// Integration tests for the Prolific / Qualtrics Panels connection (UVRL-T010):
// platform-ID intake on /start, separation from response exports, PD payment
// summary + bonus, completion redirect, admin CSVs, and the platform-ID purge.

const request = require('supertest');
const { app } = require('../index');
const db = require('../config/database');
const { createTestUser } = require('./testHelper');

// POST /start body: consent plus a ticket old enough to pass the consent
// read-time gate (nothing is saved before consent; PD IRB rev. 2026-11-28).
const { makeConsentTicket } = require('../services/consentTicket');
const TICKET_AGE_MS = 10000;
function consented(slug = 'effort-justification', extra = {}) {
  return { consented: true, consent_ticket: makeConsentTicket(slug, Date.now() - TICKET_AGE_MS), ...extra };
}

const PROLIFIC_PID = '5f1a2b3c4d5e6f7a8b9c0d1e';
const PROLIFIC_STUDY = '60aa11bb22cc33dd44ee55ff';
const PROLIFIC_SESSION = 'sess_123abc';
const CLEAN_CODES = "participant_code LIKE 'PD_%' OR participant_code LIKE 'TH_%' OR participant_code LIKE 'CC_%' OR participant_code LIKE 'PM_%'";

async function cleanup() {
  await db.query(`DELETE FROM study_responses WHERE assignment_id IN (SELECT id FROM study_assignments WHERE participant_id IN (SELECT id FROM study_participants WHERE ${CLEAN_CODES}))`);
  await db.query(`DELETE FROM study_assignments WHERE participant_id IN (SELECT id FROM study_participants WHERE ${CLEAN_CODES})`);
  await db.query(`DELETE FROM study_participants WHERE ${CLEAN_CODES}`);
  await db.query("DELETE FROM users WHERE email LIKE '%paneltest%'");
}

// Start + consent + final save for a PD session. Returns participant_code.
async function playPdSession({ ip, platform, games }) {
  const start = await request(app)
    .post('/api/study/start?slug=prisoners-dilemma').send(consented('prisoners-dilemma'))
    .set('X-Forwarded-For', ip)
    .send(platform ? { platform } : {});
  expect(start.status).toBe(201);
  const code = start.body.participant_code;
  await db.query(
    "UPDATE study_participants SET created_at = NOW() - INTERVAL '10 seconds' WHERE participant_code = $1",
    [code]
  );
  await request(app).post('/api/study/consent').send({ participant_code: code, consented: true });
  const save = await request(app).post('/api/study/save').send({ participant_code: code, payload: { games } });
  expect(save.status).toBe(200);
  return code;
}

// avg 1 year/round (all mutual cooperation) -> $3.50
const COOPERATIVE_GAMES = [
  { game_number: 1, player_actions: '00000000', computer_actions: '00000000' },
  { game_number: 2, player_actions: '00', computer_actions: '00' },
];

describe('Study panel integration (UVRL-T010)', () => {
  let adminToken;
  let researcherToken;
  let pdOriginalStatus;

  beforeAll(async () => {
    await cleanup();
    const admin = await createTestUser({ name: 'Panel Admin', email: 'paneltest-admin@example.com', role: 'admin' });
    adminToken = admin.token;
    const researcher = await createTestUser({ name: 'Panel Researcher', email: 'paneltest-researcher@example.com', role: 'researcher' });
    researcherToken = researcher.token;
    const pd = await db.query("SELECT status FROM studies WHERE slug = 'prisoners-dilemma'");
    pdOriginalStatus = pd.rows[0].status;
    await db.query("UPDATE studies SET status = 'active', completion_code = NULL WHERE slug = 'prisoners-dilemma'");
  });

  afterAll(async () => {
    await db.query(
      "UPDATE studies SET status = $1, completion_code = NULL, completion_redirect_url = 'https://app.prolific.com/submissions/complete?cc={code}' WHERE slug = 'prisoners-dilemma'",
      [pdOriginalStatus]
    );
    await cleanup();
  });

  describe('platform ID intake on /start', () => {
    it('stores a Prolific ID only in study_platform_ids', async () => {
      const res = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma').send(consented('prisoners-dilemma'))
        .set('X-Forwarded-For', '10.77.0.1')
        .send({ platform: { platform: 'prolific', pid: PROLIFIC_PID, study_id: PROLIFIC_STUDY, session_id: PROLIFIC_SESSION } });
      expect(res.status).toBe(201);
      expect(res.body.platform).toBe('prolific');
      const row = await db.query('SELECT * FROM study_platform_ids WHERE participant_code = $1', [res.body.participant_code]);
      expect(row.rows).toHaveLength(1);
      expect(row.rows[0]).toMatchObject({
        platform: 'prolific',
        platform_pid: PROLIFIC_PID,
        platform_study_id: PROLIFIC_STUDY,
        platform_session_id: PROLIFIC_SESSION,
        bonus_cents: null,
      });
      const participant = await db.query('SELECT row_to_json(p)::text AS j FROM study_participants p WHERE participant_code = $1', [res.body.participant_code]);
      expect(participant.rows[0].j).not.toContain(PROLIFIC_PID);
    });

    it('accepts a Qualtrics Panels ID', async () => {
      const res = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma').send(consented('prisoners-dilemma'))
        .set('X-Forwarded-For', '10.77.0.2')
        .send({ platform: { platform: 'qualtrics', pid: 'R_abc123XYZ' } });
      expect(res.status).toBe(201);
      const row = await db.query('SELECT platform, platform_pid FROM study_platform_ids WHERE participant_code = $1', [res.body.participant_code]);
      expect(row.rows[0]).toEqual({ platform: 'qualtrics', platform_pid: 'R_abc123XYZ' });
    });

    it('still starts a session without a platform ID (testers): platform NULL', async () => {
      const res = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma').send(consented('prisoners-dilemma'))
        .set('X-Forwarded-For', '10.77.0.3')
        .send({});
      expect(res.status).toBe(201);
      expect(res.body.platform).toBeNull();
      const row = await db.query('SELECT platform, platform_pid FROM study_platform_ids WHERE participant_code = $1', [res.body.participant_code]);
      expect(row.rows[0]).toEqual({ platform: null, platform_pid: null });
    });

    it('drops malformed platform info instead of rejecting the participant', async () => {
      const res = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma').send(consented('prisoners-dilemma'))
        .set('X-Forwarded-For', '10.77.0.4')
        .send({ platform: { platform: 'prolific', pid: '<script>' } });
      expect(res.status).toBe(201);
      const row = await db.query('SELECT platform, platform_pid FROM study_platform_ids WHERE participant_code = $1', [res.body.participant_code]);
      expect(row.rows[0]).toEqual({ platform: null, platform_pid: null });
    });
  });

  describe('PD payment summary, bonus, completion redirect', () => {
    let code;

    beforeAll(async () => {
      code = await playPdSession({
        ip: '10.77.0.10',
        platform: { platform: 'prolific', pid: PROLIFIC_PID },
        games: COOPERATIVE_GAMES,
      });
    });

    it('returns base, bonus, total from the saved rounds and stores bonus_cents', async () => {
      const res = await request(app).post('/api/study/payment-summary').send({ participant_code: code });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ base_cents: 600, bonus_cents: 350, total_cents: 950 });
      const row = await db.query('SELECT bonus_cents FROM study_platform_ids WHERE participant_code = $1', [code]);
      expect(row.rows[0].bonus_cents).toBe(350);
    });

    it('409s before the final response is saved', async () => {
      const start = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma').send(consented('prisoners-dilemma'))
        .set('X-Forwarded-For', '10.77.0.11')
        .send({});
      const res = await request(app).post('/api/study/payment-summary').send({ participant_code: start.body.participant_code });
      expect(res.status).toBe(409);
    });

    it('/finish returns the payment and no completion redirect while the study has no code', async () => {
      const res = await request(app).post('/api/study/finish').send({ participant_code: code });
      expect(res.status).toBe(200);
      expect(res.body.payment).toEqual({ base_cents: 600, bonus_cents: 350, total_cents: 950 });
      expect(res.body.completion).toBeNull();
    });

    it('/finish returns the redirect built from the template once an admin sets the code', async () => {
      const put = await request(app)
        .put('/api/study/prisoners-dilemma/panel-settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ completion_code: 'C1PANEL2' });
      expect(put.status).toBe(200);
      expect(put.body.study.completion_code).toBe('C1PANEL2');

      const res = await request(app).post('/api/study/finish').send({ participant_code: code });
      expect(res.status).toBe(200);
      expect(res.body.already_completed).toBe(true);
      expect(res.body.completion).toEqual({
        platform: 'prolific',
        code: 'C1PANEL2',
        redirect_url: 'https://app.prolific.com/submissions/complete?cc=C1PANEL2',
      });
    });

    it('no redirect for a tester session without a platform ID, even with a code set', async () => {
      const testerCode = await playPdSession({ ip: '10.77.0.12', platform: null, games: COOPERATIVE_GAMES });
      const res = await request(app).post('/api/study/finish').send({ participant_code: testerCode });
      expect(res.status).toBe(200);
      expect(res.body.completion).toBeNull();
      expect(res.body.payment.bonus_cents).toBe(350);
    });

    it('EJ has no payment summary', async () => {
      const start = await request(app).post('/api/study/start?slug=effort-justification').send(consented('effort-justification')).set('X-Forwarded-For', '10.77.0.13').send({});
      const res = await request(app).post('/api/study/payment-summary').send({ participant_code: start.body.participant_code });
      expect(res.status).toBe(404);
    });

    it('the platform ID never appears in the response exports or participant detail', async () => {
      for (const url of [
        '/api/study/export/iterated_pd?slug=prisoners-dilemma',
        '/api/study/export/iterated_pd?slug=prisoners-dilemma&view=games',
        `/api/study/participants/${code}`,
      ]) {
        const res = await request(app).get(url).set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(200);
        const text = res.text || JSON.stringify(res.body);
        expect(text).toContain(url.includes('participants') ? code : 'Test Group');
        expect(text).not.toContain(PROLIFIC_PID);
        expect(text).not.toMatch(/platform_pid/);
      }
    });
  });

  describe('admin panel settings validation', () => {
    it('rejects a redirect template without {code} or not https', async () => {
      for (const url of ['https://app.prolific.com/submissions/complete', 'http://x.example/?cc={code}']) {
        const res = await request(app)
          .put('/api/study/prisoners-dilemma/panel-settings')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ completion_redirect_url: url });
        expect(res.status).toBe(400);
      }
    });

    it('is admin-only', async () => {
      const res = await request(app)
        .put('/api/study/prisoners-dilemma/panel-settings')
        .set('Authorization', `Bearer ${researcherToken}`)
        .send({ completion_code: 'NOPE' });
      expect(res.status).toBe(403);
      const list = await request(app).get('/api/study/panel-settings').set('Authorization', `Bearer ${researcherToken}`);
      expect(list.status).toBe(403);
    });

    it('lists every study with its completion settings', async () => {
      const res = await request(app).get('/api/study/panel-settings').set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      const pd = res.body.studies.find((s) => s.slug === 'prisoners-dilemma');
      expect(pd.completion_redirect_url).toBe('https://app.prolific.com/submissions/complete?cc={code}');
    });
  });

  describe('admin payment CSVs', () => {
    it('bonus CSV: platform_pid,amount for completed Prolific PD sessions', async () => {
      const res = await request(app)
        .get('/api/study/prisoners-dilemma/payments/bonuses.csv')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      const lines = res.text.trim().split('\n');
      expect(lines[0]).toBe('platform_pid,amount');
      expect(lines).toContain(`${PROLIFIC_PID},3.50`);
      // Tester sessions (no platform ID) are never in the payment file.
      for (const line of lines.slice(1)) expect(line).toMatch(/^[A-Za-z0-9_.:-]+,\d+\.\d{2}$/);
    });

    it('approvals CSV lists completed platform IDs', async () => {
      const res = await request(app)
        .get('/api/study/prisoners-dilemma/payments/approvals.csv')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      const lines = res.text.trim().split('\n');
      expect(lines[0]).toBe('platform,platform_pid,completed_at');
      expect(lines.some((l) => l.startsWith(`prolific,${PROLIFIC_PID},`))).toBe(true);
      // Started-but-unfinished Qualtrics session is not listed.
      expect(res.text).not.toContain('R_abc123XYZ');
    });

    it('CSV endpoints are admin-only', async () => {
      const res = await request(app)
        .get('/api/study/prisoners-dilemma/payments/bonuses.csv')
        .set('Authorization', `Bearer ${researcherToken}`);
      expect(res.status).toBe(403);
    });
  });

  describe('platform-ID purge', () => {
    it('deletes rows for sessions completed more than N days ago, keeps recent ones', async () => {
      const oldCode = await playPdSession({
        ip: '10.77.0.20',
        platform: { platform: 'prolific', pid: 'OLDPID000000000000000001' },
        games: COOPERATIVE_GAMES,
      });
      await request(app).post('/api/study/finish').send({ participant_code: oldCode });
      await db.query(
        "UPDATE study_participants SET completed_at = NOW() - INTERVAL '20 days' WHERE participant_code = $1",
        [oldCode]
      );
      const recentCode = await playPdSession({
        ip: '10.77.0.21',
        platform: { platform: 'prolific', pid: 'NEWPID000000000000000002' },
        games: COOPERATIVE_GAMES,
      });
      await request(app).post('/api/study/finish').send({ participant_code: recentCode });

      const res = await request(app)
        .post('/api/study/platform-ids/purge')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(res.status).toBe(200);
      expect(res.body.days).toBe(14);
      expect(res.body.deleted).toBeGreaterThanOrEqual(1);

      const old = await db.query('SELECT 1 FROM study_platform_ids WHERE participant_code = $1', [oldCode]);
      expect(old.rows).toHaveLength(0);
      const recent = await db.query('SELECT 1 FROM study_platform_ids WHERE participant_code = $1', [recentCode]);
      expect(recent.rows).toHaveLength(1);
      // The participant and responses themselves are untouched.
      const participant = await db.query('SELECT 1 FROM study_participants WHERE participant_code = $1', [oldCode]);
      expect(participant.rows).toHaveLength(1);
    });

    it('refuses a window inside the 7-day withdrawal period', async () => {
      const res = await request(app)
        .post('/api/study/platform-ids/purge')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ days: 5 });
      expect(res.status).toBe(400);
    });

    it('is admin-only', async () => {
      const res = await request(app)
        .post('/api/study/platform-ids/purge')
        .set('Authorization', `Bearer ${researcherToken}`)
        .send({});
      expect(res.status).toBe(403);
    });
  });
  describe('nothing saved before consent (PD IRB rev. 2026-11-28)', () => {
    const countPd = async () => (await db.query(
      `SELECT COUNT(*)::int AS n FROM study_participants p JOIN studies s ON s.id = p.study_id
       WHERE s.slug = 'prisoners-dilemma'`
    )).rows[0].n;

    it('GET /begin returns the title and a consent ticket and writes no rows', async () => {
      const before = await countPd();
      const res = await request(app).get('/api/study/begin?slug=prisoners-dilemma');
      expect(res.status).toBe(200);
      expect(res.body.study_slug).toBe('prisoners-dilemma');
      expect(res.body.study_title).toBeTruthy();
      expect(typeof res.body.consent_ticket).toBe('string');
      expect(await countPd()).toBe(before);
    });

    it('POST /start refuses without consent and writes no rows', async () => {
      const before = await countPd();
      const res = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma')
        .send({ platform: { platform: 'prolific', pid: PROLIFIC_PID } });
      expect(res.status).toBe(400);
      expect(await countPd()).toBe(before);
    });

    it('POST /start refuses a ticket issued under CONSENT_MIN_SECONDS ago', async () => {
      const before = await countPd();
      const res = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma')
        .send({ consented: true, consent_ticket: makeConsentTicket('prisoners-dilemma') });
      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/too quickly/i);
      expect(await countPd()).toBe(before);
    });

    it('POST /start refuses a forged, expired, or other-study ticket', async () => {
      const forged = makeConsentTicket('prisoners-dilemma', Date.now() - 10000).slice(0, -2) + 'xx';
      const expired = makeConsentTicket('prisoners-dilemma', Date.now() - 2 * 24 * 60 * 60 * 1000);
      const otherStudy = makeConsentTicket('effort-justification', Date.now() - 10000);
      for (const ticket of [forged, expired, otherStudy, 'garbage']) {
        const res = await request(app)
          .post('/api/study/start?slug=prisoners-dilemma')
          .send({ consented: true, consent_ticket: ticket });
        expect(res.status).toBe(400);
      }
    });

    it('POST /start stamps consent_given_at on the new row', async () => {
      const res = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma')
        .send(consented('prisoners-dilemma'));
      expect(res.status).toBe(201);
      const row = await db.query(
        'SELECT consent_given_at FROM study_participants WHERE participant_code = $1',
        [res.body.participant_code]
      );
      expect(row.rows[0].consent_given_at).not.toBeNull();
    });
  });

  describe('automatic retention purge (services/studyRetention)', () => {
    const { purgeExpiredStudyData } = require('../services/studyRetention');
    const exists = async (table, code) => (await db.query(
      `SELECT 1 FROM ${table} WHERE participant_code = $1`, [code]
    )).rows.length === 1;
    const startPd = async (pid) => {
      const res = await request(app)
        .post('/api/study/start?slug=prisoners-dilemma')
        .send(consented('prisoners-dilemma', { platform: { platform: 'prolific', pid } }));
      expect(res.status).toBe(201);
      return res.body.participant_code;
    };
    const age = (code, column, days) => db.query(
      `UPDATE study_participants SET ${column} = NOW() - make_interval(days => $2) WHERE participant_code = $1`,
      [code, days]
    );

    it('deletes unfinished PD sessions older than 30 days entirely, keeps newer ones', async () => {
      const oldCode = await playPdSession({
        ip: '10.77.0.40', platform: { platform: 'prolific', pid: 'RETOLD0000000000000001' }, games: COOPERATIVE_GAMES,
      });
      await age(oldCode, 'created_at', 31);
      const newCode = await startPd('RETNEW0000000000000001');
      await age(newCode, 'created_at', 29);

      await purgeExpiredStudyData();

      expect(await exists('study_participants', oldCode)).toBe(false);
      expect(await exists('study_platform_ids', oldCode)).toBe(false);
      const leftovers = await db.query(
        `SELECT COUNT(*)::int AS n FROM study_responses r JOIN study_assignments a ON a.id = r.assignment_id
         JOIN study_participants p ON p.id = a.participant_id WHERE p.participant_code = $1`,
        [oldCode]
      );
      expect(leftovers.rows[0].n).toBe(0);
      expect(await exists('study_participants', newCode)).toBe(true);
      expect(await exists('study_platform_ids', newCode)).toBe(true);
    });

    it('drops only the platform ID of PD sessions completed over 30 days ago', async () => {
      const oldCode = await playPdSession({
        ip: '10.77.0.41', platform: { platform: 'prolific', pid: 'RETDONE000000000000001' }, games: COOPERATIVE_GAMES,
      });
      await request(app).post('/api/study/finish').send({ participant_code: oldCode });
      await age(oldCode, 'completed_at', 31);
      const recentCode = await playPdSession({
        ip: '10.77.0.42', platform: { platform: 'prolific', pid: 'RETDONE000000000000002' }, games: COOPERATIVE_GAMES,
      });
      await request(app).post('/api/study/finish').send({ participant_code: recentCode });
      await age(recentCode, 'completed_at', 10);

      await purgeExpiredStudyData();

      expect(await exists('study_participants', oldCode)).toBe(true);
      expect(await exists('study_platform_ids', oldCode)).toBe(false);
      expect(await exists('study_platform_ids', recentCode)).toBe(true);
    });

    it('leaves studies without data_retention_days (EJ) alone', async () => {
      const res = await request(app)
        .post('/api/study/start?slug=effort-justification')
        .send(consented('effort-justification'));
      const code = res.body.participant_code;
      await age(code, 'created_at', 365);

      await purgeExpiredStudyData();

      expect(await exists('study_participants', code)).toBe(true);
    });
  });
});
