import React, { useCallback, useEffect, useState } from 'react';
import { Package, Pencil } from 'lucide-react';
import { TooltipTrigger } from '../../common/Tooltip';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import {
  fetchAdminItemDefs,
  createItemDef,
  updateItemDef,
  adminGrantItem,
  fetchRarityTiers,
} from '../../../api/economy';
import { CustomSelect } from '../../common/CustomSelect';
import UserMultiSelect from '../../common/UserMultiSelect';
import { sendApi } from '../../../api/pocketbase';
import AdminTabHeader from '../AdminTabHeader';
import {
  CreateActionButton,
  makeLocalized,
  useSystemToggle,
} from './shared';

/**
 * InventorySection — the Inventory section of the Gamification group:
 * item definitions and the manual item grant form. Item inventory is
 * its OWN system (enableInventory), separate from rewards (awards):
 * the master toggle lives in forum Settings -> Features like the
 * other systems, a switched-off system is the info icon beside the
 * title, and the section stays visible with the toggle OFF so items
 * can be configured before enabling. Works without the economy and
 * without rewards.
 */
const InventorySection = () => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const localized = makeLocalized(lang);
  const inventoryToggle = useSystemToggle('enableInventory');

  const [itemDefs, setItemDefs] = useState([]);
  const [itemForm, setItemForm] = useState(null);
  const [rarityTiers, setRarityTiers] = useState([]);
  const [grantItemForm, setGrantItemForm] = useState({ users: [], itemDefId: '', quantity: 1 });

  const loadItemDefs = useCallback(async () => {
    try {
      const [defs, tiers] = await Promise.all([fetchAdminItemDefs(), fetchRarityTiers()]);
      setItemDefs(defs?.items || []);
      setRarityTiers(tiers?.items || []);
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { loadItemDefs(); }, [loadItemDefs]);

  const submitItemDef = async () => {
    if (!itemForm) return;
    const payload = {
      name: { en: itemForm.nameEn, ru: itemForm.nameRu },
      description: { en: itemForm.descEn, ru: itemForm.descRu },
      icon: itemForm.icon || '',
      image_url: itemForm.imageUrl || '',
      rarity_tier: itemForm.rarityTier || '',
      stackable: Boolean(itemForm.stackable),
      can_gift: Boolean(itemForm.canGift),
      tradeable: Boolean(itemForm.tradeable),
      sellable_back: Boolean(itemForm.sellableBack),
      destructible: Boolean(itemForm.destructible),
      account_bound: Boolean(itemForm.accountBound),
      equip_slot: itemForm.equipSlot || '',
      enabled: itemForm.enabled !== false,
      sort_order: Number(itemForm.sortOrder) || 0,
    };
    try {
      if (itemForm.id) {
        await updateItemDef({ id: itemForm.id, ...payload });
      } else {
        await createItemDef(payload);
      }
      showToast(t('admin.economy_settings.toast_saved'), 'success');
      setItemForm(null);
      loadItemDefs();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  const submitGrantItem = async () => {
    const recipient = grantItemForm.users?.[0];
    if (!recipient?.id || !grantItemForm.itemDefId) return;
    try {
      await adminGrantItem({
        userId: recipient.id,
        itemDefId: grantItemForm.itemDefId,
        quantity: Number(grantItemForm.quantity) || 1,
      });
      showToast(t('economy.item_granted'), 'success');
    } catch (err) {
      showToast(err?.message || t('economy.item_grant_error'), 'danger');
    }
  };

  const offInfo = inventoryToggle.enabled ? null : t('admin.gamification.inventory_disabled_tooltip');

    const f = itemForm || {};
    const set = (key) => (e) =>
      setItemForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
    const flags = [
      ['stackable', 'economy.item_stackable'],
      ['canGift', 'admin.economy_settings.item_flag_can_gift'],
      ['tradeable', 'admin.economy_settings.item_flag_tradeable'],
      ['sellableBack', 'admin.economy_settings.item_flag_sellable_back'],
      ['destructible', 'admin.economy_settings.item_flag_destructible'],
      ['accountBound', 'admin.economy_settings.item_flag_account_bound'],
      ['enabled', 'admin.economy_settings.enabled_label'],
    ];
    return (
      <>
        <AdminTabHeader
          icon={Package}
          title={t('admin.economy_settings.item_admin_title')}
          titleInfo={offInfo}
          description={t('admin.gamification.desc_items')}
          actions={<CreateActionButton label={t('admin.economy_settings.item_admin_create')} clearForm={setItemForm} fieldId="item-name-en" />}
        />
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            {itemDefs.length === 0 ? (
              <p className="ui-muted">{t('admin.economy_settings.item_defs_empty')}</p>
            ) : (
              <ul className="ui-stack economy-admin__list">
                {itemDefs.map((d) => (
                  <li key={d.id} data-item-def-row="" className="ui-actions economy-admin__row">
                    <span>
                      {d.icon ? `${d.icon} ` : ''}
                      {localized(d.name) || d.id} · {d.rarity_tier || '—'} ·{' '}
                      {d.stackable ? t('economy.item_stackable') : t('economy.item_unique')}
                      {d.enabled ? '' : ` · ${t('admin.economy_settings.state_disabled')}`}
                    </span>
                    <TooltipTrigger content={t('common.edit')}>
                      <button type="button" className="ui-btn ui-btn--secondary ui-btn--icon" aria-label={t('common.edit')} onClick={() =>
                        setItemForm({
                          id: d.id,
                          nameEn: d.name?.en || '',
                          nameRu: d.name?.ru || '',
                          descEn: d.description?.en || '',
                          descRu: d.description?.ru || '',
                          icon: d.icon || '',
                          imageUrl: d.image_url || '',
                          rarityTier: d.rarity_tier || '',
                          stackable: Boolean(d.stackable),
                          canGift: Boolean(d.can_gift),
                          tradeable: Boolean(d.tradeable),
                          sellableBack: Boolean(d.sellable_back),
                          destructible: Boolean(d.destructible),
                          accountBound: Boolean(d.account_bound),
                          equipSlot: d.equip_slot || '',
                          enabled: Boolean(d.enabled),
                          sortOrder: d.sort_order ?? 0,
                        })}>
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                  </li>
                ))}
              </ul>
            )}
            <h4 className="ui-subtitle economy-admin__section-title">{t(f.id ? 'admin.economy_settings.item_admin_edit' : 'admin.economy_settings.item_admin_create')}</h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitItemDef(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="item-name-en">{t('admin.economy_settings.field_name_en')}</label>
                <input id="item-name-en" className="ui-form__control" value={f.nameEn || ''} onChange={set('nameEn')} required />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="item-name-ru">{t('admin.economy_settings.field_name_ru')}</label>
                <input id="item-name-ru" className="ui-form__control" value={f.nameRu || ''} onChange={set('nameRu')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="item-rarity">{t('economy.inventory_rarity')}</label>
                <CustomSelect
                  id="item-rarity"
                  value={f.rarityTier || ''}
                  onChange={(next) => set('rarityTier')(next)}
                  ariaLabel={t('economy.inventory_rarity')}
                  options={[
                    { value: '', label: '—' },
                    ...rarityTiers.map((tier) => ({ value: tier.key, label: tier.key })),
                  ]}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="item-icon">{t('admin.economy_settings.field_icon')}</label>
                <input id="item-icon" className="ui-form__control" value={f.icon || ''} onChange={set('icon')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="item-slot">{t('admin.economy_settings.field_equip_slot')}</label>
                <input id="item-slot" className="ui-form__control" value={f.equipSlot || ''} onChange={set('equipSlot')} />
              </div>
              {flags.map(([key, label]) => (
                <div className="ui-form__group" key={key}>
                  <label className="ui-switch" htmlFor={`item-${key}`}>
                    <input type="checkbox" id={`item-${key}`} className="ui-switch__input" checked={key === 'enabled' ? f.enabled !== false : Boolean(f[key])} onChange={set(key)} />
                    {t(label)}
                  </label>
                </div>
              ))}
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">
                  {t(f.id ? 'common.save' : 'admin.economy_settings.item_admin_create')}
                </button>
              </div>
            </form>
            <h4 className="ui-subtitle economy-admin__section-title">{t('admin.economy_settings.item_grant_title')}</h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitGrantItem(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="grant-item-user">{t('economy.inventory_gift_to')}</label>
                <UserMultiSelect
                  selectedUsers={grantItemForm.users}
                  onChange={(users) => setGrantItemForm({ ...grantItemForm, users: users.slice(-1) })}
                  placeholder={t('economy.inventory_gift_to')}
                  inputId="grant-item-user"
                  searchUsers={async (query) => {
                    const res = await sendApi(`/api/aerun/users/search?q=${encodeURIComponent(query)}`);
                    return res?.items || [];
                  }}
                  minLength={1}
                  t={t}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="grant-item-def">{t('economy.item_title')}</label>
                <CustomSelect
                  id="grant-item-def"
                  value={grantItemForm.itemDefId}
                  onChange={(next) => setGrantItemForm({ ...grantItemForm, itemDefId: next })}
                  ariaLabel={t('economy.item_title')}
                  disabled={itemDefs.length === 0}
                  options={[
                    { value: '', label: '—' },
                    ...itemDefs.map((d) => ({ value: d.id, label: localized(d.name) || d.id })),
                  ]}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="grant-item-quantity">{t('economy.inventory_quantity')}</label>
                <input id="grant-item-quantity" className="ui-form__control" type="number" min="1" step="1" value={grantItemForm.quantity} onChange={(e) => setGrantItemForm({ ...grantItemForm, quantity: e.target.value })} />
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm" disabled={!grantItemForm.users?.[0]?.id || !grantItemForm.itemDefId}>
                  {t('admin.economy_settings.item_grant_title')}
                </button>
              </div>
            </form>
          </div>
        </div>
      </>
    );
  }

export default InventorySection;
