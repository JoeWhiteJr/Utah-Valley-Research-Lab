// Stateless consent ticket (PD IRB revision 2026-11-28: nothing is saved
// before consent). GET /api/study/begin hands one out without touching the
// database; POST /api/study/start requires it, so the server can still enforce
// the minimum consent read time without storing a pre-consent row.
//
// Format: <slug>.<issuedAtMs>.<hmac>. The HMAC key is derived from JWT_SECRET
// with a fixed label so a ticket can never be confused with a login token.

const crypto = require('crypto');

const LABEL = 'uvrl-study-consent-ticket';

function key() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET environment variable is required');
  return crypto.createHmac('sha256', secret).update(LABEL).digest();
}

function sign(payload) {
  return crypto.createHmac('sha256', key()).update(payload).digest('base64url');
}

function makeConsentTicket(slug, issuedAtMs = Date.now()) {
  const payload = `${slug}.${issuedAtMs}`;
  return `${payload}.${sign(payload)}`;
}

// Returns { ok: true, ageSeconds } or { ok: false } for a forged, malformed,
// or wrong-study ticket. Age limits are the caller's call.
function readConsentTicket(ticket, slug, nowMs = Date.now()) {
  if (typeof ticket !== 'string' || ticket.length > 256) return { ok: false };
  const lastDot = ticket.lastIndexOf('.');
  if (lastDot < 0) return { ok: false };
  const payload = ticket.slice(0, lastDot);
  const given = Buffer.from(ticket.slice(lastDot + 1));
  const expected = Buffer.from(sign(payload));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return { ok: false };
  const sep = payload.lastIndexOf('.');
  const ticketSlug = payload.slice(0, sep);
  const issuedAtMs = Number(payload.slice(sep + 1));
  if (ticketSlug !== slug || !Number.isFinite(issuedAtMs)) return { ok: false };
  return { ok: true, ageSeconds: (nowMs - issuedAtMs) / 1000 };
}

module.exports = { makeConsentTicket, readConsentTicket };
