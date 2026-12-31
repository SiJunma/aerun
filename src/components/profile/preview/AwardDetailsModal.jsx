import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import ForumModal from '../../common/ForumModal';
import HtmlContent from '../../common/HtmlContent';
import AwardLevelGroups from '../../common/AwardLevelStats';
import { useI18n } from '../../../contexts/I18nProvider';
import { fetchAwardHoldersPublic } from '../../../api/economy';
import { resolveAvatarUrl } from '../../../utils/identity';
import { AwardIcon } from './AwardCard';

/**
 * AwardDetailsModal — award details from the profile grid (owner,
 * 2026-12-29): big icon, title, description, the grant reason
 * («За что: …») and who has it, the profile owner included and
 * highlighted (owner, 2026-12-30): a leveled award groups the
 * holders by level (level chip + that level's own count and
 * percent, empty levels hidden, no overall total); a plain award
 * keeps the total count + percent above the flat list. Holders are
 * sorted by receipt time, oldest first. A secret award shows only
 * the award's own info — the server returns no holders/count/percent
 * for it (staff aside).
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
  // Everyone holding the award, the profile owner included (owner,
  // 2026-12-30), sorted by receipt time — oldest first, so the list
  // reads as the award's chronicle. The server already returns the
  // owner and each holder's grant date; it just sends newest first.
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
  // Leveled award (owner, 2026-12-30): «Кто получил» grouped by
  // level, each group carrying its own stats. The stats include the
  // profile owner, so the percent says how many members hold the
  // same award at the same level, owner among them.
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

  const renderHolder = (holder) => {
    // The profile owner's own row stands out (owner, 2026-12-30);
    // on your own profile it also carries a «Вы» chip.
    const isOwner = holder.user_id === award.ownerId;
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

        {award.sourcePost && (
          <div className="profile-award__reason">
            <span className="profile-award__reason-label">{t('economy.award_source_post_label')}: </span>
            {award.sourcePost.unavailable ? (
              <span className="ui-muted">{t('economy.award_source_post_unavailable')}</span>
            ) : (
              <Link
                className="profile-award__source-link"
                to={`/topic/${award.sourcePost.topic_id}?post=${award.sourcePost.post_id}`}
                onClick={onClose}
              >
                {award.sourcePost.topic_title}
                {award.sourcePost.post_number ? ` #${award.sourcePost.post_number}` : ''}
              </Link>
            )}
          </div>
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
              <h3 className="ui-subtitle profile-award-details__holders-title">{t('economy.award_holders_who')}</h3>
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

export default AwardDetailsModal;
