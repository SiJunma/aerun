import React, { useEffect, useRef, useState } from 'react';
import { Award } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { fetchUserAwards } from '../../../api/economy';
import { resolveField } from '../../../utils/text';
import AwardCard from './AwardCard';
import AwardDetailsModal from './AwardDetailsModal';
import { resolveAwardPresentation } from '../../../utils/awardLevels';

/**
 * ProfileAwardsCard — the public badge grid, part of the rewards
 * system (gates on enableRewards, independent of the economy and
 * the inventory). A secret award is visible only to admins and the
 * member who received it (the server filters it out for other
 * visitors). Revoked rows never render (server-side). Compact
 * horizontal cards (owner, 2026-12-29); a click opens the details
 * modal with description, grant reason, holders count/percent and
 * the other holders (secret awards show none of that).
 * The section carries id="profile-awards" — the award notification
 * links straight here.
 */
const AWARDS_PAGE = 12;

const ProfileAwardsCard = ({ viewedProfile, refreshKey = 0, showEmpty = false }) => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const [items, setItems] = useState(null);
  const [selected, setSelected] = useState(null);
  const [shown, setShown] = useState(AWARDS_PAGE);
  const sectionRef = useRef(null);

  useEffect(() => {
    if (!settings?.enableRewards || !viewedProfile?.id) return undefined;
    let alive = true;
    fetchUserAwards(viewedProfile.id)
      .then((res) => { if (alive) setItems(res?.items || []); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [settings?.enableRewards, viewedProfile?.id, refreshKey]);

  // Arriving from an award notification (#profile-awards): the card
  // renders only after its fetch, so scroll once it exists.
  useEffect(() => {
    if (items?.length && window.location.hash === '#profile-awards') {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [items]);

  if (!settings?.enableRewards || !items) return null;
  if (items.length === 0 && !showEmpty) return null;

  const present = (award) => {
    // Per-level look: the rung's own title/description/image where
    // defined, the definition's otherwise.
    const look = resolveAwardPresentation(award.def, award.level);
    // Leveled awards always name their rung, level 1 included
    // (owner, 2026-12-30); a repeatable count of one says nothing.
    const showLevel = award.def?.leveled
      ? award.level >= 1
      : (award.def?.repeatable && award.level > 1);
    return {
      defId: award.award_def_id,
      ownerId: viewedProfile.id,
      secret: Boolean(award.def?.secret),
      title: resolveField(look.title, lang) || award.award_def_id,
      imageUrl: look.imageUrl,
      icon: look.icon,
      levelLabel: showLevel
        ? (award.def?.leveled
          ? t('admin.achievements.level_number', { level: award.level })
          : t('economy.awards_level', { level: award.level }))
        : '',
      descriptionHtml: resolveField(look.description, lang),
      shortText: resolveField(look.shortText, lang),
      reasonHtml: award.reason || '',
      // Granted for a post (owner, 2026-12-30): the post is the
      // «за что» — card names it, modal links it. source_post is
      // null when the post is deleted or not visible to this
      // viewer; the label still says «за пост», just unlinked.
      sourcePost: award.source === 'manual'
        ? (award.source_post || { unavailable: true })
        : null,
      sourceLabel: award.source === 'manual'
        ? (award.source_post?.topic_title
          ? `${t('economy.award_source_post_label')}: ${award.source_post.topic_title}${award.source_post.post_number ? ` #${award.source_post.post_number}` : ''}`
          : t('economy.award_source_post_label'))
        : '',
      dateLabel: award.created ? new Date(award.created).toLocaleDateString(lang) : '',
    };
  };

  return (
    <section
      ref={sectionRef}
      id="profile-awards"
      className="ui-card profile-card profile-awards"
      aria-label={t('economy.awards_title')}
    >
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          <Award size={18} aria-hidden="true" /> {t('economy.awards_title')}
        </h2>
      </header>
      <div className="ui-card__body">
        {items.length === 0 ? (
          <p className="ui-muted">{t('economy.awards_empty')}</p>
        ) : (
        <>
        <ul className="profile-awards__grid">
          {items.slice(0, shown).map((award) => {
            const view = present(award);
            return (
              <li key={award.id} data-award-badge="">
                <AwardCard
                  {...view}
                  detailsLabel={t('economy.award_details_hint')}
                  onClick={() => setSelected(view)}
                />
              </li>
            );
          })}
        </ul>
        {shown < items.length && (
          <div className="ui-actions profile-awards__more">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setShown((n) => n + AWARDS_PAGE)}
            >
              {t('profile.load_more')}
            </button>
          </div>
        )}
        </>
        )}
      </div>
      <AwardDetailsModal award={selected} onClose={() => setSelected(null)} />
    </section>
  );
};

export default ProfileAwardsCard;
