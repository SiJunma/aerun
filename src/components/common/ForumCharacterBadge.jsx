import React from 'react';
import { TooltipTrigger } from './Tooltip';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * Renders a "Character" badge with a tooltip showing the account owner's nickname.
 * Matches the style of role-badges.
 * 
 * Props:
 *   characterName {string?} — Name of the character the post was written as. When
 *                             given, the badge READS as that name instead of the
 *                             generic "Char." label: on a list row there is no
 *                             author header above it, so a badge that only says
 *                             "Char." is indistinguishable between two posts by
 *                             two different characters.
 *   ownerName    {string}  — Nickname of the user who owns the character mask
 *   size         {string?} — 'sm' for metadata lines, 'md' (default) for sidebar
 *   hideTooltip  {boolean} — Whether to suppress the tooltip (for list views)
 *   className    {string?} — Extra CSS classes
 */
const ForumCharacterBadge = ({ 
  characterName,
  ownerName, 
  size = 'md',
  hideTooltip = false,
  className = '' 
}) => {
  const { t } = useI18n();
  
  const isSm = size === 'sm';
  // A known name always wins over the generic label; the label is the fallback
  // for the sidebar, where the character name is already the headline above it.
  const named = typeof characterName === 'string' ? characterName.trim() : '';
  const label = named || (isSm 
    ? t('character.badge_short')
    : t('character.badge_long'));
    
  // If ownerName is not provided, we just show the badge without tooltip
  const showTooltip = !hideTooltip && !!ownerName;

  // The badge sits on the same line as the topic headline and must never be
  // the thing that wraps it, so a long character name truncates instead.
  const badge = (
    <span
      className={`role-badge badge-character ${showTooltip ? 'badge-character--tooltip' : 'badge-character--plain'} ${isSm ? 'badge-character-sm' : ''} ${className}`}
    >
      <span className="badge-character-name">{label}</span>
    </span>
  );

  // Полное имя маски — кастомный тултип (не нативный title); владелец —
  // тот же TooltipTrigger вместо старого CSS-only .ui-tooltip шелла.
  const namedBadge = named ? (
    <TooltipTrigger content={named}>{badge}</TooltipTrigger>
  ) : (
    badge
  );

  if (!showTooltip) {
    return namedBadge;
  }

  return (
    <TooltipTrigger content={t('character.player_tooltip', { ownerName })}>
      {namedBadge}
    </TooltipTrigger>
  );
};

export default ForumCharacterBadge;
