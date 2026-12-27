import { sendApi } from './pocketbase';

// The gate bootstrap (PLAN_Gate_Pages_Whitelist_Leak, Sprint 1/2).
//
// GET /api/aerun/gate is the ONE read a caller behind the wall may make:
// forum name, favicon, the three mode flags, the maintenance fallback
// fields, the gate-page customisation config (Sprint 4 — `{}` until then),
// the enabled auth providers for the sign-in buttons, and the visitor's
// resolved active design card. Everything else the forum knows — header
// HTML, footer HTML, feature toggles, limits — is deliberately absent and
// stays behind the full /settings snapshot, which the server now refuses
// with 403 gate_closed to exactly the callers this bootstrap exists for.
//
// One-shot by design: AuthProvider fetches it once at boot, decides
// admission (client mirror of the server predicate) and, when admitted,
// switches to the full init. It never polls: a wall going up or down
// mid-session is picked up by the full-init settings subscription the
// moment the caller is admitted, and ProtectedRoute owns the page-level
// redirects.
export async function fetchGateBootstrap() {
  return sendApi('/api/aerun/gate');
}

// Client mirror of the server's isAdmitted (gate.go), over the SAME inputs
// the server predicate reads: the bootstrap flags plus the caller's own
// snapshot (/me projection style: role/status). Kept as a pure
// function of its arguments so the decision can be unit-tested without a
// provider mount — and so the two predicates are compared in one place.
//
//   - banned/deleted accounts are never admitted, in either mode;
//   - maintenance admits only the admin and root roles,
//     EXCEPT a guest with the wall off, who keeps spectating the public
//     part (owner ruling 2026-12-10, mirrored in gate.go);
//   - wall off: everyone else admitted (pending spectates, as on the
//     server);
//   - wall on: only an authenticated ACTIVE account.
//
// `verified` never gates admission — it gates writing (canPostGlobally).
export const passesMaintenance = (role) => role === 'admin' || role === 'root';

export function isAdmittedClient({ gate, status = '', role = '' } = {}) {
  if (!gate) return false;
  const isGuest = !status;
  if (isGuest) return !gate.whitelistMode;
  if (status === 'banned' || status === 'deleted') return false;
  if (gate.maintenanceMode) {
    return passesMaintenance(role);
  }
  if (!gate.whitelistMode) return true;
  return status === 'active';
}
