// Server half of the gate contract (PLAN_Gate_Pages_Whitelist_Leak, Sprint 1).
//
// The Go tests pin the BEHAVIOUR (matrix, /gate allowlist); this pins the
// WIRING, because a route that loses its `.BindFunc(requireAdmitted)` keeps
// answering 200 to a guest behind the wall while every unit test of the
// predicate still passes. The gated surface is listed here, route by route,
// and run.go must bind the middleware to each one. The always-public routes
// (/health, /gate, /me, /nicknames/check, the auth commands, the PWA pair)
// are pinned by their ABSENCE from that list.
//
// Run: node scripts/check-gate-contract.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const runGo = read('../backend/internal/platform/pocketbase/run.go');
const gateGo = read('../backend/internal/platform/pocketbase/gate.go');

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

// Every public read of forum data (Sprint 0 inventory). Each route line in
// run.go must carry the admission middleware.
const GATED_ROUTES = [
  ['GET', '/settings'],
  ['GET', '/roles'],
  ['GET', '/designs'],
  ['GET', '/designs/{id}'],
  ['GET', '/smiles'],
  ['GET', '/default-designs'],
  ['GET', '/default-designs/{key}'],
  ['GET', '/category-groups'],
  ['GET', '/categories'],
  ['GET', '/forum-index'],
  ['GET', '/forum-stats'],
  ['GET', '/users'],
  ['GET', '/users/search'],
  ['GET', '/users/{id}'],
  ['GET', '/users/{id}/characters'],
  ['GET', '/users/{id}/posts'],
  ['GET', '/characters/{id}'],
  ['GET', '/topics'],
  ['GET', '/topics/{id}'],
  ['GET', '/topics/{id}/stats'],
  ['GET', '/topics/{id}/context'],
  ['GET', '/topics/{id}/posts'],
  ['GET', '/posts/{id}'],
  ['GET', '/posts/{id}/voters'],
  ['GET', '/posts/{id}/reactions'],
  ['GET', '/reactions/catalog'],
  ['GET', '/users/{id}/reputation'],
  ['GET', '/peers/{id}'],
  ['GET', '/presence/guests'],
  ['GET', '/presence/online-users'],
  // The two presence LEAVES are deliberately NOT in this list: a caller an
  // emergency eviction just threw out (maintenance/wall) must still be able
  // to leave, and behind requireAdmitted that call is refused with the same
  // 403 — the presence row then lingers for a full TTL (the reported
  // "still online after being thrown out" screenshot). Both handlers are
  // self-scoped, so ungating grants nothing beyond one's own departure.
];

for (const [method, route] of GATED_ROUTES) {
  const needle = `group.${method}("${route}"`;
  const line = runGo.split('\n').find((l) => l.includes(needle));
  check(line !== undefined, `${method} ${route}: route not found in run.go`);
  if (line !== undefined) {
    check(
      /\.BindFunc\(requireAdmitted\)/.test(line),
      `${method} ${route}: must BindFunc(requireAdmitted) — an ungated public read is the whitelist leak this gate exists to close`,
    );
  }
}

// /gate itself must stay public: no admission middleware, or the wall
// pages could never bootstrap.
check(
  /group\.GET\("\/gate", gateHandler\)/.test(runGo),
  'GET /gate must be registered (the gate bootstrap)',
);
check(
  !/group\.GET\("\/gate"[^\n]*requireAdmitted/.test(runGo),
  'GET /gate must NOT be gated — it is the bootstrap behind the wall',
);

// The write-side trims live inside the handlers (presence heartbeat,
// telemetry, guest principal): pin that each consults the predicate.
for (const [file, handler] of [
  ['../backend/internal/platform/pocketbase/presence.go', 'heartbeatHandler'],
  ['../backend/internal/platform/pocketbase/visits_telemetry.go', 'telemetryVisitHandler'],
  ['../backend/internal/platform/pocketbase/guest_principal.go', 'createGuestPrincipalHandler'],
]) {
  const src = read(file);
  check(
    new RegExp(`func ${handler}\\b[\\s\\S]{0,600}?isAdmitted\\(`).test(src),
    `${handler} must refuse a caller behind the wall via isAdmitted (no wall writes)`,
  );
}

// The presence leaves must stay UNGATED (see the note on GATED_ROUTES):
// pinned by their absence of the middleware, so a well-meaning re-gating
// fails here loudly instead of silently reintroducing the lingering row.
for (const route of ['/presence/leave', '/presence/guest/leave']) {
  const line = runGo.split('\n').find((l) => l.includes(`group.POST("${route}"`));
  check(line !== undefined, `POST ${route}: route not found in run.go`);
  if (line !== undefined) {
    check(
      !/requireAdmitted/.test(line),
      `POST ${route}: must NOT BindFunc(requireAdmitted) — an evicted caller must still be able to leave presence`,
    );
  }
}

// /status stays a 200 health probe for everyone, presence only for the
// admitted: the handler must consult the predicate rather than 403.
const statusGo = read('../backend/internal/platform/pocketbase/status.go');
check(
  /func statusHandler[\s\S]{0,800}?isAdmitted\(/.test(statusGo),
  'statusHandler must consult isAdmitted and degrade to health-only behind the wall',
);

// /gate payload: the allowlist lives in gate.go. Pin the forbidden keys'
// absence from the payload construction (the Go test pins the wire shape;
// this pins it before the file grows a stray field).
for (const forbidden of ['headerHtml', 'customFooterHtml', 'enableReputation', '"google_client_secret"']) {
  check(
    !gateGo.includes(`"${forbidden}"`),
    `gate.go payload must not build a ${forbidden} field — /gate is an allowlist, not the snapshot`,
  );
}
check(
  gateGo.includes('"gate_closed"') || gateGo.includes('gate_closed'),
  'gate.go must emit the gate_closed error code (403 must be distinguishable from an empty forum)',
);

// Registration refuses server-side while closed/maintenance.
const registerGo = read('../backend/internal/platform/pocketbase/register.go');
check(
  /MaintenanceMode \|\| !gateSettings\.RegistrationEnabled/.test(registerGo),
  'registerHandler must refuse while maintenance is on or registration is off',
);

if (failures.length > 0) {
  console.error(`gate-contract regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(`OK  gate-contract: ${GATED_ROUTES.length} public reads bound to requireAdmitted`);
console.log('OK  gate-contract: /gate registered and ungated; wall writes refused in handlers');
console.log('OK  gate-contract: /gate payload allowlist; registration closed server-side');
