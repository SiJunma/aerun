import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import ForumModal from '../../common/ForumModal';
import HtmlContent from '../../common/HtmlContent';
import AwardLevelGroups from '../../common/AwardLevelStats';
import { useI18n } from '../../../contexts/I18nProvider';
import { fetchPublicAchievementHolders } from '../../../api/achievements';
import { resolveAvatarUrl } from '../../../utils/identity';
import { AwardIcon } from './AwardCard';

/**
 * AchievementDetailsModal — achievement details from the profile
 * cards (owner, 2026-12-31: «карточки как у наград»): big icon,
 * title, HTML description, the condition in human words, progress
 * where the owner surface knows it, how this badge was obtained
 * (auto / claim / manual — a manual unlock must not read as earned
 * by condition) and who holds it. A secret achievement reveals
 * holders only to holders and staff; the server enforces that and
 * answers secret:true with nothing else to everyone else.
 */
const AchievementDetailsModal = ({ achievement, onClose }) => {
  const { t, lang } = useI18n();
  const [fetched, setFetched] = useState(null);

  const defId = achievement?.defId || '';
  useEffect(() => {
    if (!defId) return undefined;
    let alive = true;
    fetchPublicAchievementHolders(defId)
      .then((res) => { if (alive) setFetched({ defId, data: res || {} }); })
      .catch(() => { if (alive) setFetched({ defId, data: {} }); });
    return () => { alive = false; };
  }, [defId]);
  const holders = fetched?.defId === defId ? fetched.data : null;

  if (!achievement) return null;

  const showHolders = holders && !holders.secret && holders.holders_count != null;
  const allHolders = showHolders
    ? [...(holders.items || [])].sort((a, b) => {
      const at = Date.parse(a.created || '') || 0;
      const bt = Date.parse(b.created || '') || 0;
      return at - bt;
    })
    : [];
  const percent = showHolders
    ? (holders.percent > 0 && holders.percent < 1 ? '<1' : String(Math.round(holders.percent || 0)))
    : '';
  const isLeveled = showHolders && holders.level_stats?.length > 0;
  const levelGroups = isLeveled
    ? [...new Set(allHolders.map((h) => Math.max(1, h.level || 1)))]
      .sort((a, b) => a - b)
      .map((level) => {
        const items = allHolders.filter((h) => Math.max(1, h.level || 1) === level);
        return {
          level,
          items,
          count: items.length,
          percent: holders.members_total > 0
            ? (items.length * 100) / holders.members_total
            : 0,
        };
      })
    : [];
  const showProgress = achievement.progressTarget !== null
    && achievement.progressTarget !== undefined;

  const renderHolder = (holder) => {
    const isOwner = holder.user_id === achievement.ownerId;
    return (
      <li
        key={holder.user_id}
        className={`ui-card profile-award-details__holder${isOwner ? ' profile-award-details__holder--owner' : ''}`}
      >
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
        <span className="ui-muted profile-award-details__holder-date">
          {holder.created ? new Date(holder.created).toLocaleDateString(lang) : ''}
        </span>
      </li>
    );
  };

  return (
    <ForumModal show onHide={onClose} title={t('achievements.details_title')}>
      <div className="ui-stack profile-award-details">
        <div className="profile-award-details__head">
          <AwardIcon imageUrl={achievement.imageUrl} icon={achievement.icon} size="lg" />
          <div className="profile-award-details__head-main">
            <span className="profile-award-details__title">{achievement.title}</span>
            {achievement.levelLabel && (
              <span className="ui-badge ui-badge--inline ui-badge--muted profile-award__level">
                {achievement.levelLabel}
              </span>
            )}
            {achievement.dateLabel && <span className="ui-muted">{achievement.dateLabel}</span>}
          </div>
        </div>

        {achievement.descriptionHtml?.trim() && (
          <HtmlContent className="profile-award-details__desc" html={achievement.descriptionHtml} />
        )}

        {achievement.conditionLabel && (
          <p className="ui-muted">
            {t('achievements.condition_label', { condition: achievement.conditionLabel })}
          </p>
        )}

        {showProgress && (
          <div className="ui-stack ui-stack--xs">
            <span className="ui-muted">
              {t('achievements.progress', {
                current: achievement.progressCurrent ?? 0,
                target: achievement.progressTarget,
              })}
            </span>
            <progress
              className="achievements-progress"
              value={Math.min(achievement.progressCurrent ?? 0, achievement.progressTarget)}
              max={achievement.progressTarget}
              aria-label={t('achievements.progress', {
                current: achievement.progressCurrent ?? 0,
                target: achievement.progressTarget,
              })}
            />
          </div>
        )}

        {achievement.sourceLabel && (
          <p className="ui-muted">{achievement.sourceLabel}</p>
        )}

        {holders === null && (
          <p className="ui-muted">{t('common.loading')}</p>
        )}

        {showHolders && (
          <div className="profile-award-details__receipt">
            {!isLeveled && (
              <p className="profile-award-details__stats">
                <Users size={16} aria-hidden="true" />
                {t('economy.award_holders_stats', {
                  count: holders.holders_count,
                  percent,
                })}
              </p>
            )}
            <div className="ui-stack ui-stack--xs">
              <h3 className="ui-subtitle profile-award-details__holders-title">
                {t('economy.award_holders_who')}
              </h3>
              {allHolders.length === 0 ? (
                <p className="ui-muted">{t('economy.award_holders_none')}</p>
              ) : isLeveled ? (
                <div className="profile-award-details__holders">
                  <AwardLevelGroups groups={levelGroups} renderItem={renderHolder} />
                </div>
              ) : (
                <ul className="ui-stack ui-stack--cards profile-award-details__holders">
                  {allHolders.map(renderHolder)}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </ForumModal>
  );
};

export default AchievementDetailsModal;
