// Pure tests for the panel payment helpers (UVRL-T010): the PD bonus formula,
// round tallying from saved action strings, and the completion redirect URL.

const {
  tallyPdRounds,
  bonusCentsFromTally,
  formatDollars,
  buildCompletionUrl,
} = require('../research-studies/payment');
const pd = require('../research-studies/prisoners-dilemma');

const { PAYOFFS } = pd.rules;

describe('PD bonus formula: $5 x (3 - avg years) / 3, rounded up to $0.25, clamped $0..$5', () => {
  it('avg 0 years per round -> $5.00', () => {
    expect(bonusCentsFromTally({ rounds: 10, years: 0 })).toBe(500);
  });

  it('avg 3 years per round -> $0.00', () => {
    expect(bonusCentsFromTally({ rounds: 10, years: 30 })).toBe(0);
  });

  it('avg 1.5 -> exactly $2.50 (no rounding needed)', () => {
    expect(bonusCentsFromTally({ rounds: 2, years: 3 })).toBe(250);
  });

  it('rounds UP to the next $0.25: avg 1 -> $3.33... -> $3.50', () => {
    expect(bonusCentsFromTally({ rounds: 1, years: 1 })).toBe(350);
  });

  it('rounds UP even a tiny remainder: avg 2.9 -> $0.1667 -> $0.25', () => {
    expect(bonusCentsFromTally({ rounds: 10, years: 29 })).toBe(25);
  });

  it('avg 2 -> $1.6667 -> $1.75', () => {
    expect(bonusCentsFromTally({ rounds: 3, years: 6 })).toBe(175);
  });

  it('clamps to $0..$5 for out-of-range tallies', () => {
    expect(bonusCentsFromTally({ rounds: 1, years: 4 })).toBe(0);
    expect(bonusCentsFromTally({ rounds: 1, years: -2 })).toBe(500);
  });

  it('returns null when there are no rounds to average', () => {
    expect(bonusCentsFromTally({ rounds: 0, years: 0 })).toBeNull();
  });
});

describe('tallyPdRounds', () => {
  it('uses the payoff table (player years in 0..3) across ALL games', () => {
    const years = Object.values(PAYOFFS).map(([player]) => player);
    expect(Math.min(...years)).toBe(0);
    expect(Math.max(...years)).toBe(3);

    const games = [
      // training game: both cooperate 8 rounds -> 8 years
      { player_actions: '00000000', computer_actions: '00000000' },
      // final game: player stays silent, Chris testifies 2 rounds -> 6 years
      { player_actions: '00', computer_actions: '11' },
    ];
    expect(tallyPdRounds(games, PAYOFFS)).toEqual({ rounds: 10, years: 14 });
  });

  it('skips malformed rounds and non-array input', () => {
    expect(tallyPdRounds([{ player_actions: '0x1', computer_actions: '011' }], PAYOFFS))
      .toEqual({ rounds: 2, years: 1 + 2 });
    expect(tallyPdRounds(null, PAYOFFS)).toEqual({ rounds: 0, years: 0 });
  });

  it('PD computeBonusCents ties it together', () => {
    // all mutual cooperation -> avg 1 -> $3.50
    const payload = { games: [{ player_actions: '0000', computer_actions: '0000' }] };
    expect(pd.payment.computeBonusCents(payload)).toBe(350);
    expect(pd.payment.base_cents).toBe(600);
    expect(pd.payment.computeBonusCents({})).toBeNull();
  });
});

describe('formatDollars + buildCompletionUrl', () => {
  it('formats cents as dollars with 2 decimals', () => {
    expect(formatDollars(350)).toBe('3.50');
    expect(formatDollars(25)).toBe('0.25');
    expect(formatDollars(0)).toBe('0.00');
  });

  it('fills {code} (and optional {pid}) into the template, URL-encoded', () => {
    const tpl = 'https://app.prolific.com/submissions/complete?cc={code}';
    expect(buildCompletionUrl(tpl, { code: 'C1A2B3', pid: 'abc' }))
      .toBe('https://app.prolific.com/submissions/complete?cc=C1A2B3');
    expect(buildCompletionUrl('https://x.example/done?c={code}&p={pid}', { code: 'a b', pid: 'R_1' }))
      .toBe('https://x.example/done?c=a%20b&p=R_1');
  });

  it('returns null without a template or code', () => {
    expect(buildCompletionUrl(null, { code: 'X' })).toBeNull();
    expect(buildCompletionUrl('https://x/{code}', { code: null })).toBeNull();
  });
});
