import React, { useEffect, useState } from 'react';
import { Award } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { fetchUserAwards } from '../../../api/economy';
import { resolveField } from '../../../utils/text';
import HtmlContent from '../../common/HtmlContent';
import { resolveAvatarUrl } from '../../../utils/identity';
import { resolveAwardPresentation } from '../../../utils/awardLevels';

/**
 * ProfileAwardsCard — the public badge grid, part of the rewards
 * system (gates on enableRewards, independent of the economy). Secret
 * awards the account has not earned never reach the client (the
 * server filters them); earned ones show to the owner and staff.
 * Revoked rows never render (server-side). No levels-progress and no
 * pinned-in-posts in v1 (§13 п.8) — repeatables show their counter.
 */
const ProfileAwardsCard = ({ viewedProfile, refreshKey = 0 }) => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const [items, setItems] = useState(null);

  useEffect(() => {
    if (!settings?.enableRewards || !viewedProfile?.id) return undefined;
    let alive = true;
    fetchUserAwards(viewedProfile.id)
      .then((res) => { if (alive) setItems(res?.items || []); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [settings?.enableRewards, viewedProfile?.id, refreshKey]);

  if (!settings?.enableRewards || !items || items.length === 0) return null;

  return (
    <section className="ui-card profile-card" aria-label={t('economy.awards_title')}>
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          <Award size={18} aria-hidden="true" /> {t('economy.awards_title')}
        </h2>
      </header>
      <div className="ui-card__body">
        <ul className="ui-stack ui-stack--xs">
          {items.map((award) => {
            // Per-level look: the rung's own title/description/image
            // where defined, the definition's otherwise.
            const look = resolveAwardPresentation(award.def, award.level);
            return (
              <li key={award.id} data-award-badge="" className="ui-stack ui-stack--xs">
                <span>
                  {look.imageUrl
                    ? <img className="profile-award__image" src={resolveAvatarUrl(look.imageUrl)} alt="" />
                    : (look.icon ? `${look.icon} ` : '')}
                  {resolveField(look.title, lang) || award.award_def_id}
                  {(award.def?.leveled || award.def?.repeatable) && award.level > 1
                    ? ` ${t('economy.awards_level', { level: award.level })}`
                    : ''}
                </span>
                {resolveField(look.description, lang) && (
                  <HtmlContent
                    className="ui-muted profile-award__desc"
                    html={resolveField(look.description, lang)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
};

export default ProfileAwardsCard;
