import React, { useEffect, useState } from 'react';
import { Medal } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { fetchUserAchievements } from '../../../api/achievements';
import { resolveField } from '../../../utils/text';

/**
 * ProfileAchievementBadgesCard — the public showcase of earned
 * achievement badges. Earned only: no progress, no locked list, and
 * secret achievements appear only once earned (the server filters
 * them). Gates on enableAchievements only, independent of the economy
 * and rewards. Renders nothing while the system is off or the account
 * has no badges yet, exactly like the awards card beside it.
 */
const ProfileAchievementBadgesCard = ({ viewedProfile, refreshKey = 0, showEmpty = false }) => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const [items, setItems] = useState(null);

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

  const levelDefOf = (item) => (item.def?.levels || [])
    .find((level) => level.level === item.level);

  return (
    <section className="ui-card profile-card" aria-label={t('achievements.title')}>
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          <Medal size={18} aria-hidden="true" /> {t('achievements.title')}
        </h2>
      </header>
      <div className="ui-card__body">
        {items.length === 0 ? (
          <p className="ui-muted">{t('achievements.empty')}</p>
        ) : (
        <ul className="ui-stack ui-stack--xs">
          {items.map((item) => (
            <li
              key={`${item.def?.id}-${item.level}`}
              data-achievement-badge=""
              className="ui-actions"
            >
              <span>
                {item.def?.image_url ? (
                  <img
                    className="achievements-badge__image"
                    src={item.def.image_url}
                    alt=""
                    aria-hidden="true"
                  />
                ) : ((levelDefOf(item)?.icon || item.def?.icon)
                  ? `${levelDefOf(item)?.icon || item.def.icon} `
                  : '')}
                {resolveField(levelDefOf(item)?.title, lang)
                  || resolveField(item.def?.title, lang)
                  || item.def?.id}
                {item.def?.mode === 'levels' && item.level > 0
                  ? ` · ${t('achievements.level', { level: item.level })}`
                  : ''}
              </span>
            </li>
          ))}
        </ul>
        )}
      </div>
    </section>
  );
};

export default ProfileAchievementBadgesCard;
