// Prisoner's Dilemma study — exact rerun of UVU Study 3 (the Railway/Django
// deployment analyzed in the PD Sequential Learning paper), rebuilt natively
// on the UVRL study framework.
//
// Design: 2 (Stakes: Low, High — scenario framing only) × 3 (Schedule:
// 100% Cooperate / 50% Alternating / 50% Static) between-subjects. Training
// games of 8 rounds (High = 25 training games, Low = 6), then a single
// 30-round extinction game where the bot always defects. Payoffs in prison
// years (lower is better). The bot's schedule is the IV.
//
// Everything the game and the export need is derived from the constants below
// so future design changes (new schedules to discriminate the two-engine
// theory) are config edits, not engine rewrites. The frontend game mirrors
// these rules in frontend/public/study-games/prisoners-dilemma/index.html —
// keep the two in sync (guarded by tests in tests/prisonersDilemma.test.js).

const { tallyPdRounds, bonusCentsFromTally } = require('./payment');

const TRAINING_ROUNDS = 8;
const EXTINCTION_ROUNDS = 30;
// High-stakes sessions: 25 training + 1 extinction = 26 games total.
// Low-stakes sessions: 6 training + 1 extinction = 7 games total.
const TRAINING_GAMES = Object.freeze({ High: 25, Low: 6 });

// Action encoding matches Study 3 exports: '0' = cooperate, '1' = betray.
// Per-round payoffs in prison years (lower = better), keyed player+computer.
const PAYOFFS = Object.freeze({
  '00': [1, 1], // both cooperate
  '01': [3, 0], // player cooperates, computer betrays
  '10': [0, 3], // player betrays, computer cooperates
  '11': [2, 2], // both betray
});

// Bot behavior per schedule, as the 8-round training pattern plus the label
// the original platform wrote to the "Computer Strategy" export column.
const SCHEDULES = Object.freeze({
  Cooperate: Object.freeze({ pattern: '00000000', strategy: 'always_cooperate' }),
  Alternating: Object.freeze({ pattern: '01010101', strategy: 'alternating' }),
  Static: Object.freeze({ pattern: '00001111', strategy: 'custom' }),
});
const EXTINCTION = Object.freeze({
  pattern: '1'.repeat(EXTINCTION_ROUNDS),
  strategy: 'always_defect',
});

// Condition labels are byte-for-byte the Study 3 "Test Group" values so the
// export needs no mapping layer.
const CONDITIONS = Object.freeze([
  'Low 100% Cooperate',
  'Low 50% Alternating',
  'Low 50% Static',
  'High 100% Cooperate',
  'High 50% Alternating',
  'High 50% Static',
]);

function parseCondition(condition) {
  const match = /^(Low|High) \d+% (Cooperate|Alternating|Static)$/.exec(condition || '');
  if (!match) return null;
  return { stakes: match[1], schedule: match[2] };
}

