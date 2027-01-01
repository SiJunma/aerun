import React from 'react';
import { Award } from 'lucide-react';
import { resolveAvatarUrl } from '../../../utils/identity';

/**
 * AwardCard — one award as a compact horizontal card (owner,
 * 2026-12-29, replacing the flip card): icon left, title + short
 * text + date right. The card shows the award's short text, never
 * a truncated description (owner, 2026-12-29); no short text — no
 * text line. Shared by the profile awards grid
 * (click opens the details modal) and the admin form preview
 * (not clickable). No rarity — the forum has none.
 */
export const AwardIcon = ({ imageUrl = '', icon = '', size = 'md' }) => (
  <span className={`profile-award__icon-disc profile-award__icon-disc--${size}`} aria-hidden="true">
    {imageUrl ? (
      <img className="profile-award__icon-image" src={resolveAvatarUrl(imageUrl)} alt="" />
    ) : icon ? (
      <span className="profile-award__icon-glyph">{icon}</span>
    ) : (
      <Award className="profile-award__icon-fallback" aria-hidden="true" />
    )}
  </span>
);

const AwardCard = ({
  title,
  imageUrl = '',
  icon = '',
  levelLabel = '',
  shortText = '',
  dateLabel = '',
  progress = null,
  onClick = null,
  detailsLabel = '',
}) => {
  const body = (
    <>
      <AwardIcon imageUrl={imageUrl} icon={icon} />
      <span className="profile-award__main">
        <span className="profile-award__title">{title}</span>
        {shortText?.trim() && (
          <span className="ui-muted profile-award__desc">{shortText}</span>
        )}
        {progress && (
          <span className="profile-award__progress">
            <progress
              className="achievements-progress"
              value={Math.min(progress.current ?? 0, progress.target)}
              max={progress.target}
              aria-label={progress.label || ''}
            />
            {progress.label && <span className="ui-muted">{progress.label}</span>}
          </span>
        )}
        {(dateLabel || levelLabel) && (
          <span className="profile-award__meta">
            {levelLabel && (
              <span className="ui-badge ui-badge--inline ui-badge--muted profile-award__level">
                {levelLabel}
              </span>
            )}
            {dateLabel && <span className="ui-muted">{dateLabel}</span>}
          </span>
        )}
      </span>
    </>
  );

  if (!onClick) {
    return <div className="ui-card profile-award">{body}</div>;
  }
  return (
    <button
      type="button"
      className="ui-card profile-award profile-award--clickable"
      onClick={onClick}
      aria-label={detailsLabel ? `${title} — ${detailsLabel}` : title}
    >
      {body}
    </button>
  );
};

export default AwardCard;
