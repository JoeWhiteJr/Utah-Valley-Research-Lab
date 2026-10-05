// Panel payment helpers (UVRL-T010). Pure functions only, so the PD bonus
// shown on screen and the bonus exported for Prolific come from one formula.

// Per-round player payoffs are prison years in 0..3 (see PAYOFFS in
// prisoners-dilemma.js and the pd-config block in the PD game). The formula
// below assumes that range.
const MAX_YEARS_PER_ROUND = 3;
const MAX_BONUS_CENTS = 500;
const BONUS_STEP_CENTS = 25;

// Total years and rounds across every game in a PD final payload, recomputed
// from the action strings with the server's payoff table (the client-reported
// scores are not trusted). Rounds with malformed action characters are skipped.
function tallyPdRounds(games, payoffs) {
  let rounds = 0;
  let years = 0;
  for (const game of Array.isArray(games) ? games : []) {
    const player = typeof game?.player_actions === 'string' ? game.player_actions : '';
    const computer = typeof game?.computer_actions === 'string' ? game.computer_actions : '';
    const n = Math.min(player.length, computer.length);
    for (let i = 0; i < n; i += 1) {
      const outcome = payoffs[player[i] + computer[i]];
      if (!outcome) continue;
      rounds += 1;
      years += outcome[0];
    }
  }
  return { rounds, years };
}

// Bonus = $5 x (3 - average years per round) / 3, rounded UP to the nearest
// $0.25, clamped to $0..$5. Integer math throughout so 0.25 steps never drift:
//   raw cents      = 500 * (3R - Y) / (3R)
//   quarter steps  = ceil(20 * (3R - Y) / (3R))
// Returns null when there are no valid rounds (nothing to average).
function bonusCentsFromTally({ rounds, years }) {
  if (!Number.isInteger(rounds) || rounds <= 0) return null;
  const denominator = MAX_YEARS_PER_ROUND * rounds;
  const numerator = (MAX_BONUS_CENTS / BONUS_STEP_CENTS) * (denominator - years);
  const steps = numerator <= 0 ? 0 : Math.ceil(numerator / denominator);
  const cents = steps * BONUS_STEP_CENTS;
  return Math.min(MAX_BONUS_CENTS, Math.max(0, cents));
}

function formatDollars(cents) {
  return (Number(cents) / 100).toFixed(2);
}

// Build the platform completion URL from a study's template.
// {code} and {pid} are URL-encoded; a template without {code} is rejected
// upstream by the admin settings route.
function buildCompletionUrl(template, { code, pid }) {
  if (!template || !code) return null;
  return template
    .split('{code}').join(encodeURIComponent(code))
    .split('{pid}').join(encodeURIComponent(pid || ''));
}

module.exports = {
  MAX_YEARS_PER_ROUND,
  MAX_BONUS_CENTS,
  tallyPdRounds,
  bonusCentsFromTally,
  formatDollars,
  buildCompletionUrl,
};
