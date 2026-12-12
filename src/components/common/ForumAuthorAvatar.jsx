/* eslint-disable react-refresh/only-export-components */
import React from 'react';
import { TooltipTrigger } from './Tooltip';
import { useI18n } from '../../contexts/I18nProvider';
import { useDesign } from '../../contexts/DesignProvider';
import { resolveAvatarUrl } from '../../api/avatars';
import { identityAvatar } from '../../utils/identity';

// In-memory cache for avatar URLs
const avatarCache = new Map();

// invalidateAvatarCache drops the in-memory avatar for one account, so the
// next render re-reads the DTO instead of replaying the pre-change picture.
// Called after the caller's own avatar is uploaded or deleted: the DTO leads
// whenever it carries an avatar_url, but a deleted avatar leaves the DTO
// empty and the stale cache entry would resurrect the old picture.
export const invalidateAvatarCache = (userId) => {
  if (!userId) return;
  avatarCache.delete(`user_${userId}`);
};

/**
 * Shared component to display an author's avatar.
 * Uses the frozen/provided avatar directly without spawning real-time Firestore listeners.
 */
const ForumAuthorAvatar = ({
  author,          // nested AuthorRef DTO: preferred avatar_url + ids
  userId,
  characterId,
  isCharacter,
  fallbackName,
  initialAvatar,
  size = 32,
  roundedCircle = false,
  className = '',
  isOnline = false,
}) => {
  const { t } = useI18n();
  const { resolvedDesign } = useDesign();

  // The DTO carries the resolved ids; fall back to the explicit props so
  // existing call sites keep working unchanged.
  const authorCharId = author?.character_id && typeof author.character_id === 'string' && author.character_id.trim() !== '' ? author.character_id.trim() : null;
  const authorUserId = author?.user_id && typeof author.user_id === 'string' && author.user_id.trim() !== '' ? author.user_id.trim() : null;
  const validCharId = isCharacter && characterId && typeof characterId === 'string' && characterId.trim() !== '' ? characterId.trim() : (isCharacter ? authorCharId : null);
  const validUserId = userId && typeof userId === 'string' && userId.trim() !== '' ? userId.trim() : authorUserId;
  const cacheKey = validCharId ? `char_${validCharId}` : (validUserId ? `user_${validUserId}` : null);

  if (initialAvatar && cacheKey) {
    avatarCache.set(cacheKey, initialAvatar);
  }

  const cachedAvatar = cacheKey ? avatarCache.get(cacheKey) : null;
  // A live member without a photo — and an author with no name at all —
  // draw the forum's no-avatar placeholder, or DiceBear shapes seeded by
  // their name when no placeholder is configured. There is no separate
  // "deleted" placeholder anymore: deletion is soft, nickname and avatar
  // survive it, so a nameless author is simply an account without an avatar
  // and without a name. Initials are never drawn here.
  const placeholderName = fallbackName ?? author?.display_name;
  const placeholder = identityAvatar({
    name: placeholderName || '',
    avatar: '',
    customPlaceholder: resolvedDesign?.placeholderNoAvatar,
    size,
  });
  // The DTO's avatar_url (resolved server-side) leads. For guests without a
  // custom avatar, fall back to the admin-uploaded guest placeholder, then
  // the explicit initialAvatar, then the cache; anything unresolved degrades
  // to the placeholder rather than a broken image.
  let avatarSource = author?.avatar_url;
  if (author?.kind === 'guest' && !avatarSource) {
    avatarSource = resolvedDesign?.placeholderGuest;
  }
  if (!avatarSource) {
    avatarSource = initialAvatar ?? cachedAvatar;
  }
  const finalAvatar = resolveAvatarUrl(avatarSource) || placeholder;

  const dotSizeClass = size >= 80
    ? 'author-avatar__dot--lg'
    : size >= 48
      ? 'author-avatar__dot--md'
      : 'author-avatar__dot--sm';

  // roundedCircle is accepted for backward compatibility with call sites
  // that still pass it; the round shape is now the module default
  // (.author-avatar__img { border-radius: 50% }).
  void roundedCircle;

  return (
    <span className="author-avatar author-avatar__wrap">
      <img
        src={finalAvatar}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        className={`author-avatar__img ${className}`.trim()}
        alt={fallbackName || 'Avatar'}
        referrerPolicy="no-referrer"
        onError={(e) => {
          e.target.onerror = null;
          e.target.src = placeholder;
        }}
      />
      {isOnline && (
        <TooltipTrigger content={t('avatar.online')}><span
 className={`online-status-dot author-avatar__dot ${dotSizeClass}`}
 /></TooltipTrigger>
      )}
    </span>
  );
};

export default ForumAuthorAvatar;

