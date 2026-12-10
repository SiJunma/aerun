import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  isBuiltinThemeId,
  isCustomId,
  isThemeChoiceAllowed,
  parseForceVersion,
  planGuestThemeAdoption,
  resolveGuestThemeAfterSignOut,
  shouldForceGuest,
} from '../src/utils/designForce.js';

test('builtin theme ids are the three built-in keys only', () => {
  assert.equal(isBuiltinThemeId('dark'), true);
  assert.equal(isBuiltinThemeId('light'), true);
  assert.equal(isBuiltinThemeId('neutral'), true);
  assert.equal(isBuiltinThemeId('some-custom-id'), false);
  assert.equal(isBuiltinThemeId(''), false);
  assert.equal(isBuiltinThemeId(null), false);
  assert.equal(isBuiltinThemeId(undefined), false);
});

test('theme choice is a master toggle: only an explicit false restricts', () => {
  assert.equal(isThemeChoiceAllowed({ allowUserCustomDesign: false }), false);
  assert.equal(isThemeChoiceAllowed({ allowUserCustomDesign: true }), true);
  // Fail-open before the snapshot lands (flag absent — the boot literal,
  // gate bootstrap and older servers all read as "allowed").
  assert.equal(isThemeChoiceAllowed({}), true);
  assert.equal(isThemeChoiceAllowed({ allowUserCustomDesign: undefined }), true);
  assert.equal(isThemeChoiceAllowed(null), true);
  assert.equal(isThemeChoiceAllowed(undefined), true);
});

// REGRESSION (reported after sign-out under a forced design): logging out
// dropped serverTheme to null, the palette re-derived from the stored guest
// theme ('light' from before the force) and repainted the forum white until
// DesignProvider's rewrite caught up — a reload "fixed" it because the
// rewrite had landed by then. The rule now: signing out changes NOTHING —
// the just-ended member session's theme is the guest theme (session
// continuity); only a manual pick, signing in as another user, or a
// force/no-choice rewrite may change it afterwards.
test('sign-out keeps the just-ended session theme (session continuity)', () => {
  const base = {
    storedGuestTheme: 'light',
    defaultDesignId: 'premium-lab-id',
    allowUserCustomDesign: true,
    designForceEnabled: true,
    designForceVersion: 3,
    storedForceVersion: 0,
  };
  assert.equal(resolveGuestThemeAfterSignOut({ ...base, memberTheme: 'premium-lab-id' }), 'premium-lab-id');
  assert.equal(resolveGuestThemeAfterSignOut({ ...base, memberTheme: 'neutral' }), 'neutral');
  assert.equal(resolveGuestThemeAfterSignOut(base), 'premium-lab-id');
  assert.equal(resolveGuestThemeAfterSignOut({ ...base, storedForceVersion: 3 }), 'light');
  assert.equal(resolveGuestThemeAfterSignOut({ ...base, designForceEnabled: false, allowUserCustomDesign: false }), 'premium-lab-id');
  assert.equal(resolveGuestThemeAfterSignOut({ ...base, designForceEnabled: false }), 'light');
  assert.equal(resolveGuestThemeAfterSignOut({ ...base, storedGuestTheme: null }), 'premium-lab-id');
  assert.equal(resolveGuestThemeAfterSignOut({ storedGuestTheme: null }), 'dark');
  assert.equal(resolveGuestThemeAfterSignOut({}), 'dark');
  assert.equal(resolveGuestThemeAfterSignOut(), 'dark');
});

// REGRESSION (reported sign-out desync): signing out left the palette on the
// member's theme while DesignProvider fell through to the forum default —
// header/background/CSS swapped, body[data-theme] did not. Root cause: the
// adoption write lived in a ThemeProvider effect that read prevThemeSource
// state, which the render-time sync had already reset to null in the same
// render that cleared the profile — the effect was dead on arrival, the
// event never fired, and localStorage kept the pre-login guest choice. The
// fix: adoption is a synchronous decision in logout(), BEFORE
// pb.authStore.clear(), via this pure planner; the ThemeProvider effect is
// only a backstop reading a ref mirror. These cases execute the decision
// itself; the wiring pins at the end assert the call sites and their order.
test('sign-out adoption plan: the member theme becomes the guest choice', () => {
  const base = {
    storedGuestTheme: 'light',
    defaultDesignId: 'premium-lab-id',
    allowUserCustomDesign: true,
    designForceEnabled: false,
    designForceVersion: 3,
    storedForceVersion: 0,
  };
  // The reported case: member ended on a custom design, stored guest choice
  // is an old built-in. Adopt the member's theme; it differs → write+event.
  assert.deepEqual(
    planGuestThemeAdoption({ ...base, memberTheme: 'premium-lab-id' }),
    { adopted: 'premium-lab-id', changed: true },
  );
  // Member theme already IS the stored guest choice: nothing to do (no
  // write, no event, no re-resolve).
  assert.deepEqual(
    planGuestThemeAdoption({ ...base, storedGuestTheme: 'premium-lab-id', memberTheme: 'premium-lab-id' }),
    { adopted: 'premium-lab-id', changed: false },
  );
  // No member theme (never had a server theme): nothing to adopt — the
  // stored guest choice stands and force rewrites apply on their own.
  assert.deepEqual(
    planGuestThemeAdoption({ ...base, memberTheme: null }),
    { adopted: null, changed: false },
  );
  assert.deepEqual(planGuestThemeAdoption(), { adopted: null, changed: false });
  assert.deepEqual(planGuestThemeAdoption({}), { adopted: null, changed: false });
  // No stored guest choice yet: the member theme is adopted (changed).
  assert.deepEqual(
    planGuestThemeAdoption({ ...base, storedGuestTheme: null, memberTheme: 'neutral' }),
    { adopted: 'neutral', changed: true },
  );
});

