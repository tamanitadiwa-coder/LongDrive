// GENERATED COPY of js/core/handle-rules.js — do not edit here.
// (The Worker must be self-contained for Cloudflare's deploy button;
// tests/backend_test.mjs fails if the two copies ever differ.)
// LongDrive — player handle rules.
//
// ONE definition shared by the game (js/core/identity.js) and the handle
// server (backend/handles), so both always agree on what a valid handle is
// and when two handles count as the same.
//
//   • 3–16 characters: letters A–Z, digits, and . _ - as separators
//   • starts with a letter; no separator at the end; no two separators in a row
//   • uniqueness ignores case AND separators:
//       NightRider = nightrider = Night_Rider = night.rider
//   • a short list of reserved and offensive words is refused
//
// No DOM, no storage: plain functions, safe to import anywhere.

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 16;

const RESERVED = new Set([
  'admin', 'administrator', 'moderator', 'mod', 'mods', 'support', 'staff', 'official', 'system', 'root',
  'null', 'undefined', 'anonymous', 'player', 'guest', 'longdrive', 'tamany', 'tamanytech', 'developer', 'dev',
]);
// Checked as substrings of the normalised handle after common look-alike
// swaps (0→o, 1→i, 3→e, 4→a, 5→s, 7→t, $→s, @→a). Deliberately short: it
// stops the obvious cases without blocking ordinary names.
const BLOCKED = [
  'fuck', 'shit', 'cunt', 'bitch', 'nigg', 'fagg', 'whore', 'slut', 'nazi', 'hitler', 'porn', 'pussy',
  'asshole', 'retard', 'kaffir', 'kafir', 'wank', 'twat', 'bastard', 'molest', 'paedo', 'rapist',
];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g' };

/** The form used for uniqueness: lower-case, separators removed. */
export function normalizeHandle(raw) {
  return String(raw == null ? '' : raw).trim().toLowerCase().replace(/[._-]/g, '');
}

/**
 * validateHandle('Night_Rider') →
 *   { ok: true, handle: 'Night_Rider', norm: 'nightrider' }
 *   { ok: false, code, message }     (message is written for players)
 */
export function validateHandle(raw) {
  const handle = String(raw == null ? '' : raw).trim();
  const fail = (code, message) => ({ ok: false, code, message, handle });
  if (!handle) return fail('empty', 'Enter a name to drive under.');
  if (/\s/.test(handle)) return fail('space', 'No spaces — try Night_Rider or NightRider.');
  if (handle.length < HANDLE_MIN) return fail('short', `At least ${HANDLE_MIN} characters.`);
  if (handle.length > HANDLE_MAX) return fail('long', `${HANDLE_MAX} characters at most.`);
  if (!/^[A-Za-z0-9._-]+$/.test(handle)) return fail('chars', 'Use letters, numbers and . _ - only.');
  if (!/^[A-Za-z]/.test(handle)) return fail('start', 'Start with a letter.');
  if (/[._-]$/.test(handle)) return fail('end', 'End with a letter or number.');
  if (/[._-]{2}/.test(handle)) return fail('double', 'Only one . _ or - in a row.');
  const norm = normalizeHandle(handle);
  if (norm.length < HANDLE_MIN) return fail('short', `At least ${HANDLE_MIN} letters or numbers.`);
  if (RESERVED.has(norm)) return fail('reserved', 'That name is reserved — try another.');
  const plain = norm.replace(/[0-9]/g, (d) => LEET[d] || d);
  if (BLOCKED.some((w) => plain.includes(w) || norm.includes(w))) return fail('blocked', 'That name isn’t allowed — try another.');
  return { ok: true, handle, norm };
}

// ---- PIN (protects a name and its online progress) ----------------------
export const PIN_LENGTH = 4;

/**
 * validatePin('4827') → { ok: true, pin } · { ok: false, code, message }
 * Refuses the PINs people guess first (same digit, straight runs, pairs).
 */
export function validatePin(raw) {
  const pin = String(raw == null ? '' : raw).trim();
  const fail = (code, message) => ({ ok: false, code, message });
  if (!pin) return fail('pin_empty', 'Choose a 4-digit PIN.');
  if (!/^\d+$/.test(pin)) return fail('pin_digits', 'Numbers only.');
  if (pin.length !== PIN_LENGTH) return fail('pin_length', 'Exactly 4 digits.');
  const d = [...pin].map(Number);
  const step = d[1] - d[0];
  const run = (step === 1 || step === -1 || step === 0) && d.every((x, i) => !i || x - d[i - 1] === step);
  if (run || (pin[0] === pin[2] && pin[1] === pin[3])) return fail('pin_easy', 'Too easy to guess — try another PIN.');
  return { ok: true, pin };
}
