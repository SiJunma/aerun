import React from 'react';
import { Shirt } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { resolveField } from '../../../utils/text';

/**
 * ProfileEquippedCard — the public equipped set, part of the
 * inventory showcase (gates on enableInventory). The profile ALWAYS
 * shows equipped items while the inventory is on; the owner's
 * show-in-posts
 * opt-in gates post cards only. The server sends `equipped_items` on
 * the profile DTO only when the account actually wears something, so
 * an absent key renders nothing.
 */
const ProfileEquippedCard = ({ viewedProfile }) => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const items = viewedProfile?.equipped_items;
  if (!settings?.enableInventory) return null;
  if (!Array.isArray(items) || items.length === 0) return null;

  return (
    <section className="ui-card profile-card" aria-label={t('economy.inventory_title')}>
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          <Shirt size={18} aria-hidden="true" /> {t('economy.inventory_equipped')}
        </h2>
      </header>
      <div className="ui-card__body">
        <ul className="ui-stack ui-stack--xs">
          {items.map((item) => (
            <li key={item.id} data-equipped-item="" className="ui-actions">
              <span>
                {item.def?.icon ? `${item.def.icon} ` : ''}
                {resolveField(item.def?.name, lang) || item.item_def_id}
                {item.def?.rarity_tier ? ` · ${item.def.rarity_tier}` : ''}
                {item.quantity > 1 ? ` ×${item.quantity}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
};

export default ProfileEquippedCard;