test('sign-out adoption is wired synchronously in logout() and backstopped by mirror state', () => {
  const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  const auth = read('../src/contexts/AuthProvider.jsx');
  const theme = read('../src/contexts/ThemeProvider.jsx');
  const design = read('../src/contexts/DesignProvider.jsx');

  // The primary path: logout() adopts BEFORE pb.authStore.clear() — the
  // order is the whole fix (any later placement re-creates the null window).
  const logoutIdx = auth.indexOf('const logout = useCallback');
  const adoptionIdx = auth.indexOf('planGuestThemeAdoption', logoutIdx);
  const clearIdx = auth.indexOf('pb.authStore.clear()', logoutIdx);
  assert.ok(logoutIdx !== -1, 'logout is declared');
  assert.ok(adoptionIdx !== -1 && adoptionIdx < clearIdx, 'logout() must adopt the guest theme BEFORE clearing the auth store');
  assert.match(auth, /adoptGuestTheme\(adopted, settingsRef\.current\?\.designForceVersion\)/, 'logout() persists via the shared adoptGuestTheme helper');

  // The backstop: ThemeProvider keeps a ref mirror written in the render
  // sync, and the effect adopts from the REF — never from prevThemeSource
  // state (that state is already null by effect time; reading it was the
  // dead-effect bug). The identifiers the forum-empty-state gate pins
  // (guestThemeForPalette(justEndedMemberTheme), wasSignedInRef, the
  // guest_theme setItem) are preserved: the render sync still derives
  // through guestThemeForPalette(justEndedMemberTheme), and the setItem
  // literal now lives in adoptGuestTheme, which both paths call.
  assert.match(theme, /guestThemeForPalette\(justEndedMemberTheme\)/, 'render sync still derives via guestThemeForPalette(justEndedMemberTheme)');
  assert.match(theme, /setLastMemberTheme\(justEndedMemberTheme\)/, 'render sync mirrors the just-ended theme into state');
  assert.match(theme, /const justEndedMemberTheme = lastMemberTheme;/, 'the adoption effect reads the mirror state, not the reset state');
  assert.match(theme, /wasSignedInRef/, 'the member → guest edge latch stays');
  assert.match(theme, /planGuestThemeAdoption\(\{/, 'the effect reuses the shared adoption decision');
  assert.match(design, /localStorage\.setItem\(makeStorageKey\('guest_theme', 'guest'\), adopted\)/, 'adoptGuestTheme performs the guest_theme write (pinned by check-forum-empty-state)');

  // The anti-flash hold: while a target fetch is outstanding the provider
  // must not answer null (the injection effect would strip the member
  // card's CSS/JS); it holds the last applied card instead.
  assert.match(design, /setLastAppliedCard\(resolvedDesignCard\)/, 'the resolved card is recorded as the last applied one');
  assert.match(design, /resolutionPending \? lastAppliedCard : null/, 'an outstanding fetch holds the previous card instead of null');
});

test('custom ids are non-empty ids that are not built-in', () => {
  assert.equal(isCustomId('some-custom-id'), true);
  assert.equal(isCustomId('dark'), false);
  assert.equal(isCustomId('light'), false);
  assert.equal(isCustomId('neutral'), false);
  assert.equal(isCustomId(''), false);
  assert.equal(isCustomId(null), false);
});

test('stored force version parses leniently, absent means 0', () => {
  assert.equal(parseForceVersion(null), 0);
  assert.equal(parseForceVersion(undefined), 0);
  assert.equal(parseForceVersion(''), 0);
  assert.equal(parseForceVersion('not-a-number'), 0);
  assert.equal(parseForceVersion('3'), 3);
  assert.equal(parseForceVersion(2), 2);
  assert.equal(parseForceVersion(2.9), 2);
  assert.equal(parseForceVersion(-1), 0);
});

test('force applies only when enabled and the stored version is older', () => {
  assert.equal(shouldForceGuest(0, true, 1), true);
  assert.equal(shouldForceGuest(null, true, 1), true);
  assert.equal(shouldForceGuest(undefined, true, 2), true);
  assert.equal(shouldForceGuest('1', true, 2), true);
  // A choice made after the force beats it until the next enable.
  assert.equal(shouldForceGuest(1, true, 1), false);
  assert.equal(shouldForceGuest(2, true, 1), false);
  // No force, no rewrite — whatever the versions say.
  assert.equal(shouldForceGuest(0, false, 1), false);
  assert.equal(shouldForceGuest(0, false, 0), false);
  // Enabling for the first time (version 0 -> 1) still forces old guests.
  assert.equal(shouldForceGuest(0, true, 0), false);
});
