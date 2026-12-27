import React, { useCallback, useEffect, useState } from 'react';
import { Award, Package } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import {
  fetchAdminItemDefs,
  createItemDef,
  updateItemDef,
  adminGrantItem,
  fetchRarityTiers,
  fetchAdminAwardDefs,
  createAwardDef,
  updateAwardDef,
  adminGrantAward,
  adminRevokeAward,
} from '../../../api/economy';
import { CustomSelect } from '../../common/CustomSelect';
import AdminTabHeader from '../AdminTabHeader';
import {
  CreateActionButton,
  SystemToggleCard,
  makeLocalized,
  useSystemToggle,
} from './shared';

/**
 * RewardsSection — the Rewards section of the Gamification group:
 * award definitions and inventory item definitions as its third
 * level, grant forms included. The rewards master toggle lives in
 * the section header (also in forum Settings); the section stays visible
 * with the toggle OFF so the system can be configured before
 * enabling, and rewards work fully without the economy.
 */
const RewardsSection = ({ subTab = 'awards' }) => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const localized = makeLocalized(lang);
  const rewardsToggle = useSystemToggle('enableRewards');

  const [itemDefs, setItemDefs] = useState([]);
  const [itemForm, setItemForm] = useState(null);
  const [rarityTiers, setRarityTiers] = useState([]);
  const [grantItemForm, setGrantItemForm] = useState({ userId: '', itemDefId: '', quantity: 1 });
  const [awardDefs, setAwardDefs] = useState([]);
  const [awardForm, setAwardForm] = useState(null);
  const [awardGrantForm, setAwardGrantForm] = useState({ userId: '', awardDefId: '', reason: '' });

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
    if (!grantItemForm.userId.trim() || !grantItemForm.itemDefId) return;
    try {
      await adminGrantItem({
        userId: grantItemForm.userId.trim(),
        itemDefId: grantItemForm.itemDefId,
        quantity: Number(grantItemForm.quantity) || 1,
      });
      showToast(t('economy.grant_success'), 'success');
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    }
  };

  const loadAwardDefs = useCallback(async () => {
    try {
      const res = await fetchAdminAwardDefs();
      setAwardDefs(res?.items || []);
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitAwardDef = async () => {
    if (!awardForm) return;
    const payload = {
      title: { en: awardForm.titleEn, ru: awardForm.titleRu },
      description: { en: awardForm.descEn, ru: awardForm.descRu },
      icon: awardForm.icon || '',
      image_url: awardForm.imageUrl || '',
      color: awardForm.color || '',
      rarity_tier: awardForm.rarityTier || '',
      category_id: awardForm.categoryId || '',
      repeatable: Boolean(awardForm.repeatable),
      secret: Boolean(awardForm.secret),
      grant_mode: awardForm.grantMode || 'both',
      enabled: awardForm.enabled !== false,
      sort_order: Number(awardForm.sortOrder) || 0,
    };
    try {
      if (awardForm.id) {
        await updateAwardDef({ id: awardForm.id, ...payload });
      } else {
        await createAwardDef(payload);
      }
      showToast(t('admin.economy_settings.toast_saved'), 'success');
      setAwardForm(null);
      loadAwardDefs();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  const submitAwardGrant = async (revoke = false) => {
    const g = awardGrantForm;
    if (!g.userId.trim() || !g.awardDefId || !g.reason.trim()) return;
    try {
      if (revoke) {
        await adminRevokeAward({ userId: g.userId.trim(), awardDefId: g.awardDefId, reason: g.reason.trim() });
      } else {
        await adminGrantAward({ userId: g.userId.trim(), awardDefId: g.awardDefId, reason: g.reason.trim() });
      }
      showToast(t('economy.grant_success'), 'success');
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    }
  };

  useEffect(() => {
    if (subTab === 'items') loadItemDefs();
    if (subTab === 'awards') loadAwardDefs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab]);

  const toggleCard = (
    <SystemToggleCard
      id="gamification-rewards-toggle"
      label={t('admin.gamification.rewards_toggle')}
      help={t('admin.gamification.rewards_toggle_help')}
      checked={rewardsToggle.enabled}
      busy={rewardsToggle.busy}
      onToggle={rewardsToggle.onToggle}
      notice={!rewardsToggle.enabled ? t('admin.gamification.rewards_disabled_note') : null}
    />
  );

  if (subTab === 'items') {
    return renderItems();
  }

  return renderAwards();

  function renderItems() {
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
          actions={<CreateActionButton label={t('admin.economy_settings.item_admin_create')} clearForm={setItemForm} fieldId="item-name-en" />}
        />
        {toggleCard}
        <div className="ui-card ui-card--spacing">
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
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={() =>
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
                        })
                      }
                    >
                      {t('common.edit')}
                    </button>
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
                <input id="grant-item-user" className="ui-form__control" value={grantItemForm.userId} onChange={(e) => setGrantItemForm({ ...grantItemForm, userId: e.target.value })} />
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
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm" disabled={!grantItemForm.userId.trim() || !grantItemForm.itemDefId}>
                  {t('admin.economy_settings.item_grant_title')}
                </button>
              </div>
            </form>
          </div>
        </div>
      </>
    );
  }

  function renderAwards() {
    const f = awardForm || {};
    const set = (key) => (e) =>
      setAwardForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
    const g = awardGrantForm;
    const flag = (id, key, labelKey) => (
      <div className="ui-form__group" key={id}>
        <label className="ui-switch" htmlFor={id}>
          <input type="checkbox" id={id} className="ui-switch__input" checked={Boolean(f[key])} onChange={set(key)} />
          {t(labelKey)}
        </label>
      </div>
    );
    return (
      <>
        <AdminTabHeader
          icon={Award}
          title={t('admin.economy_settings.awards_admin_title')}
          actions={<CreateActionButton label={t('admin.economy_settings.awards_admin_create')} clearForm={setAwardForm} fieldId="award-title-en" />}
        />
        {toggleCard}
        <div className="ui-card ui-card--spacing">
          <div className="ui-card__body ui-form">
            {awardDefs.length === 0 ? (
              <p className="ui-muted">{t('economy.awards_empty')}</p>
            ) : (
              <ul className="ui-stack economy-admin__list">
                {awardDefs.map((d) => (
                  <li key={d.id} data-award-def-row="" className="ui-actions economy-admin__row">
                    <span>
                      {d.icon ? `${d.icon} ` : ''}{localized(d.title) || d.id}
                      {d.repeatable ? ` · ${t('economy.awards_repeatable')}` : ''}
                      {d.secret ? ` · ${t('economy.awards_secret')}` : ''}
                      {d.enabled ? '' : ` · ${t('admin.economy_settings.state_disabled')}`}
                    </span>
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={() =>
                        setAwardForm({
                          id: d.id,
                          titleEn: d.title?.en || '',
                          titleRu: d.title?.ru || '',
                          descEn: d.description?.en || '',
                          descRu: d.description?.ru || '',
                          icon: d.icon || '',
                          imageUrl: d.image_url || '',
                          color: d.color || '',
                          rarityTier: d.rarity_tier || '',
                          categoryId: d.category_id || '',
                          repeatable: Boolean(d.repeatable),
                          secret: Boolean(d.secret),
                          grantMode: d.grant_mode || 'both',
                          enabled: Boolean(d.enabled),
                          sortOrder: d.sort_order ?? 0,
                        })
                      }
                    >
                      {t('common.edit')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <h4 className="ui-subtitle economy-admin__section-title">{t(f.id ? 'admin.economy_settings.awards_admin_edit' : 'admin.economy_settings.awards_admin_create')}</h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitAwardDef(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="award-title-en">{t('admin.economy_settings.field_title_en')}</label>
                <input id="award-title-en" className="ui-form__control" value={f.titleEn || ''} onChange={set('titleEn')} required />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="award-title-ru">{t('admin.economy_settings.field_title_ru')}</label>
                <input id="award-title-ru" className="ui-form__control" value={f.titleRu || ''} onChange={set('titleRu')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="award-icon">{t('admin.economy_settings.field_icon')}</label>
                <input id="award-icon" className="ui-form__control" value={f.icon || ''} onChange={set('icon')} />
              </div>
              {flag('award-repeatable', 'repeatable', 'economy.awards_repeatable')}
              {flag('award-secret', 'secret', 'economy.awards_secret')}
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="award-enabled">
                  <input type="checkbox" id="award-enabled" className="ui-switch__input" checked={f.enabled !== false} onChange={set('enabled')} />
                  {t('admin.economy_settings.enabled_label')}
                </label>
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">{t(f.id ? 'common.save' : 'admin.economy_settings.awards_admin_create')}</button>
              </div>
            </form>
            <h4 className="ui-subtitle economy-admin__section-title">{t('admin.economy_settings.award_grant_btn')}</h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitAwardGrant(false); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="award-grant-user">{t('economy.inventory_gift_to')}</label>
                <input id="award-grant-user" className="ui-form__control" value={g.userId} onChange={(e) => setAwardGrantForm({ ...g, userId: e.target.value })} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="award-grant-def">{t('admin.economy_settings.award_label')}</label>
                <CustomSelect
                  id="award-grant-def"
                  value={g.awardDefId}
                  onChange={(next) => setAwardGrantForm({ ...g, awardDefId: next })}
                  ariaLabel={t('admin.economy_settings.award_label')}
                  disabled={awardDefs.length === 0}
                  options={[
                    { value: '', label: '—' },
                    ...awardDefs.map((d) => ({ value: d.id, label: localized(d.title) || d.id })),
                  ]}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="award-grant-reason">{t('economy.grant_reason')}</label>
                <input id="award-grant-reason" className="ui-form__control" value={g.reason} onChange={(e) => setAwardGrantForm({ ...g, reason: e.target.value })} />
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm" disabled={!g.userId.trim() || !g.awardDefId || !g.reason.trim()}>
                  {t('admin.economy_settings.award_grant_btn')}
                </button>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={!g.userId.trim() || !g.awardDefId || !g.reason.trim()} onClick={() => submitAwardGrant(true)}>
                  {t('admin.economy_settings.award_revoke_btn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      </>
    );
  }
};

export default RewardsSection;
