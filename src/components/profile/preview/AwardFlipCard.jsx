import React, { useState } from 'react';
import HtmlContent from '../../common/HtmlContent';
import { resolveAvatarUrl } from '../../../utils/identity';

/**
 * AwardFlipCard — one award as a 3D flip card (owner, 2026-12-29),
 * shared by the profile awards grid and the admin form preview.
 * Front: big image, centered title, level badge. Click / Enter /
 * Space flips to the back: the grant reason (HTML) when present,
 * otherwise the award description; both when both exist. With
 * neither, flipping is disabled. Reduced motion drops the animation.
 */
const AwardFlipCard = ({
  title,
  imageUrl = '',
  icon = '',
  levelLabel = '',
  descriptionHtml = '',
  reasonHtml = '',
  flipLabel = '',
  reasonLabel = '',
}) => {
  const [flipped, setFlipped] = useState(false);
  const canFlip = Boolean(reasonHtml?.trim() || descriptionHtml?.trim());

  const toggle = () => { if (canFlip) setFlipped((v) => !v); };
  const onKeyDown = (e) => {
    if (!canFlip) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  };

  return (
    <div
      className={`profile-award-flip${flipped ? ' is-flipped' : ''}${canFlip ? ' is-flippable' : ''}`}
      role={canFlip ? 'button' : undefined}
      tabIndex={canFlip ? 0 : undefined}
      aria-pressed={canFlip ? flipped : undefined}
      aria-label={canFlip ? (flipLabel || title) : undefined}
      onClick={toggle}
      onKeyDown={onKeyDown}
    >
      <div className="profile-award-flip__inner">
        <div className="ui-card profile-award profile-award-flip__face profile-award-flip__front">
          <div className="ui-card__body ui-form profile-award__body">
            {imageUrl ? (
              <img className="profile-award__image" src={resolveAvatarUrl(imageUrl)} alt="" />
            ) : icon ? (
              <span className="profile-award__icon" aria-hidden="true">{icon}</span>
            ) : null}
            <span className="profile-award__title">{title}</span>
            {levelLabel && (
              <span className="ui-badge ui-badge--inline profile-award__level">{levelLabel}</span>
            )}
          </div>
        </div>
        <div
          className="ui-card profile-award profile-award-flip__face profile-award-flip__back"
          aria-hidden={!flipped}
        >
          <div className="ui-card__body ui-form profile-award__body profile-award__back-body">
            {reasonHtml?.trim() && (
              <div className="profile-award__reason">
                {reasonLabel && <span className="profile-award__reason-label">{reasonLabel}: </span>}
                <HtmlContent className="profile-award__desc profile-award__reason-value" html={reasonHtml} />
              </div>
            )}
            {descriptionHtml?.trim() && (
              <HtmlContent className="ui-muted profile-award__desc" html={descriptionHtml} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AwardFlipCard;
