import { resolveAvatarUrl } from '../api/avatars';
import { translations } from '../i18n/dictionary.js';

export { resolveAvatarUrl };

// identity.js — the single source for a MISSING identity's placeholder display.
//
// Deletion is SOFT: a removed account keeps its nickname and its avatar, so
// there is no "deleted" identity to draw and no separate deleted placeholder
// anymore. What can still be missing is only the AVATAR itself — a live
// member who never uploaded one, or an author payload with no name at all —
// and both draw the SAME thing: the forum's no-avatar placeholder
// (`customPlaceholder`, resolved from `resolvedDesign.placeholderNoAvatar`)
// or, when no placeholder is configured, a DiceBear shapes avatar seeded by
// the name. Initials are never drawn for a live member: after an avatar is
// deleted, profile and everywhere show the placeholder or the shapes.
//
// That fallback is this module. It is deliberately a plain function, not a
// second component: ForumAuthorName / ForumAuthorAvatar (posts) and
// DirectMessages (inbox) already own their markup, and the only thing that
// has to be shared is the NAME and the AVATAR URL for the missing case.
//
// The distinguishing signal is the NAME, not the id: it only seeds the
// shapes fallback, so two members never share one picture by accident. A
// guest keeps its own placeholder (`resolvedDesign.placeholderGuest`,
// resolved by the caller), which is the one case that does NOT go through
// here.

/**
 * deletedDisplayName returns the localized placeholder name for a removed
 * (or otherwise unresolvable) identity. `lang` is the active language code.
 *
 * A custom `name` from a forum setting wins when present, so an owner who wants
 * a specific label ("Banned", "Former member") gets it everywhere; otherwise the
 * built-in localized default is used.
 */
export function deletedDisplayName(lang, name) {
  if (typeof name === 'string' && name.trim()) return name.trim();
  const dict = translations[lang] || translations.en;
  return dict?.common?.deleted_user || translations.en.common.deleted_user;
}

/**
 * placeholderAvatarUrl returns the DEFAULT placeholder avatar for an identity
 * with no photo: a DiceBear shapes image seeded by the name, so it is stable
 * per member and never an initial. A name that is EMPTY is an account with
 * neither avatar nor name, and it collapses to the same shapes image seeded
 * with the fixed 'no-avatar' seed in every surface and every language.
 *
 * That is why the DM inbox passes the raw participantNames entry rather than
 * the localized "Удалённый пользователь" label: the label would seed the
 * avatar with a language-dependent value, which is the very drift this helper
 * exists to remove.
 *
 * `size` is the DiceBear image size in pixels.
 */
export function placeholderAvatarUrl(name, size = 40) {
  const seed = typeof name === 'string' && name.trim() ? name.trim() : 'no-avatar';
  return `https://api.dicebear.com/9.x/shapes/svg?seed=${encodeURIComponent(seed)}&size=${size}`;
}

/**
 * identityAvatar resolves the avatar to draw for a possibly-photoless identity,
 * in priority order:
 *
 *   1. the identity's OWN resolved avatar (a live member with a photo — a
 *      soft-deleted member keeps theirs too);
 *   2. the admin-uploaded custom placeholder for members without an avatar, if
 *      one is set (`customPlaceholder` — the resolved placeholder from
 *      resolveActiveDesign: `resolvedDesign.placeholderNoAvatar`, resolved
 *      through resolveAvatarUrl like any other avatar);
 *   3. the DiceBear shapes default, seeded by `name` (empty name → the
 *      fixed 'no-avatar' seed).
 *
 * This is the ONE place a render site should ask "what picture do I show for
 * this identity?", so the custom placeholder and the default can never drift
 * between posts, thumbnails and the DM inbox.
 *
 * `size` only matters for the default (DiceBear size in pixels); a custom or
 * resolved image carries its own dimensions.
 */
export function identityAvatar({ name, avatar, customPlaceholder, size = 40 }) {
  const own = resolveAvatarUrl(avatar);
  if (own) return own;
  const custom = resolveAvatarUrl(customPlaceholder);
  if (custom) return custom;
  return placeholderAvatarUrl(name, size);
}
