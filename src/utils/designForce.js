// Pure helpers for the "force design for everyone" feature (brief §2/§5)
// and the theme-choice master toggle. No imports, no storage, no network —
// safe to unit-test in node.

export const BUILTIN_THEME_IDS = ['dark', 'light', 'neutral'];

export const isBuiltinThemeId = (id) => (
  typeof id === 'string' && BUILTIN_THEME_IDS.includes(id)
);

// A stored theme id that names a custom design: any non-empty id that is
// not one of the three built-in theme keys.
export const isCustomId = (id) => (
  typeof id === 'string' && id.length > 0 && !isBuiltinThemeId(id)
);

// The guest force-version stamp (guest_theme_force_version) is an int;
// absent, empty or unparsable reads as 0 ("never chose after a force").
export const parseForceVersion = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
};

// A guest's stored theme predates the current force: rewrite it to the
// forum default. A choice made after the force (stored version >= force
// version) beats the force until the next enable.
export const shouldForceGuest = (storedVersion, forceEnabled, forceVersion) => {
  if (!forceEnabled) return false;
  return parseForceVersion(storedVersion) < parseForceVersion(forceVersion);
};
// The theme-choice master toggle (admin setting `allowUserCustomDesign`).
// ON: users pick any design — built-in or custom — in the profile picker
// (members) or the navbar dropdown (guests). OFF: there is no choice at
// all — the pickers are not rendered and the resolver ignores any saved
// theme (built-in or custom alike), so everyone sees the design the admin
// set as the forum default. Fail-open: until the settings snapshot lands
// the flag is absent (undefined) and choice reads as allowed, matching the
// server's pre-snapshot behaviour; only an explicit `false` restricts.
export const isThemeChoiceAllowed = (settings) => settings?.allowUserCustomDesign !== false;

// What a guest\'s theme becomes the moment a member signs out (serverTheme
// falls to null and the palette re-derives from the stored guest choice).
//
// Session continuity comes FIRST: a just-signed-out guest IS the member who
// just left, so the theme they were just looking at is the guest theme —
// signing out must not change the design at all. (Resurrecting the older
// stored guest choice instead flashed the pre-login built-in over the
// member\'s design until the resolver rewrite caught up.) The theme then
// changes only through the usual doors: a manual pick, signing in as a
// user with another theme, or a force/no-choice rewrite — DesignProvider\'s
// rewrite of the adopted guest choice handles the last two, and the
// adoption stamps the current force version so a choice made during the
// session counts as "after the force".
//
// Without a just-ended member theme (cold guest boot, or a member who
// never had a server theme), the stored guest choice stands — unless
// choice is off, or a force the stored choice predates is on, in which
// case the admin default wins. Fail-open like the toggle: no snapshot
// yet (defaultId/stampVersion absent) keeps the stored choice.
export const resolveGuestThemeAfterSignOut = ({
  memberTheme,
  storedGuestTheme,
  defaultDesignId,
  allowUserCustomDesign,
  designForceEnabled,
  designForceVersion,
  storedForceVersion,
} = {}) => {
  if (memberTheme) return memberTheme;
  const fallback = defaultDesignId || 'dark';
  if (!storedGuestTheme) return fallback;
  if (allowUserCustomDesign === false) return fallback;
  if (shouldForceGuest(storedForceVersion, designForceEnabled, designForceVersion)) return fallback;
  return storedGuestTheme;
};

// The sign-out adoption write itself, as one pure decision: given what the
// member session ended with, what is already stored as the guest choice, and
// the force snapshot, decide what to persist (and whether to announce it).
//
// WHY IT MUST BE SYNCHRONOUS AND BEFORE THE STORE CLEAR. The obvious home —
// a ThemeProvider effect watching `profile` go null — is dead on arrival:
// the render-time theme sync in ThemeProvider resets its prevThemeSource
// state to null during the very render that clears the profile, so by the
// time the effect runs both that state AND the was-signed-in latch have
// already moved on, and the adoption never fires. DesignProvider then keeps
// the pre-login guest choice, its target falls through to the forum default,
// and the palette stays on the member's theme while the header/background/
// CSS swap to the default card — exactly the reported desync. So the write
// happens in logout() itself, before pb.authStore.clear() hands the null
// profile to every subscriber: DesignProvider's guest target is already the
// adopted theme when profile falls null, no null window, no fetch, no flash.
// The ThemeProvider effect reuses this same decision as a backstop for the
// sign-out paths logout() never sees (dead session at boot, another tab).
//
// `adopted` is null when there is nothing to adopt (no member theme at all):
// the stored guest choice then simply stands, and force/no-choice rewrites in
// DesignProvider still apply on their own schedule. `changed` is false when
// the stored choice already IS the adopted one — no write, no event, nothing
// to re-resolve.
export const planGuestThemeAdoption = ({
  memberTheme,
  storedGuestTheme,
  defaultDesignId,
  allowUserCustomDesign,
  designForceEnabled,
  designForceVersion,
  storedForceVersion,
} = {}) => {
  if (!memberTheme) return { adopted: null, changed: false };
  const adopted = resolveGuestThemeAfterSignOut({
    memberTheme,
    storedGuestTheme,
    defaultDesignId,
    allowUserCustomDesign,
    designForceEnabled,
    designForceVersion,
    storedForceVersion,
  });
  return { adopted, changed: adopted !== (storedGuestTheme || null) };
};
