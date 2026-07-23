// Unit tests for the Prisoner's Dilemma study config. These are pure — no DB —
// so they run anywhere. They pin the study to the Study 3 design it replicates
// and guard against drift between the backend config and the frontend game's
// embedded pd-config JSON.

const fs = require('fs');
const path = require('path');
const pd = require('../research-studies/prisoners-dilemma');
const { getStudyConfig } = require('../research-studies');

const { rules } = pd;
const experiment = pd.experiments.iterated_pd;

const STUDY3_CONDITIONS = [
  'Low 100% Cooperate',
  'Low 50% Alternating',
  'Low 50% Static',
  'High 100% Cooperate',
  'High 50% Alternating',
  'High 50% Static',
];

describe('prisoners-dilemma study config', () => {
  it('is registered in the study registry', () => {
    expect(getStudyConfig('prisoners-dilemma')).toBe(pd);
  });

  it('uses the exact Study 3 Test Group labels as conditions', () => {
    expect(experiment.conditions).toEqual(STUDY3_CONDITIONS);
    expect(experiment.prefix).toBe('PD');
  });

  it('parses every condition into stakes + schedule', () => {
    for (const cond of STUDY3_CONDITIONS) {
      const parsed = rules.parseCondition(cond);
      expect(parsed).not.toBeNull();
      expect(['Low', 'High']).toContain(parsed.stakes);
      expect(['Cooperate', 'Alternating', 'Static']).toContain(parsed.schedule);
    }
    expect(rules.parseCondition('BASELINE')).toBeNull();
    expect(rules.parseCondition('')).toBeNull();
    expect(rules.parseCondition(null)).toBeNull();
  });

  it('matches the clean_csv.py completeness filter: 26 games High, 7 Low', () => {
    expect(rules.expectedGames('High 100% Cooperate')).toBe(26);
    expect(rules.expectedGames('High 50% Static')).toBe(26);
    expect(rules.expectedGames('Low 50% Alternating')).toBe(7);
    expect(rules.expectedGames('nonsense')).toBeNull();
  });

  it('defines the Study 3 bot schedules exactly', () => {
    expect(rules.SCHEDULES.Cooperate.pattern).toBe('00000000');
    expect(rules.SCHEDULES.Alternating.pattern).toBe('01010101');
    expect(rules.SCHEDULES.Static.pattern).toBe('00001111');
    expect(rules.SCHEDULES.Cooperate.strategy).toBe('always_cooperate');
    expect(rules.SCHEDULES.Alternating.strategy).toBe('alternating');
    expect(rules.SCHEDULES.Static.strategy).toBe('custom');
    // Every training pattern is exactly TRAINING_ROUNDS long.
    for (const s of Object.values(rules.SCHEDULES)) {
      expect(s.pattern).toHaveLength(rules.TRAINING_ROUNDS);
    }
    // Extinction: 30 rounds of pure defection.
    expect(rules.EXTINCTION.pattern).toBe('1'.repeat(30));
    expect(rules.EXTINCTION.pattern).toHaveLength(rules.EXTINCTION_ROUNDS);
    expect(rules.EXTINCTION.strategy).toBe('always_defect');
  });

  it('uses the Study 3 payoff matrix (prison years, T > R > P > S with lower = better)', () => {
    expect(rules.PAYOFFS['00']).toEqual([1, 1]); // mutual cooperation (R)
    expect(rules.PAYOFFS['01']).toEqual([3, 0]); // sucker (S) vs temptation (T)
    expect(rules.PAYOFFS['10']).toEqual([0, 3]);
    expect(rules.PAYOFFS['11']).toEqual([2, 2]); // mutual defection (P)
    // Lower-is-better ordering: T(0) < R(1) < P(2) < S(3).
    const t = rules.PAYOFFS['10'][0];
    const r = rules.PAYOFFS['00'][0];
    const p = rules.PAYOFFS['11'][0];
    const s = rules.PAYOFFS['01'][0];
    expect(t).toBeLessThan(r);
    expect(r).toBeLessThan(p);
    expect(p).toBeLessThan(s);
  });

  it('formats Duration in the original H:MM:SS shape', () => {
    expect(rules.formatDuration(58)).toBe('0:00:58');
    expect(rules.formatDuration(178)).toBe('0:02:58');
    expect(rules.formatDuration(3725)).toBe('1:02:05');
    expect(rules.formatDuration(0)).toBe('0:00:00');
    expect(rules.formatDuration(null)).toBe('0:00:00');
  });
});

