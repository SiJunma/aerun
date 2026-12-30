import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import ForumModal from '../../common/ForumModal';
import HtmlContent from '../../common/HtmlContent';
import AwardLevelStats from '../../common/AwardLevelStats';
import { useI18n } from '../../../contexts/I18nProvider';
import { fetchAwardHoldersPublic } from '../../../api/economy';
import { resolveAvatarUrl } from '../../../utils/identity';
import { AwardIcon } from './AwardCard';

/**
 * AwardDetailsModal — award details from the profile grid (owner,
 * 2026-12-29): big icon, title, description, the grant reason
 * («За что: …»), holders count + percent of members (split by level
 * for a leveled award), and the list of other holders. A secret award shows only the award's own info —
 * the server returns no holders/count/percent for it (staff aside).
 */
const AwardDetailsModal = ({ award, onClose }) => {
  const { t, lang } = useI18n();
  const [fetched, setFetched] = useState(null);

  const defId = award?.defId || '';
  useEffect(() => {
    if (!defId) return undefined;
    let alive = true;
    fetchAwardHoldersPublic(defId)
      .then((res) => { if (alive) setFetched({ defId, data: res || {} }); })
      .catch(() => { if (alive) setFetched({ defId, data: {} }); });
    return () => { alive = false; };
  }, [defId]);
  const holders = fetched?.defId === defId ? fetched.data : null;

  if (!award) return null;

  const showHolders = holders && !holders.secret && holders.holders_count != null;
  const others = showHolders
    ? (holders.items || []).filter((h) => h.user_id !== award.ownerId)
    : [];
  const percent = showHolders
    ? (holders.percent > 0 && holders.percent < 1 ? '<1' : String(Math.round(holders.percent || 0)))
    : '';

  return (
    <ForumModal show onHide={onClose} title={t('economy.award_title')}>
      <div className="ui-stack profile-award-details">
        <div className="profile-award-details__head">
          <AwardIcon imageUrl={award.imageUrl} icon={award.icon} size="lg" />
          <div className="profile-award-details__head-main">
            <span className="profile-award-details__title">{award.title}</span>
            {award.levelLabel && (
              <span className="ui-badge ui-badge--inline ui-badge--muted profile-award__level">
                {award.levelLabel}
              </span>
            )}
            {award.dateLabel && <span className="ui-muted">{award.dateLabel}</span>}
          </div>
        </div>

        {award.descriptionHtml?.trim() && (
          <HtmlContent className="profile-award-details__desc" html={award.descriptionHtml} />
        )}

        {award.reasonHtml?.trim() && (
          <div className="profile-award__reason">
            <span className="profile-award__reason-label">{t('economy.award_reason_label')}: </span>
            <HtmlContent className="profile-award__reason-value" html={award.reasonHtml} />
          </div>
        )}

        {holders === null && !award.secret && (
          <p className="ui-muted">{t('common.loading')}</p>
        )}

        {showHolders && (
          <div className="profile-award-details__receipt">
            <p className="profile-award-details__stats">
              <Users size={16} aria-hidden="true" />
              {t('economy.award_holders_stats', {
                count: holders.holders_count,
                percent,
              })}
            </p>
            <AwardLevelStats stats={holders.level_stats} />
            <div className="ui-stack ui-stack--xs">
              <h3 className="ui-subtitle profile-award-details__holders-title">{t('economy.award_holders_others')}</h3>
              {others.length === 0 ? (
                <p className="ui-muted">{t('economy.award_holders_none_else')}</p>
              ) : (
                <ul className="ui-stack ui-stack--xs profile-award-details__holders">
                  {others.map((holder) => (
                    <li key={holder.user_id} className="profile-award-details__holder">
                      <Link
                        to={`/profile/${holder.user_id}`}
                        aria-label={holder.nickname || holder.user_id}
                        onClick={onClose}
                      >
                        {holder.avatar_url ? (
                          <img
                            className="profile-award-details__holder-avatar"
                            src={resolveAvatarUrl(holder.avatar_url)}
                            alt=""
                          />
                        ) : (
                          <span className="profile-award-details__holder-avatar profile-award-details__holder-avatar--empty" aria-hidden="true" />
                        )}
                      </Link>
                      <Link
                        className="profile-award-details__holder-nick"
                        to={`/profile/${holder.user_id}`}
                        onClick={onClose}
                      >
                        {holder.nickname || holder.user_id}
                      </Link>
                      {holders.level_stats?.length > 0 && holder.level >= 1 && (
                        <span className="ui-badge ui-badge--inline ui-badge--muted profile-award__level">
                          {t('economy.award_level_number', { level: holder.level })}
                        </span>
                      )}
                      <span className="ui-muted profile-award-details__holder-date">
                        {holder.created ? new Date(holder.created).toLocaleDateString(lang) : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </ForumModal>
  );
};

export default AwardDetailsModal;
