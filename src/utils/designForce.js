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