// Expected total games for a condition (training + 1 extinction) — the same
// number clean_csv.py's completeness filter keys on (26 High / 7 Low).
function expectedGames(condition) {
  const parsed = parseCondition(condition);
  return parsed ? TRAINING_GAMES[parsed.stakes] + 1 : null;
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

// 'YYYY-MM-DD HH:MM:SS' — parseable by pandas.to_datetime like the original
// "Apr 13, 2026, 10:30" format the analysis scripts coerce with errors='coerce'.
function formatTimestamp(value) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

// Numeric Volunteer ID for the export. The original platform numbered
// volunteers sequentially from 300; participant_seq is ROW_NUMBER() over
// assigned_at from the export query, so 299 + seq reproduces that shape.
// Stable across exports because assignments are never deleted.
function volunteerId(d) {
  return 299 + Number(d.participant_seq);
}

// One row per participant — the analogue of study3_volunteers_*.csv. Column
// names (including the trailing space in "Date Created ") match the original
// export headers exactly so analysis/clean_csv.py ingests it unmodified.
// Married/Country were never collected on either platform; Age/Gender now come
// from the UVRL demographics step (the original exported Age=0, Gender=N/A).
// Extra columns are appended AFTER the original set — pandas passes them through.
const exportColumns = [
  ['Volunteer ID', volunteerId],
  ['Test Group', d => d.condition],
  ['Age', d => d.demographics?.age ?? 0],
  ['Gender', d => d.demographics?.gender ?? 'N/A'],
  ['Married', () => 'N/A'],
  ['Country', () => 'N/A'],
  ['Survey Completed', d => (d.completed_at ? 'Yes' : 'No')],
  ['Date Created ', d => formatTimestamp(d.assigned_at)],
  ['Ethnicity', d => d.demographics?.ethnicity ?? ''],
  ['Education', d => d.demographics?.education ?? ''],
  ['Native English', d => d.demographics?.native_english ?? ''],
  ['Participant Code', d => d.participant_code],
];

// One row per game — the analogue of study3_games_*.csv (what the cleaning
// pipeline actually analyzes). `expand` fans a participant's final payload out
// to per-game rows; rows keep the participant fields for the denormalized
// Test Group / Volunteer ID columns.
const gamesView = {
  expand: d => (Array.isArray(d.payload?.games) ? d.payload.games : [])
    .map(game => ({ ...d, game })),
  columns: [
    // Globally unique + numeric like the original DB sequence. 1000× leaves
    // room for the 26-game High sessions without collisions.
    ['Game ID', d => volunteerId(d) * 1000 + Number(d.game.game_number)],
    ['Volunteer ID', volunteerId],
    ['Test Group', d => d.condition],
    ['Game Number', d => d.game.game_number],
    ['Player Actions', d => d.game.player_actions],
    ['Player Total Cooperations', d => countChar(d.game.player_actions, '0')],
    ['Player Total Betrayals', d => countChar(d.game.player_actions, '1')],
    ['Computer Strategy', d => d.game.computer_strategy],
    ['Computer Actions', d => d.game.computer_actions],
    ['Computer Total Cooperations', d => countChar(d.game.computer_actions, '0')],
    ['Computer Total Betrayals', d => countChar(d.game.computer_actions, '1')],
    ['Player Score', d => d.game.player_score],
    ['Computer Score', d => d.game.computer_score],
    ['Duration', d => formatDuration(d.game.duration_seconds)],
    ['Date Created ', d => formatTimestamp(d.game.ended_at || d.completed_at)],
  ],
};

// Panel payment (IRB decisions 2026-10-05): $6.00 base for every completer
// plus a decision-dependent bonus of $0 to $5, same formula in every condition.
const BASE_PAYMENT_CENTS = 600;

function computeBonusCents(payload) {
  return bonusCentsFromTally(tallyPdRounds(payload?.games, PAYOFFS));
}

function countChar(actions, ch) {
  if (typeof actions !== 'string') return 0;
  let n = 0;
  for (const c of actions) if (c === ch) n += 1;
  return n;
}

module.exports = {
  slug: 'prisoners-dilemma',
  title: 'Decision-Making in Repeated Business Interactions',
  // Shown after the final game (Payment step) and used for the Prolific bonus
  // export. Studies without `payment` (EJ: flat pay set on Prolific) skip both.
  payment: {
    base_cents: BASE_PAYMENT_CENTS,
    computeBonusCents,
  },
  // Days after the session that the website automatically deletes this
  // study's platform IDs, and the partial records of sessions that never
  // finished (services/studyRetention.js). Matches the PD IRB revision
  // (2026-11-28). Studies without it are left to the manual purge.
  data_retention_days: 30,
  experiments: {
    iterated_pd: {
      prefix: 'PD',
      conditions: [...CONDITIONS],
      recruitment_target_per_condition: 40,
      htmlPath: '/study-games/prisoners-dilemma/index.html',
      title: "Iterated Prisoner's Dilemma",
      exportColumns,
      // Secondary export layouts, reachable at /api/study/export/iterated_pd?view=games.
      exportViews: { games: gamesView },
    },
  },
  // Game-rule constants, exported for the frontend-parity tests and any future
  // server-side validation of submitted payloads.
  rules: {
    TRAINING_ROUNDS,
    EXTINCTION_ROUNDS,
    TRAINING_GAMES,
    PAYOFFS,
    SCHEDULES,
    EXTINCTION,
    parseCondition,
    expectedGames,
    formatDuration,
  },
};