describe('prisoners-dilemma export layouts', () => {
  // A fabricated export-query row: 2 completed games for one participant.
  const row = {
    participant_code: 'PD_1_abc',
    participant_seq: 1,
    condition: 'High 50% Static',
    assigned_at: '2026-07-10T10:30:00Z',
    completed_at: '2026-07-10T10:55:00Z',
    demographics: { age: 24, gender: 'Female', ethnicity: 'White', education: 'Some college', native_english: 'Yes' },
    payload: {
      schema_version: 1,
      games: [
        {
          game_number: 1,
          computer_strategy: 'custom',
          player_actions: '01001000',
          computer_actions: '00001111',
          player_score: 11,
          computer_score: 10,
          started_at: '2026-07-10T10:31:00Z',
          ended_at: '2026-07-10T10:32:30Z',
          duration_seconds: 90,
        },
        {
          game_number: 2,
          computer_strategy: 'custom',
          player_actions: '11111111',
          computer_actions: '00001111',
          player_score: 8,
          computer_score: 20,
          started_at: '2026-07-10T10:32:40Z',
          ended_at: '2026-07-10T10:34:00Z',
          duration_seconds: 80,
        },
      ],
    },
  };

  function columnValue(columns, name, data) {
    const col = columns.find(c => c[0] === name);
    expect(col).toBeDefined();
    return col[1](data);
  }

  it('default (volunteers) view reproduces the original volunteer CSV headers', () => {
    const headers = experiment.exportColumns.map(c => c[0]);
    // Original headers first, byte-for-byte — including the trailing space in
    // "Date Created " that clean_csv.py keys on.
    expect(headers.slice(0, 8)).toEqual([
      'Volunteer ID', 'Test Group', 'Age', 'Gender', 'Married', 'Country',
      'Survey Completed', 'Date Created ',
    ]);
  });

  it('volunteers view maps a participant row like the original export', () => {
    const cols = experiment.exportColumns;
    expect(columnValue(cols, 'Volunteer ID', row)).toBe(300); // numbering starts at 300
    expect(columnValue(cols, 'Test Group', row)).toBe('High 50% Static');
    expect(columnValue(cols, 'Age', row)).toBe(24);
    expect(columnValue(cols, 'Gender', row)).toBe('Female');
    expect(columnValue(cols, 'Married', row)).toBe('N/A');
    expect(columnValue(cols, 'Survey Completed', row)).toBe('Yes');
    expect(columnValue(cols, 'Date Created ', row)).toBe('2026-07-10 10:30:00');
    // Demographics gaps fall back to the original platform's placeholders.
    const bare = { ...row, demographics: {}, completed_at: null };
    expect(columnValue(cols, 'Age', bare)).toBe(0);
    expect(columnValue(cols, 'Gender', bare)).toBe('N/A');
    expect(columnValue(cols, 'Survey Completed', bare)).toBe('No');
  });

  it('games view expands one participant into one row per game with the original headers', () => {
    const view = experiment.exportViews.games;
    const headers = view.columns.map(c => c[0]);
    expect(headers).toEqual([
      'Game ID', 'Volunteer ID', 'Test Group', 'Game Number',
      'Player Actions', 'Player Total Cooperations', 'Player Total Betrayals',
      'Computer Strategy', 'Computer Actions',
      'Computer Total Cooperations', 'Computer Total Betrayals',
      'Player Score', 'Computer Score', 'Duration', 'Date Created ',
    ]);

    const expanded = view.expand(row);
    expect(expanded).toHaveLength(2);

    const first = expanded[0];
    expect(columnValue(view.columns, 'Game ID', first)).toBe(300001);
    expect(columnValue(view.columns, 'Volunteer ID', first)).toBe(300);
    expect(columnValue(view.columns, 'Game Number', first)).toBe(1);
    expect(columnValue(view.columns, 'Player Actions', first)).toBe('01001000');
    expect(columnValue(view.columns, 'Player Total Cooperations', first)).toBe(6);
    expect(columnValue(view.columns, 'Player Total Betrayals', first)).toBe(2);
    expect(columnValue(view.columns, 'Computer Actions', first)).toBe('00001111');
    expect(columnValue(view.columns, 'Computer Total Cooperations', first)).toBe(4);
    expect(columnValue(view.columns, 'Computer Strategy', first)).toBe('custom');
    expect(columnValue(view.columns, 'Player Score', first)).toBe(11);
    expect(columnValue(view.columns, 'Duration', first)).toBe('0:01:30');
    expect(columnValue(view.columns, 'Date Created ', first)).toBe('2026-07-10 10:32:30');

    const second = expanded[1];
    expect(columnValue(view.columns, 'Player Total Betrayals', second)).toBe(8);
    expect(columnValue(view.columns, 'Player Total Cooperations', second)).toBe(0);
  });

  it('games view tolerates malformed payloads', () => {
    const view = experiment.exportViews.games;
    expect(view.expand({ ...row, payload: null })).toEqual([]);
    expect(view.expand({ ...row, payload: { games: 'nope' } })).toEqual([]);
  });
});

