// Server-side mirror of frontend study timing/validation constants.
// Frontend mirror in frontend/src/pages/study/constants.js.

module.exports = {
  CONSENT_MIN_SECONDS: 3,
  // A consent ticket from GET /begin is honored for this long.
  CONSENT_TICKET_MAX_SECONDS: 24 * 60 * 60,
};
