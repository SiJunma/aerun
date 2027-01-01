import React, { useEffect, useState } from 'react';
import { Medal } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { fetchUserAchievements } from '../../../api/achievements';
import { resolveField } from '../../../utils/text';
import {
  resolveAchievementPresentation,
  achievementConditionSummary,
} from '../../../utils/achievementLevels';
import AwardCard from './AwardCard';
import AchievementDetailsModal from './AchievementDetailsModal';

/**
 * ProfileAchievementBadgesCard — the public showcase of earned
 * achievement badges, its own profile tab page separate from awards
 * (owner, 2026-12-31), compact cards like the awards grid. Earned
 * only: no progress, no locked list, and secret achievements appear
 * only once earned (the server filters them). A leveled badge is one
 * card at its highest unlocked level, not one card per rung. Gates
 * on enableAchievements only, independent of the economy and rewards.
 */
const ACHIEVEMENTS_PAGE = 12;

const ProfileAchievementBadgesCard = ({ viewedProfile, refreshKey = 0, showEmpty = false }) => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const [items, setItems] = useState(null);
  const [selected, setSelected] = useState(null);
  const [shown, setShown] = useState(ACHIEVEMENTS_PAGE);

  useEffect(() => {
    if (!settings?.enableAchievements || !viewedProfile?.id) return undefined;
    let alive = true;
    fetchUserAchievements(viewedProfile.id)
      .then((res) => { if (alive) setItems(res?.items || []); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [settings?.enableAchievements, viewedProfile?.id, refreshKey]);

  if (!settings?.enableAchievements || !items) return null;
  if (items.length === 0 && !showEmpty) return null;

  // Fold unlock rows by definition: highest level wins, its date is
  // the card date; newest first like a trophy shelf.
  const byDef = new Map();
  for (const item of items) {
    const defId = item.def?.id;
    if (!defId) continue;
    const prev = byDef.get(defId);
    if (!prev || (item.level || 0) > (prev.level || 0)) {
      byDef.set(defId, item);
    }
  }
  const badges = [...byDef.values()].sort((a, b) => (
    (Date.parse(b.unlocked_at || '') || 0) - (Date.parse(a.unlocked_at || '') || 0)
  ));

  const present = (item) => {
    const look = resolveAchievementPresentation(item.def, item.level);
    return {
      defId: item.def.id,
      ownerId: viewedProfile.id,
      secret: Boolean(item.def.secret),
      title: resolveField(look.title, lang) || item.def.id,
      imageUrl: look.imageUrl,
      icon: look.icon,
      levelLabel: item.def.mode === 'levels' && item.level > 0
        ? t('admin.achievements.level_number', { level: item.level })
        : '',
      shortText: resolveField(look.shortText, lang),
      descriptionHtml: resolveField(look.description, lang),
      conditionLabel: achievementConditionSummary(item.def, t),
      dateLabel: item.unlocked_at
        ? new Date(item.unlocked_at).toLocaleDateString(lang)
        : '',
    };
  };

  return (
    <section
      className="ui-card profile-card profile-awards"
      aria-label={t('achievements.title')}
    >
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          <Medal size={18} aria-hidden="true" /> {t('achievements.title')}
        </h2>
      </header>
      <div className="ui-card__body">
        {badges.length === 0 ? (
          <p className="ui-muted">{t('achievements.empty')}</p>
        ) : (
          <>
            <ul className="profile-awards__grid">
              {badges.slice(0, shown).map((item) => {
                const view = present(item);
                return (
                  <li key={item.def.id} data-achievement-badge="">
                    <AwardCard
                      {...view}
                      detailsLabel={t('economy.award_details_hint')}
                      onClick={() => setSelected(view)}
                    />
                  </li>
                );
              })}
            </ul>
            {shown < badges.length && (
              <div className="ui-actions profile-awards__more">
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary"
                  onClick={() => setShown((n) => n + ACHIEVEMENTS_PAGE)}
                >
                  {t('profile.load_more')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      <AchievementDetailsModal achievement={selected} onClose={() => setSelected(null)} />
    </section>
  );
};

export default ProfileAchievementBadgesCard;
