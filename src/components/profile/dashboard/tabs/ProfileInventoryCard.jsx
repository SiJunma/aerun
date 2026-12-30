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
import ForumModal from '../../../../components/common/ForumModal';
import UserMultiSelect from '../../../../components/common/UserMultiSelect';

/**
 * ProfileInventoryCard — the owner's inventory: instances
 * with rarity tiers, equip/unequip into the definition's slot, one-way
 * gifts (when the definition allows), and the show-in-posts opt-in.
 * Inventory is its own system, so the card gates on enableInventory
 * and works with the economy and rewards off. The public twin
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
  // Item gift asks its recipient in a forum modal with the user picker
  // (the backend wants a user id) — never a native prompt for a nickname.
  const [giftTarget, setGiftTarget] = useState(null); // { item, users: [] }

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
      showToast(err?.message || t('economy.item_equip_error'), 'danger');
    } finally {
      setBusyId('');
    }
  };

  const submitGift = async () => {
    const recipient = giftTarget?.users?.[0];
    if (!giftTarget?.item || !recipient?.id || busyId === giftTarget.item.id) return;
    setBusyId(giftTarget.item.id);
    try {
      await giftItem({ itemId: giftTarget.item.id, recipientId: recipient.id, quantity: 1 });
      showToast(t('economy.item_gifted'), 'success');
      setGiftTarget(null);
      await load();
    } catch (err) {
      showToast(err?.message || t('economy.item_gift_error'), 'danger');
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
      showToast(err?.message || t('economy.item_equip_error'), 'danger');
    }
  };

  if (!settings?.enableInventory) return null;

  const itemName = (item) => resolveField(item.def?.name, lang) || item.item_def_id || '';

  return (
    <>
    <section className="ui-card" aria-label={t('economy.inventory_title')}>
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
                      onClick={() => setGiftTarget({ item, users: [] })}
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
    <ForumModal
      show={Boolean(giftTarget)}
      onHide={() => { if (busyId !== giftTarget?.item?.id) setGiftTarget(null); }}
      backdrop="static"
      title={t('economy.inventory_gift')}
      footer={(
        <>
          <button type="button" className="ui-btn ui-btn--outline-secondary" disabled={busyId === giftTarget?.item?.id} onClick={() => setGiftTarget(null)}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            disabled={!giftTarget?.users?.length || busyId === giftTarget?.item?.id}
            onClick={submitGift}
          >
            {t('economy.inventory_gift')}
          </button>
        </>
      )}
    >
      {giftTarget && (
        <div className="ui-form ui-stack">
          <p className="ui-muted">
            {giftTarget.item.def?.icon ? `${giftTarget.item.def.icon} ` : ''}
            {itemName(giftTarget.item)}
          </p>
          <div>
            <span className="ui-form__label">{t('economy.inventory_gift_to')}</span>
            <UserMultiSelect
              selectedUsers={giftTarget.users}
              onChange={(users) => setGiftTarget((prev) => ({ ...prev, users: users.slice(-1) }))}
              minLength={1}
              t={t}
            />
          </div>
        </div>
      )}
    </ForumModal>
    </>
  );
};

export default ProfileInventoryCard;
