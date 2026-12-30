import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Award, Package, Plus, Trash2 } from 'lucide-react';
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
import AwardFlipCard from '../../profile/preview/AwardFlipCard';
import UserMultiSelect from '../../common/UserMultiSelect';
import { uploadAsset } from '../../../api/assets';
import { sendApi } from '../../../api/pocketbase';
import { resolveAvatarUrl } from '../../../utils/identity';
import AdminTabHeader from '../AdminTabHeader';
import {
  CreateActionButton,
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

// Award form drafts (owner, 2026-12-29): an unsaved create/edit form is
// kept in localStorage per award ('new' for create) so leaving the tab
// or reloading pre-fills everything — fields, levels, toggles, uploaded
// image URLs (file inputs themselves cannot persist). Cleared on save
// and on explicit Cancel; Back keeps the draft.
const awardDraftKey = (form) => `aerun.awardDraft.${form?.id || 'new'}`;
const readAwardDraft = (id) => {
  try {
    const raw = localStorage.getItem(awardDraftKey({ id }));
    const draft = raw ? JSON.parse(raw) : null;
    return draft && typeof draft === 'object' ? draft : null;
  } catch {
    return null;
  }
};
const clearAwardDraft = (form) => {
  try { localStorage.removeItem(awardDraftKey(form)); } catch { /* private mode */ }
};
// Award mode is ONE choice (owner, 2026-12-29): ordinary one-time,
// repeatable counter, or leveled rungs — never a combination. Legacy
// forms/drafts/defs carrying both flags resolve to leveled.
const awardModeOf = (form) => {
  if (form?.mode === 'leveled' || form?.leveled) return 'leveled';
  if (form?.mode === 'repeatable' || form?.repeatable) return 'repeatable';
  return 'single';
};
const normalizeAwardForm = (form) => {
  if (!form) return form;
  const mode = awardModeOf(form);
  const rest = { ...form };
  delete rest.repeatable;
  delete rest.leveled;
  return {
    ...rest,
    mode,
    // Level 1 IS the award root (owner, 2026-12-29): rungs start at 2,
    // an empty rung list is a valid leveled award.
    levels: form.levels || [],
  };
};
// Edit form from a stored definition. A legacy rung-1 entry (levels
// used to start at 1) merges into the root: its fields fill root
// fields left empty, then the rung is dropped — level 1 is the root.
const awardFormFromDef = (d) => {
  const rung1 = (d.levels || []).find((lv) => (lv.level || 0) === 1) || {};
  return {
    id: d.id,
    titleEn: d.title?.en || rung1.title?.en || '',
    titleRu: d.title?.ru || rung1.title?.ru || '',
    descEn: d.description?.en || rung1.description?.en || '',
    descRu: d.description?.ru || rung1.description?.ru || '',
    icon: d.icon || '',
    imageUrl: d.image_url || rung1.image_url || '',
    color: d.color || '',
    rarityTier: d.rarity_tier || '',
    categoryId: d.category_id || '',
    mode: awardModeOf(d),
    secret: Boolean(d.secret),
    grantMode: d.grant_mode || 'both',
    enabled: Boolean(d.enabled),
    sortOrder: d.sort_order ?? 0,
    levels: [...(d.levels || [])]
      .filter((lv) => (lv.level || 0) >= 2)
      .sort((a, b) => (a.level || 0) - (b.level || 0))
      .map((lv) => ({
        titleEn: lv.title?.en || '',
        titleRu: lv.title?.ru || '',
        descEn: lv.description?.en || '',
        descRu: lv.description?.ru || '',
        icon: lv.icon || '',
        imageUrl: lv.image_url || '',
      })),
  };
};
const openAwardForm = (base) => {
  const draft = readAwardDraft(base?.id);
  // A draft restores only over its OWN award (or the create form).
  const merged = draft && (draft.id || '') === (base?.id || '') ? { ...base, ...draft } : base;
  return normalizeAwardForm(merged);
};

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
  // Awards flow like DesignsTab: the list is the surface, "New award" and
  // Edit open the definition form INSTEAD of the list (Back returns), and
  // Grant opens the grant form for that one award. Nothing is stacked.
  const [awardForm, setAwardForm] = useState(null);
  const [awardGrant, setAwardGrant] = useState(null); // { def, users: [], reason: '' }
  const [awardImageUploading, setAwardImageUploading] = useState(false);
  const [awardToggleBusy, setAwardToggleBusy] = useState(null);

  useEffect(() => {
    if (!awardForm) return;
    try {
      localStorage.setItem(awardDraftKey(awardForm), JSON.stringify(awardForm));
    } catch { /* private mode / quota: draft is best-effort */ }
  }, [awardForm]);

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
      // One mode only: leveled stores repeatable=false (the grant path
      // treats leveled as the counter); server normalises the same way.
      repeatable: awardModeOf(awardForm) === 'repeatable',
      secret: Boolean(awardForm.secret),
      leveled: awardModeOf(awardForm) === 'leveled',
      grant_mode: awardForm.grantMode || 'both',
      enabled: awardForm.enabled !== false,
      sort_order: Number(awardForm.sortOrder) || 0,
      // Levels are numbered by position; the server stores none for a
      // regular award.
      levels: awardModeOf(awardForm) === 'leveled'
        ? (awardForm.levels || []).map((lv, index) => ({
          level: index + 2,
          title: { en: lv.titleEn || '', ru: lv.titleRu || '' },
          description: { en: lv.descEn || '', ru: lv.descRu || '' },
          icon: lv.icon || '',
          image_url: lv.imageUrl || '',
        }))
        : [],
    };
    try {
      if (awardForm.id) {
        await updateAwardDef({ id: awardForm.id, ...payload });
      } else {
        await createAwardDef(payload);
      }
      showToast(t('admin.economy_settings.toast_saved'), 'success');
      clearAwardDraft(awardForm);
      setAwardForm(null);
      loadAwardDefs();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  const submitAwardGrant = async (revoke = false) => {
    const g = awardGrant;
    const recipient = g?.users?.[0];
    if (!recipient?.id || !g.def?.id) return;
    try {
      if (revoke) {
        await adminRevokeAward({ userId: recipient.id, awardDefId: g.def.id, reason: g.reason.trim() });
      } else {
        await adminGrantAward({ userId: recipient.id, awardDefId: g.def.id, reason: g.reason.trim(), level: g.level || 0 });
      }
      showToast(t('economy.grant_success'), 'success');
      setAwardGrant(null);
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    }
  };

  // The enabled switch ON the card saves immediately with the full
  // definition payload preserved — only `enabled` flips.
  const toggleAwardEnabled = async (d, next) => {
    if (awardToggleBusy) return;
    setAwardToggleBusy(d.id);
    try {
      await updateAwardDef({
        id: d.id,
        title: d.title || {},
        description: d.description || {},
        icon: d.icon || '',
        image_url: d.image_url || '',
        color: d.color || '',
        rarity_tier: d.rarity_tier || '',
        category_id: d.category_id || '',
        repeatable: Boolean(d.repeatable && !d.leveled),
        secret: Boolean(d.secret),
        leveled: Boolean(d.leveled),
        grant_mode: d.grant_mode || 'both',
        enabled: next,
        sort_order: d.sort_order ?? 0,
        levels: d.levels || [],
      });
      setAwardDefs((prev) => prev.map((row) => (row.id === d.id ? { ...row, enabled: next } : row)));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    } finally {
      setAwardToggleBusy(null);
    }
  };

  const uploadAwardImage = async (file) => {
    if (!file || awardImageUploading) return;
    setAwardImageUploading(true);
    try {
      const asset = await uploadAsset(file);
      if (asset?.url) {
        setAwardForm((prev) => ({ ...(prev || {}), imageUrl: asset.url }));
      }
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    } finally {
      setAwardImageUploading(false);
    }
  };

  const uploadAwardLevelImage = async (index, file) => {
    if (!file || awardImageUploading) return;
    setAwardImageUploading(true);
    try {
      const asset = await uploadAsset(file);
      if (asset?.url) {
        setAwardForm((prev) => ({
          ...(prev || {}),
          levels: (prev?.levels || []).map((lv, i) => (i === index ? { ...lv, imageUrl: asset.url } : lv)),
        }));
      }
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    } finally {
      setAwardImageUploading(false);
    }
  };

  const searchGrantUsers = async (query) => {
    const res = await sendApi(`/api/aerun/users/search?q=${encodeURIComponent(query)}`);
    return res?.items || [];
  };

  useEffect(() => {
    if (subTab === 'items') loadItemDefs();
    if (subTab === 'awards') loadAwardDefs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab]);

  const offInfo = rewardsToggle.enabled ? null : t('admin.gamification.rewards_disabled_tooltip');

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
    const header = (actions) => (
      <AdminTabHeader
        icon={Award}
        title={t('admin.economy_settings.awards_admin_title')}
        titleInfo={offInfo}
        description={t('admin.gamification.desc_awards')}
        actions={actions}
      />
    );
    const backButton = (onClick) => (
      <button type="button" className="ui-btn ui-btn--secondary" onClick={onClick}>
        <ArrowLeft size={16} aria-hidden="true" /> {t('admin.economy_settings.awards_back_to_list')}
      </button>
    );

    // ── Grant form for ONE award (opened from its card) ──────────────────
    if (awardGrant) {
      const g = awardGrant;
      const recipient = g.users?.[0];
      const grantReady = Boolean(recipient?.id);
      return (
        <>
          {header(backButton(() => setAwardGrant(null)))}
          <div className="ui-card">
            <div className="ui-card__body ui-form">
              <h4 className="ui-subtitle">
                {t('admin.economy_settings.award_grant_btn')}: {localized(g.def.title) || g.def.id}
              </h4>
              <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitAwardGrant(false); }}>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="award-grant-user">{t('economy.inventory_gift_to')}</label>
                  <UserMultiSelect
                    selectedUsers={g.users}
                    onChange={(users) => setAwardGrant({ ...g, users: users.slice(-1) })}
                    placeholder={t('economy.inventory_gift_to')}
                    inputId="award-grant-user"
                    searchUsers={searchGrantUsers}
                    minLength={1}
                    t={t}
                  />
                </div>
                {g.def.leveled && (
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="award-grant-level">{t('admin.economy_settings.award_grant_level')}</label>
                    <CustomSelect
                      id="award-grant-level"
                      value={String(g.level || 1)}
                      onChange={(next) => setAwardGrant({ ...g, level: Number(next) || 1 })}
                      ariaLabel={t('admin.economy_settings.award_grant_level')}
                      options={[
                        { value: '1', label: localized(g.def.title) || t('admin.achievements.level_number', { level: 1 }) },
                        ...[...(g.def.levels || [])]
                          .filter((lv) => (lv.level || 0) >= 2)
                          .sort((a, b) => (a.level || 0) - (b.level || 0))
                          .map((lv) => ({
                            value: String(lv.level),
                            label: localized(lv.title) || t('admin.achievements.level_number', { level: lv.level }),
                          })),
                      ]}
                    />
                  </div>
                )}
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="award-grant-reason">{t('admin.economy_settings.award_reason')}</label>
                  <textarea id="award-grant-reason" className="ui-form__textarea" rows={4} value={g.reason} onChange={(e) => setAwardGrant({ ...g, reason: e.target.value })} />
                  <p className="ui-form__hint">{t('admin.categories.desc_html_hint')}</p>
                </div>
                <div className="ui-actions">
                  <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm" disabled={!grantReady}>
                    {t('admin.economy_settings.award_grant_btn')}
                  </button>
                  <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={!grantReady} onClick={() => submitAwardGrant(true)}>
                    {t('admin.economy_settings.award_revoke_btn')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </>
      );
    }

    // ── Create / edit form (replaces the list, DesignsTab flow) ─────────
    if (awardForm) {
      const f = awardForm;
      const set = (key) => (e) =>
        setAwardForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
      const flag = (id, key, labelKey, hintKey) => (
        <div className="ui-form__group" key={id}>
          <label className="ui-switch" htmlFor={id}>
            <input type="checkbox" id={id} className="ui-switch__input" checked={Boolean(f[key])} onChange={set(key)} />
            {t(labelKey)}
          </label>
          {hintKey && <p className="ui-form__hint">{t(hintKey)}</p>}
        </div>
      );
      return (
        <>
          {header(backButton(() => setAwardForm(null)))}
          <div className="ui-card">
            <div className="ui-card__body ui-form">
              <h4 className="ui-subtitle">{t(f.id ? 'admin.economy_settings.awards_admin_edit' : 'admin.economy_settings.awards_admin_create')}</h4>
              <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitAwardDef(); }}>
                {/* Whole-award config first, its own card (owner, 2026-12-29). */}
                <div className="ui-card">
                  <div className="ui-card__body ui-form">
                  {flag('award-secret', 'secret', 'economy.awards_secret', 'admin.economy_settings.award_secret_hint')}
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="award-mode">{t('admin.economy_settings.award_mode')}</label>
                    <CustomSelect
                      id="award-mode"
                      value={awardModeOf(f)}
                      onChange={(next) => setAwardForm(normalizeAwardForm({ ...f, mode: next, repeatable: undefined, leveled: undefined }))}
                      ariaLabel={t('admin.economy_settings.award_mode')}
                      options={[
                        { value: 'single', label: t('admin.economy_settings.award_mode_single') },
                        { value: 'repeatable', label: t('economy.awards_repeatable') },
                        { value: 'leveled', label: t('admin.economy_settings.award_leveled') },
                      ]}
                    />
                    <p className="ui-form__hint">{t('admin.economy_settings.award_leveled_hint')}</p>
                  </div>
                  </div>
                </div>
                {/* Languages as spoilers, Russian first and open — the
                    category-modal pattern (owner, 2026-12-29). */}
                {[
                  { code: 'ru', label: t('admin.categories.lang_ru'), open: true, titleKey: 'titleRu', descKey: 'descRu' },
                  { code: 'en', label: t('admin.categories.lang_en'), open: false, titleKey: 'titleEn', descKey: 'descEn' },
                ].map(({ code, label, open, titleKey, descKey }) => (
                  <details key={code} className="admin-lang-spoiler" open={open}>
                    <summary className="admin-lang-spoiler__summary">{label}</summary>
                    <div className="admin-lang-spoiler__body ui-stack ui-stack--md">
                      <div className="ui-form__group">
                        <label className="ui-form__label" htmlFor={`award-title-${code}`}>{t('admin.categories.modal_title')}</label>
                        <input id={`award-title-${code}`} className="ui-form__control" value={f[titleKey] || ''} onChange={set(titleKey)} required={code === 'ru'} />
                      </div>
                      <div className="ui-form__group">
                        <label className="ui-form__label" htmlFor={`award-desc-${code}`}>{t('admin.categories.modal_desc')}</label>
                        <textarea id={`award-desc-${code}`} className="ui-form__textarea" rows={5} value={f[descKey] || ''} onChange={set(descKey)} />
                        <p className="ui-form__hint">{t('admin.categories.desc_html_hint')}</p>
                      </div>
                    </div>
                  </details>
                ))}
                <div className="ui-form__group">
                  <span className="ui-form__label">{t('admin.economy_settings.award_image_label')}</span>
                  {f.imageUrl && (
                    <img className="economy-admin__award-preview" src={resolveAvatarUrl(f.imageUrl)} alt="" />
                  )}
                  <div className="ui-actions">
                    <label className="ui-btn ui-btn--secondary ui-btn--sm" htmlFor="award-image-file">
                      {awardImageUploading ? t('common.loading') : t('admin.economy_settings.award_image_upload')}
                    </label>
                    <input
                      id="award-image-file"
                      type="file"
                      accept="image/*"
                      hidden
                      disabled={awardImageUploading}
                      onChange={(e) => { uploadAwardImage(e.target.files?.[0]); e.target.value = ''; }}
                    />
                    {f.imageUrl && (
                      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setAwardForm({ ...f, imageUrl: '' })}>
                        {t('admin.economy_settings.award_image_clear')}
                      </button>
                    )}
                  </div>
                  <p className="ui-form__hint">{t('admin.economy_settings.award_image_hint')}</p>
                </div>
                {/* Live preview: the same flip card as in the profile. */}
                <div className="ui-form__group">
                  <span className="ui-form__label">{t('admin.economy_settings.award_preview')}</span>
                  <div className="economy-admin__award-preview-card">
                    <AwardFlipCard
                      title={(lang === 'en' ? f.titleEn : f.titleRu) || f.titleRu || f.titleEn || '—'}
                      imageUrl={f.imageUrl || ''}
                      descriptionHtml={(lang === 'en' ? f.descEn : f.descRu) || f.descRu || f.descEn || ''}
                      flipLabel={t('economy.award_flip_hint')}
                    />
                  </div>
                </div>
                {awardModeOf(f) === 'leveled' && (
                  <>
                    <h4 className="ui-subtitle economy-admin__section-title">{t('admin.economy_settings.award_levels_title')}</h4>
                    <p className="ui-form__hint">{t('admin.economy_settings.award_levels_hint')}</p>
                    {(f.levels || []).map((lv, index) => {
                      const setLevel = (key) => (e) => setAwardForm({
                        ...f,
                        levels: f.levels.map((row, i) => (i === index ? { ...row, [key]: e.target.value } : row)),
                      });
                      return (
                        <div className="ui-card" key={index}>
                          <div className="ui-card__body ui-form">
                            <div className="ui-actions economy-admin__row">
                              <span className="ui-subtitle">{t('admin.achievements.level_number', { level: index + 2 })}</span>
                              <button
                                type="button"
                                className="ui-btn ui-btn--secondary ui-btn--sm"
                                onClick={() => setAwardForm({ ...f, levels: f.levels.filter((_, i) => i !== index) })}
                              >
                                <Trash2 size={16} aria-hidden="true" /> {t('admin.achievements.level_remove')}
                              </button>
                            </div>
                            {[
                              { code: 'ru', label: t('admin.categories.lang_ru'), open: true, titleKey: 'titleRu', descKey: 'descRu' },
                              { code: 'en', label: t('admin.categories.lang_en'), open: false, titleKey: 'titleEn', descKey: 'descEn' },
                            ].map(({ code, label, open, titleKey, descKey }) => (
                              <details key={code} className="admin-lang-spoiler" open={open}>
                                <summary className="admin-lang-spoiler__summary">{label}</summary>
                                <div className="admin-lang-spoiler__body ui-stack ui-stack--md">
                                  <div className="ui-form__group">
                                    <label className="ui-form__label" htmlFor={`award-level-${index}-title-${code}`}>{t('admin.categories.modal_title')}</label>
                                    <input id={`award-level-${index}-title-${code}`} className="ui-form__control" value={lv[titleKey] || ''} onChange={setLevel(titleKey)} />
                                  </div>
                                  <div className="ui-form__group">
                                    <label className="ui-form__label" htmlFor={`award-level-${index}-desc-${code}`}>{t('admin.categories.modal_desc')}</label>
                                    <textarea id={`award-level-${index}-desc-${code}`} className="ui-form__textarea" rows={4} value={lv[descKey] || ''} onChange={setLevel(descKey)} />
                                    <p className="ui-form__hint">{t('admin.categories.desc_html_hint')}</p>
                                  </div>
                                </div>
                              </details>
                            ))}
                            <div className="ui-form__group">
                              <span className="ui-form__label">{t('admin.economy_settings.award_image_label')}</span>
                              {lv.imageUrl && (
                                <img className="economy-admin__award-preview" src={resolveAvatarUrl(lv.imageUrl)} alt="" />
                              )}
                              <div className="ui-actions">
                                <label className="ui-btn ui-btn--secondary ui-btn--sm" htmlFor={`award-level-${index}-image-file`}>
                                  {awardImageUploading ? t('common.loading') : t('admin.economy_settings.award_image_upload')}
                                </label>
                                <input
                                  id={`award-level-${index}-image-file`}
                                  type="file"
                                  accept="image/*"
                                  hidden
                                  disabled={awardImageUploading}
                                  onChange={(e) => { uploadAwardLevelImage(index, e.target.files?.[0]); e.target.value = ''; }}
                                />
                                {lv.imageUrl && (
                                  <button
                                    type="button"
                                    className="ui-btn ui-btn--ghost ui-btn--sm"
                                    onClick={() => setAwardForm({
                                      ...f,
                                      levels: f.levels.map((row, i) => (i === index ? { ...row, imageUrl: '' } : row)),
                                    })}
                                  >
                                    {t('admin.economy_settings.award_image_clear')}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    <div className="ui-actions">
                      <button
                        type="button"
                        className="ui-btn ui-btn--secondary ui-btn--sm"
                        onClick={() => setAwardForm({ ...f, levels: [...(f.levels || []), {}] })}
                      >
                        <Plus size={16} aria-hidden="true" /> {t('admin.achievements.level_add')}
                      </button>
                    </div>
                  </>
                )}
                <div className="ui-actions">
                  <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">{t(f.id ? 'common.save' : 'common.create')}</button>
                  <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => { clearAwardDraft(f); setAwardForm(null); }}>{t('common.cancel')}</button>
                </div>
              </form>
            </div>
          </div>
        </>
      );
    }

    // ── The list: one "New award" button, cards with toggle + Grant ─────
    return (
      <>
        {header(
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            onClick={() => setAwardForm(openAwardForm({ enabled: false }))}
          >
            <Plus size={16} aria-hidden="true" /> {t('admin.economy_settings.awards_admin_create')}
          </button>
        )}
            {awardDefs.length === 0 ? (
              <p className="ui-muted">{t('economy.awards_empty')}</p>
            ) : (
              <ul className="economy-admin__award-grid">
                {awardDefs.map((d) => (
                  <li key={d.id} data-award-def-row="" className="ui-card economy-admin__award-card">
                    <div className="ui-card__body ui-form">
                      {d.image_url && (
                        <img className="economy-admin__award-image" src={resolveAvatarUrl(d.image_url)} alt="" />
                      )}
                      <div className="ui-actions economy-admin__row">
                        <span className="economy-admin__award-name">
                          {localized(d.title) || d.id}
                        </span>
                        <label className="ui-switch" htmlFor={`award-enabled-${d.id}`}>
                          <input
                            type="checkbox"
                            id={`award-enabled-${d.id}`}
                            className="ui-switch__input"
                            checked={Boolean(d.enabled)}
                            disabled={awardToggleBusy === d.id}
                            onChange={(e) => toggleAwardEnabled(d, e.target.checked)}
                          />
                          {t('admin.economy_settings.enabled_label')}
                        </label>
                      </div>
                      <div className="ui-actions">
                        {d.secret && <span className="ui-badge ui-badge--inline">{t('economy.awards_secret')}</span>}
                        {d.leveled
                          ? <span className="ui-badge ui-badge--inline">{t('economy.awards_leveled')}</span>
                          : d.repeatable && <span className="ui-badge ui-badge--inline">{t('economy.awards_repeatable')}</span>}
                        {!d.enabled && <span className="ui-badge ui-badge--inline">{t('admin.economy_settings.state_disabled')}</span>}
                      </div>
                      <div className="ui-actions">
                        <button
                          type="button"
                          className="ui-btn ui-btn--primary ui-btn--sm"
                          onClick={() => setAwardGrant({ def: d, users: [], reason: '', level: 1 })}
                        >
                          {t('economy.awards_grant_btn')}
                        </button>
                        <button
                          type="button"
                          className="ui-btn ui-btn--secondary ui-btn--sm"
                          onClick={() =>
                            setAwardForm(openAwardForm(awardFormFromDef(d)))
                          }
                        >
                          {t('common.edit')}
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
      </>
    );
  }
};

export default RewardsSection;