// The static game mirrors the rules in a <script id="pd-config"> JSON block.
// If either side changes without the other, the experiment silently forks —
// this suite is the tripwire. It can only run where the frontend tree is
// checked out alongside the backend (host / CI) — inside the backend-only
// docker container the files don't exist, so skip rather than fail.
const FRONTEND_ROOT = path.resolve(__dirname, '../../../frontend');
const describeWithFrontend = fs.existsSync(FRONTEND_ROOT) ? describe : describe.skip;

describeWithFrontend('frontend game config parity', () => {
  const htmlPath = path.resolve(
    FRONTEND_ROOT,
    'public/study-games/prisoners-dilemma/index.html'
  );

  it('embeds a pd-config JSON block matching the backend rules', () => {
    const html = fs.readFileSync(htmlPath, 'utf8');
    const match = /<script id="pd-config" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    expect(match).not.toBeNull();
    const frontend = JSON.parse(match[1]);

    expect(frontend.TRAINING_ROUNDS).toBe(rules.TRAINING_ROUNDS);
    expect(frontend.EXTINCTION_ROUNDS).toBe(rules.EXTINCTION_ROUNDS);
    expect(frontend.TRAINING_GAMES).toEqual(rules.TRAINING_GAMES);
    expect(frontend.PAYOFFS).toEqual(rules.PAYOFFS);
    expect(frontend.EXTINCTION_STRATEGY).toBe(rules.EXTINCTION.strategy);
    for (const [name, sched] of Object.entries(rules.SCHEDULES)) {
      expect(frontend.SCHEDULES[name]).toEqual({
        pattern: sched.pattern,
        strategy: sched.strategy,
      });
    }
  });

  it('GameFrame routes the iterated_pd experiment to the game html', () => {
    const gameFrame = fs.readFileSync(
      path.resolve(FRONTEND_ROOT, 'src/pages/study/GameFrame.jsx'),
      'utf8'
    );
    expect(gameFrame).toContain("iterated_pd: '/study-games/prisoners-dilemma/index.html'");
    expect(experiment.htmlPath).toBe('/study-games/prisoners-dilemma/index.html');
  });
});
