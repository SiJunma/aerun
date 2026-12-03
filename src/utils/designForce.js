// Pure helpers for the "force design for everyone" feature (brief §2/§5).
// No imports, no storage, no network — safe to unit-test in node.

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
