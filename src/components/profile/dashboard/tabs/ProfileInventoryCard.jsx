import React, { useCallback, useEffect, useState } from 'react';
import { Package, Gift, Shirt } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { useToast } from '../../../../contexts/ToastProvider';
import {
  fetchMyInventory,
  fetchRarityTiers,
  equipItem,
  unequipItem,
  giftItem,
  setShowEquippedInPosts,
} from '../../../../api/economy';
import { resolveField } from '../../../../utils/text';

/**
 * ProfileInventoryCard — the owner's rewards inventory: instances
 * with rarity tiers, equip/unequip into the definition's slot, one-way
 * gifts (when the definition allows), and the show-in-posts opt-in.
 * Inventory belongs to the rewards system, so the card gates on
 * enableRewards and works with the economy off. The public twin
 * (other members' items) is deliberately not rendered here — the
 * profile page shows the equipped set from viewedProfile.
 */
const ProfileInventoryCard = () => {
  const { t, lang } = useI18n();
  const { settings, profile } = useAuth();
  const { showToast } = useToast();
  const [items, setItems] = useState([]);
  const [tiers, setTiers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [showInPosts, setShowInPosts] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [inv, tierRes] = await Promise.all([fetchMyInventory(), fetchRarityTiers()]);
      setItems(inv?.items || []);
      setTiers(tierRes?.items || []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    setShowInPosts(Boolean(profile?.settings?.economy_show_equipped_in_posts));
  }, [profile]);

  const tierLabel = (key) => {
    const tier = tiers.find((x) => x.key === key);
    return tier ? resolveField(tier.label, lang) || key : key || '';
  };

  const toggleEquip = async (item) => {
    setBusyId(item.id);
    try {
      if (item.equipped_slot) {
        await unequipItem(item.id);
      } else {
        await equipItem(item.id);
      }
      await load();
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    } finally {
      setBusyId('');
    }
  };

  const gift = async (item) => {
    const recipient = window.prompt(t('economy.inventory_gift_to'));
    if (!recipient || !recipient.trim()) return;
    setBusyId(item.id);
    try {
      await giftItem({ itemId: item.id, recipientId: recipient.trim(), quantity: 1 });
      showToast(t('economy.grant_success'), 'success');
      await load();
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    } finally {
      setBusyId('');
    }
  };

  const toggleShowInPosts = async (e) => {
    const next = e.target.checked;
    setShowInPosts(next);
    try {
      await setShowEquippedInPosts(next);
    } catch (err) {
      setShowInPosts(!next);
      showToast(err?.message || t('economy.grant_error'), 'danger');
    }
  };

  if (!settings?.enableRewards) return null;

  const itemName = (item) => resolveField(item.def?.name, lang) || item.item_def_id || '';

  return (
    <section className="ui-card ui-card--spacing" aria-label={t('economy.inventory_title')}>
      <div className="ui-card__body">
        <h3 className="ui-title">
          <Package size={18} aria-hidden="true" /> {t('economy.inventory_title')}
        </h3>
        <label className="ui-switch" htmlFor="eco-show-equipped">
          <input
            type="checkbox"
            id="eco-show-equipped"
            className="ui-switch__input"
            checked={showInPosts}
            onChange={toggleShowInPosts}
          />
          {t('economy.inventory_show_in_posts')}
        </label>
        {loading ? (
          <p className="ui-muted">{t('common.loading')}</p>
        ) : items.length === 0 ? (
          <p className="ui-muted">{t('economy.inventory_empty')}</p>
        ) : (
          <ul className="ui-stack ui-stack--xs">
            {items.map((item) => (
              <li key={item.id} data-inventory-item="" className="ui-actions">
                <span>
                  {item.def?.icon ? `${item.def.icon} ` : ''}
                  {itemName(item)}
                  {item.def?.rarity_tier ? ` · ${t('economy.inventory_rarity')}: ${tierLabel(item.def.rarity_tier)}` : ''}
                  {item.quantity > 1 ? ` ×${item.quantity}` : ''}
                  {item.equipped_slot ? ` · ${t('economy.inventory_equipped')}` : ''}
                </span>
                <span className="ui-actions">
                  {item.def?.equip_slot && (
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      disabled={busyId === item.id}
                      onClick={() => toggleEquip(item)}
                    >
                      <Shirt size={14} aria-hidden="true" />{' '}
                      {item.equipped_slot ? t('economy.inventory_unequip') : t('economy.inventory_equip')}
                    </button>
                  )}
                  {item.def?.can_gift && (
                    <button
                      type="button"
                      className="ui-btn ui-btn--ghost ui-btn--sm"
                      disabled={busyId === item.id}
                      onClick={() => gift(item)}
                    >
                      <Gift size={14} aria-hidden="true" /> {t('economy.inventory_gift')}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

export default ProfileInventoryCard;
