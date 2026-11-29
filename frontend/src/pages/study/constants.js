// Study flow timing & validation constants.
// Used by both the client (Consent, GameFrame, Demographics) and assertions in tests.
// Server-side mirror in backend/src/research-studies/study-constants.js.

export const MIN_CONSENT_TIME_MS = 3000       // minimum read time before accept enabled
export const LOAD_TIMEOUT_MS = 12000           // game iframe load timeout
export const MIN_AGE = 18
export const MAX_AGE = 120

// Experiment slug for the Prisoner's Dilemma study. Every other experiment
// (treasure_hunt, career_choice, pattern_memory) belongs to the Effort
// Justification study and shares its consent/debrief text.
export const PD_EXPERIMENT = 'iterated_pd'

export function isPdExperiment(experiment) {
  return experiment === PD_EXPERIMENT
}

// The consent screen comes before assignment (nothing is saved until consent),
// so it picks its text by study slug. EJ experiments share one consent.
export const PD_STUDY_SLUG = 'prisoners-dilemma'

export function consentExperimentFor(studySlug) {
  return studySlug === PD_STUDY_SLUG ? PD_EXPERIMENT : null
}

// Order of the post-consent steps. EJ asks the background questions after the
// task (per the EJ consent draft). PD asks them BEFORE the game (per the PD
// consent draft), so under-18 participants are screened out by the age check
// before any game data are collected.
const EJ_STEP_ORDER = ['landing', 'consent', 'game', 'demographics', 'debrief']
// PD also shows the payment summary (base, bonus, total) after the game,
// before the debrief, as the PD consent promises.
const PD_STEP_ORDER = ['landing', 'consent', 'demographics', 'game', 'payment', 'debrief']

export function stepOrderFor(experiment) {
  return isPdExperiment(experiment) ? PD_STEP_ORDER : EJ_STEP_ORDER
}

export function nextStepAfter(step, experiment) {
  const order = stepOrderFor(experiment)
  const index = order.indexOf(step)
  return index >= 0 && index < order.length - 1 ? order[index + 1] : 'done'
}
