import React, { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { fetchUserInventory, fetchRarityTiers } from '../../../../api/economy';
import { resolveField } from '../../../../utils/text';
import ProfileEquippedCard from '../ProfileEquippedCard';

/**
 * ProfileInventoryTab — the public inventory view (owner, 2026-12-29:
 * gamification gets its own profile-menu tabs). Read-only: the equipped
 * set on top, then everything the member holds. Managing (equip, gift)
 * stays in the owner's edit dashboard. Gates on enableInventory only.
 */
const ProfileInventoryTab = ({ viewedProfile, refreshKey = 0 }) => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const [items, setItems] = useState(null);
  const [tiers, setTiers] = useState([]);

  useEffect(() => {
    if (!settings?.enableInventory || !viewedProfile?.id) return undefined;
    let alive = true;
    Promise.all([
      fetchUserInventory(viewedProfile.id).catch(() => null),
      fetchRarityTiers().catch(() => null),
    ]).then(([inv, tierRes]) => {
      if (!alive) return;
      setItems(inv?.items || []);
      setTiers(tierRes?.items || []);
    });
    return () => { alive = false; };
  }, [settings?.enableInventory, viewedProfile?.id, refreshKey]);

  if (!settings?.enableInventory) return null;

  const tierLabel = (key) => {
    const tier = tiers.find((x) => x.key === key);
    return tier ? resolveField(tier.label, lang) || key : key || '';
  };

  return (
    <div className="ui-stack ui-stack--cards">
      <ProfileEquippedCard viewedProfile={viewedProfile} />
      <section className="ui-card profile-card" aria-label={t('economy.inventory_title')}>
        <header className="ui-card__header profile-card__header">
          <h2 className="ui-card__title">
            <Package size={18} aria-hidden="true" /> {t('economy.inventory_title')}
          </h2>
        </header>
        <div className="ui-card__body">
          {!items ? (
            <p className="ui-muted">{t('common.loading')}</p>
          ) : items.length === 0 ? (
            <p className="ui-muted">{t('profile.inventory_empty_public')}</p>
          ) : (
            <ul className="ui-stack ui-stack--xs">
              {items.map((item) => (
                <li key={item.id} className="ui-actions">
                  <span>
                    {item.def?.icon ? `${item.def.icon} ` : ''}
                    {resolveField(item.def?.name, lang) || item.item_def_id}
                    {item.def?.rarity_tier ? ` · ${tierLabel(item.def.rarity_tier)}` : ''}
                    {item.quantity > 1 ? ` ×${item.quantity}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
};

export default ProfileInventoryTab;
