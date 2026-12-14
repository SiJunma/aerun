// Two-step registration contract (PLAN_Gate_Pages_Whitelist_Leak, Sprint 5).
//
// Pins the step machine shared by RegisterPage and AuthModal: step 1 is
// identity (nickname checked before continuing, message to the admin,
// terms consent only when configured), step 2 is authentication. Pins the
// nickname race returning to step 1, and that the OAuth path delivers the
// pending message exactly once through /auth/registration-message while
// ordinary provider sign-in (no is_registering flag) never does.
//
// Run: node scripts/check-two-step-registration.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const form = stripComments(read('../src/components/auth/RegisterForm.jsx'));
const authProvider = stripComments(read('../src/contexts/AuthProvider.jsx'));
const registerPage = read('../src/pages/RegisterPage.jsx');
const modal = read('../src/components/modals/AuthModal.jsx');
const gateShell = stripComments(read('../src/components/layout/GateFormShell.jsx'));
const migration = read('../backend/internal/migrations/1797600000_registration_message_sent.go');
const runGo = read('../backend/internal/platform/pocketbase/run.go');

// ── One shared machine, both containers ──────────────────────────────────
check(/const \[step, setStep\] = useState\(1\)/.test(form), 'RegisterForm must own step 1/2 state');
check(/step === 1 \?/.test(form), 'step 1 (identity) must render before authentication');
check(/registration_as/.test(form) && /common\.edit/.test(form), 'step 2 must summarise the nickname and offer Edit back to step 1');
check(!/nickname\.trim\(\) \|\| t\('auth\.optional_nickname'\)/.test(form) && /registration_as_random/.test(form), 'step 2 summary must not substitute the field label for an empty nickname — it must say a random one will be generated');
check(/<RegisterForm registerAs="page" \/>/.test(registerPage), 'RegisterPage must use the shared RegisterForm');
check(/<RegisterForm onSuccess=\{onHide\} registerAs="modal" \/>/.test(modal), 'AuthModal must use the same RegisterForm');
check(/suppressTerms/.test(registerPage) && /suppressTerms=\{gatePageKey === 'register'\}/.test(modal), 'both containers must suppress the shell-level duplicate terms checkbox');

// ── Step 1 gates ─────────────────────────────────────────────────────────
check(/checkNicknameExists\(nickname\.trim\(\)\)/.test(form), 'step 1 must check nickname availability before continuing');
check(/registration_step2_hint/.test(form), 'step 1 must explain that authentication comes next');
check(/hasTerms && \([\s\S]{0,120}termsHtml|hasTerms = Boolean\(registerCfg\.termsHtml \|\| registerCfg\.termsUrl\)/.test(form), 'terms presence must come from the register gate config');
check(/<TermsConsent[\s\S]{0,300}checked=\{termsChecked\}/.test(form), 'step 1 must render controlled TermsConsent when terms are configured');
check(/disabled=\{busy \|\| !termsAccepted\}/.test(form), 'Continue must stay disabled until terms are accepted (when configured)');

// ── Step 2 keeps identity state ──────────────────────────────────────────
check(/const \[nickname, setNickname\]/.test(form) && /const \[adminMessage, setAdminMessage\]/.test(form), 'nickname and admin message must be component state preserved across steps');
check(/onClick=\{\(\) => setStep\(1\)\}/.test(form), 'Edit must return to step 1 without clearing fields');
check(/registerWithEmail\(email\.trim\(\), password, nickname\.trim\(\), adminMessage\.trim\(\)/.test(form), 'email step 2 must send nickname and admin message in the existing call');
check(/pending_nickname/.test(form) && /pending_message/.test(form) && /is_registering/.test(form), 'OAuth preparation must snapshot pending nickname/message behind is_registering');

// ── Nickname race returns to step 1 ──────────────────────────────────────
check(/returnToStepOneWithNicknameError/.test(form), 'email nickname race must return to step 1');
check(/nickname is already taken/.test(form) && /error_nickname_taken_at_registration/.test(form), 'the server nickname-taken message must map to the race wording on step 1');
check(/setStep\(1\)/.test(form) && /setNicknameError/.test(form), 'race handling must preserve the form and show the nickname error on step 1');

// ── OAuth delivery: registered-only, best-effort, once ───────────────────
check(/if \(isRegistering\) \{[\s\S]{0,1200}registration-message/.test(authProvider), 'AuthProvider must deliver pending_message only under is_registering');
check(/pendingNickname/.test(authProvider) && /me\/nickname/.test(authProvider), 'AuthProvider must still apply the pending nickname for OAuth registrations');
check(/could not deliver pending registration message/.test(authProvider), 'OAuth message delivery failures must be logged, not thrown into sign-in');
check(/registration_message_sent/.test(migration), 'migration must add the one-shot delivery flag');
check(/group\.POST\("\/auth\/registration-message", registrationMessageHandler\)\.BindFunc\(enforceIdempotency\)/.test(runGo), 'registration-message route must be registered with idempotency');

// ── Terms shell contract ─────────────────────────────────────────────────
check(/!suppressTerms && page === 'register'/.test(gateShell), 'GateFormShell must not duplicate the controlled step-1 consent');

if (failures.length > 0) {
  console.error(`two-step-registration regressions (${failures.length}):\n`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('OK  two-step-registration: one shared step machine for page and modal');
console.log('OK  two-step-registration: nickname race returns to step 1 with data preserved');
console.log('OK  two-step-registration: OAuth message delivery is registering-only and best-effort');
