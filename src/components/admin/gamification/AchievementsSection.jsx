import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, Eye, Medal, Pencil, Plus, Trash2 } from 'lucide-react';
import { TooltipTrigger } from '../../common/Tooltip';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { useToast } from '../../../contexts/ToastProvider';
import {
  fetchAdminAchievementDefs,
  createAchievementDef,
  updateAchievementDef,
  toggleAchievementDef,
  deleteAchievementDef,
  fetchAchievementHolders,
  createAchievementCategory,
  updateAchievementCategory,
  deleteAchievementCategory,
  adminGrantAchievement,
  adminRevokeAchievement,
  convertAchievementToAward,
} from '../../../api/achievements';
import { fetchAdminItemDefs, fetchAdminAwardDefs } from '../../../api/economy';
import { fetchSecuredCategories } from '../../../api/categories';
import { uploadAsset } from '../../../api/assets';
import { sendApi } from '../../../api/pocketbase';
import { resolveAvatarUrl } from '../../../utils/identity';
import { resolveField } from '../../../utils/text';
import { CustomSelect } from '../../common/CustomSelect';
import ForumModal from '../../common/ForumModal';
import ConfirmModal from '../../common/ConfirmModal';
import AwardLevelGroups from '../../common/AwardLevelStats';
import UserMultiSelect from '../../common/UserMultiSelect';
import TopicMultiSelect from '../../common/TopicMultiSelect';
import AwardCard from '../../profile/preview/AwardCard';
import AdminTabHeader from '../AdminTabHeader';
import { makeLocalized, useSystemToggle } from './shared';
import {
  ACHIEVEMENT_CONDITIONS,
  TARGET_CONDITIONS,
  BOOLEAN_CONDITIONS,
  RANGE_CONDITIONS,
  emptyAchievementLevel,
  emptyAchievementForm,
  achievementFormFromDef,
  achievementBody,
  achievementLevelsValid,
} from './achievementForm';

/**
 * AchievementsSection — the Achievements section of the Gamification
 * group, at the awards admin standard (owner, 2026-12-31): card
 * grid with the enabled toggle on the card, form and grant replace
 * the list, holders modal with revoke, categories in their own view.
 * The model stays distinct from awards: an achievement is a
 * condition plus a threshold, manual unlock is single-recipient
 * correction only («достижения достигаются. Для всего остального
 * есть награды»), and there is no reason field or repeatable mode.
 *
 * Rights follow the shared gamification pair: manage_economy
 * configures (definitions, categories, toggle, delete),
 * economy_grant manually unlocks and revokes. Either may read the
 * holders list. The section stays visible with the system OFF so
 * definitions can be configured before enabling; grant/revoke are
 * frozen while off, with the reason shown instead of a server error.
 */

// Form drafts, same contract as awards: an unsaved create/edit form
// is kept in localStorage per definition ('new' for create), cleared
// on save and explicit Cancel; Back keeps the draft.
const draftKey = (form) => `aerun.achievementDraft.${form?.id || 'new'}`;
const readDraft = (id) => {
  try {
    const raw = localStorage.getItem(draftKey({ id }));
    const draft = raw ? JSON.parse(raw) : null;
    return draft && typeof draft === 'object' ? draft : null;
  } catch {
    return null;
  }
};
const clearDraft = (form) => {
  try { localStorage.removeItem(draftKey(form)); } catch { /* private mode */ }
};
const openFormWithDraft = (base) => {
  const draft = readDraft(base?.id);
  return draft && (draft.id || '') === (base?.id || '') ? { ...base, ...draft } : base;
};

const slugify = (value) => (value || '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

const AchievementsSection = () => {
  const { t, lang } = useI18n();
  const { hasPermission, PERMISSIONS } = useAuth();
  const { showToast } = useToast();
  const localized = makeLocalized(lang);
  const achievementsToggle = useSystemToggle('enableAchievements');
  const canManage = hasPermission(PERMISSIONS.MANAGE_ECONOMY);
  const canGrant = hasPermission(PERMISSIONS.ECONOMY_GRANT);

  const [defs, setDefs] = useState([]);
  const [categories, setCategories] = useState([]);
  const [view, setView] = useState('list'); // list | form | grant | categories
  const [form, setForm] = useState(null);
  const [grant, setGrant] = useState(null); // { def, users: [], level }
  const [itemDefs, setItemDefs] = useState([]);
  const [awardDefs, setAwardDefs] = useState([]);
  const [forumCategories, setForumCategories] = useState([]);
  const [imageUploading, setImageUploading] = useState(false);
  const [toggleBusy, setToggleBusy] = useState(null);
  const [holders, setHolders] = useState(null); // { def, items, levelStats, loading }
  const [revokeHolder, setRevokeHolder] = useState(null);
  const [deleteDef, setDeleteDef] = useState(null); // { def, count|null }
  const [convertDef, setConvertDef] = useState(null);
  const [categoryForm, setCategoryForm] = useState(null); // { id, slug, slugTouched, titleEn, titleRu, sortOrder }
  const [deleteCategory, setDeleteCategory] = useState(null);

  useEffect(() => {
    if (!form) return;
    try {
      localStorage.setItem(draftKey(form), JSON.stringify(form));
    } catch { /* private mode / quota: draft is best-effort */ }
  }, [form]);

  const loadDefs = useCallback(async () => {
    try {
      const res = await fetchAdminAchievementDefs();
      setDefs(res?.defs || []);
      setCategories(res?.categories || []);
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Payload pickers and the category target picker read other
  // systems' lists. Those systems may be off or unconfigured — a
  // failed read leaves the selects empty, it must not break this
  // section (the badge itself never depends on them).
  const loadPickers = useCallback(async () => {
    const [items, awards, cats] = await Promise.allSettled([
      fetchAdminItemDefs(), fetchAdminAwardDefs(), fetchSecuredCategories(),
    ]);
    if (items.status === 'fulfilled') setItemDefs(items.value?.items || []);
    if (awards.status === 'fulfilled') setAwardDefs(awards.value?.items || []);
    if (cats.status === 'fulfilled') setForumCategories(cats.value || []);
  }, []);

  useEffect(() => {
    loadDefs();
    if (canManage) loadPickers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const conditionLabel = (type) => t(`admin.achievements.condition_${type}`);
  const categoryName = (id) => {
    const category = categories.find((c) => c.id === id);
    return category ? localized(category.title) || category.slug : '';
  };

  const conditionSummary = (d) => {
    const label = conditionLabel(d.condition_type);
    if (d.mode === 'levels') {
      const thresholds = [...(d.levels || [])]
        .sort((a, b) => (a.level || 0) - (b.level || 0))
        .map((level) => level.threshold)
        .join(' / ');
      return thresholds ? `${label}: ${thresholds}` : label;
    }
    if (BOOLEAN_CONDITIONS.includes(d.condition_type)) return label;
    return `${label}: ${d.threshold ?? 0}`;
  };

  const submitDef = async () => {
    if (!form) return;
    if (!achievementLevelsValid(form)) {
      showToast(t('admin.achievements.levels_invalid'), 'danger');
      return;
    }
    const payload = achievementBody(form);
    try {
      if (form.id) {
        await updateAchievementDef({ id: form.id, ...payload });
      } else {
        await createAchievementDef(payload);
      }
      showToast(t('admin.achievements.toast_saved'), 'success');
      clearDraft(form);
      setForm(null);
      setView('list');
      loadDefs();
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
  };

  const openEdit = async (d) => {
    const base = achievementFormFromDef(d);
    // The topic target picker shows titles; resolve the stored id
    // once so the chip does not read as a raw id.
    if (base.conditionType === 'post_in_topic' && base.conditionTarget) {
      try {
        const res = await sendApi(`/api/aerun/topics/${base.conditionTarget}`);
        base.conditionTargetTitle = res?.topic?.title || res?.title || '';
      } catch { /* chip falls back to the id */ }
    }
    setForm(openFormWithDraft(base));
    setView('form');
  };

  // Apply the server snapshot so the card also picks up concurrent edits.
  const toggleEnabled = async (d, next) => {
    if (toggleBusy) return;
    setToggleBusy(d.id);
    try {
      const { def: saved } = await toggleAchievementDef({ id: d.id, enabled: next });
      setDefs((prev) => prev.map((row) => (row.id === d.id ? saved : row)));
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    } finally {
      setToggleBusy(null);
    }
  };

  const openDelete = async (d) => {
    let count = null;
    try {
      const res = await fetchAchievementHolders(d.id);
      count = res?.holders_count ?? null;
    } catch { /* confirm without the count */ }
    setDeleteDef({ def: d, count });
  };

  const confirmDelete = async () => {
    if (!deleteDef) return;
    try {
      await deleteAchievementDef(deleteDef.def.id);
      showToast(t('admin.achievements.deleted'), 'success');
      setDefs((prev) => prev.filter((row) => row.id !== deleteDef.def.id));
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
  };

  const confirmConvert = async () => {
    if (!convertDef) return;
    try {
      const res = await convertAchievementToAward(convertDef.id);
      showToast(t('admin.achievements.convert_done', { count: res?.holders_moved ?? 0 }), 'success');
      setDefs((prev) => prev.filter((row) => row.id !== convertDef.id));
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
  };

  const openHolders = async (def) => {
    setHolders({ def, items: [], levelStats: [], loading: true });
    try {
      const res = await fetchAchievementHolders(def.id);
      setHolders({
        def,
        items: res?.items || [],
        levelStats: res?.level_stats || [],
        holdersCount: res?.holders_count,
        membersTotal: res?.members_total,
        percent: res?.percent,
        loading: false,
      });
    } catch (err) {
      setHolders({ def, items: [], levelStats: [], loading: false });
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
  };

  const holderLevelGroups = (() => {
    const stats = holders?.levelStats || [];
    if (stats.length === 0) return [];
    const items = holders?.items || [];
    return stats
      .filter((row) => row.count > 0)
      .map((row) => ({
        level: row.level,
        count: row.count,
        percent: row.percent,
        items: items.filter((h) => (h.level || 0) === row.level),
      }))
      .filter((group) => group.items.length > 0);
  })();

  const sourceLabel = (source) => t(`admin.achievements.source_${source || 'auto'}`);

  const renderHolder = (holder) => (
    <li key={holder.id} className="ui-card economy-admin__holder">
      <Link to={`/profile/${holder.user_id}`} aria-label={holder.nickname || holder.user_id}>
        {holder.avatar_url ? (
          <img className="economy-admin__holder-avatar" src={resolveAvatarUrl(holder.avatar_url)} alt="" />
        ) : (
          <span className="economy-admin__holder-avatar economy-admin__holder-avatar--empty" aria-hidden="true" />
        )}
      </Link>
      <div className="economy-admin__holder-main">
        <span className="economy-admin__holder-nick">
          <Link to={`/profile/${holder.user_id}`}>{holder.nickname || holder.user_id}</Link>
          {holders?.def?.mode === 'levels'
            ? ` · ${t('admin.achievements.level_number', { level: holder.level })}`
            : ''}
        </span>
        <span className="ui-muted">
          {holder.created ? new Date(holder.created).toLocaleDateString(lang) : ''}
          {` · ${sourceLabel(holder.source)}`}
        </span>
      </div>
      {canGrant && (
        <button
          type="button"
          className="ui-btn ui-btn--secondary ui-btn--sm"
          disabled={!achievementsToggle.enabled}
          onClick={() => setRevokeHolder(holder)}
        >
          {t('admin.achievements.revoke_btn')}
        </button>
      )}
    </li>
  );

  const revokeFromHolder = async (holder) => {
    const def = holders?.def;
    if (!def || !holder?.user_id) return;
    try {
      await adminRevokeAchievement({
        userId: holder.user_id, defId: def.id, level: holder.level || 0,
      });
      showToast(t('admin.achievements.revoked'), 'success');
      openHolders(def);
    } catch (err) {
      showToast(err?.message || t('admin.achievements.grant_error'), 'danger');
    }
  };

  const openGrant = (def) => {
    setGrant({ def, users: [], level: def.mode === 'levels' ? 1 : 0 });
    setView('grant');
  };

  const submitGrant = async () => {
    const g = grant;
    const recipient = g?.users?.[0];
    if (!g?.def?.id || !recipient?.id) return;
    try {
      const res = await adminGrantAchievement({
        userId: recipient.id, defId: g.def.id, level: g.level || 0,
      });
      if (res?.unlocked) {
        showToast(t('admin.achievements.grant_success'), 'success');
        setGrant(null);
        setView('list');
      } else {
        // Already unlocked is an idempotent server success, but the
        // admin must hear that nothing was granted just now.
        showToast(t('admin.achievements.grant_already'), 'danger');
      }
    } catch (err) {
      showToast(err?.message || t('admin.achievements.grant_error'), 'danger');
    }
  };

  const searchGrantUsers = async (query) => {
    const res = await sendApi(`/api/aerun/users/search?q=${encodeURIComponent(query)}`);
    return res?.items || [];
  };

  const uploadImage = async (file, apply) => {
    if (!file || imageUploading) return;
    setImageUploading(true);
    try {
      const asset = await uploadAsset(file);
      if (asset?.url) apply(asset.url);
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    } finally {
      setImageUploading(false);
    }
  };

  const submitCategory = async () => {
    const c = categoryForm;
    if (!c || !c.slug.trim() || !(c.titleRu.trim() || c.titleEn.trim())) return;
    const payload = {
      slug: c.slug.trim(),
      title: { en: c.titleEn, ru: c.titleRu },
      sort_order: Number(c.sortOrder) || 0,
    };
    try {
      if (c.id) {
        await updateAchievementCategory({ id: c.id, ...payload });
      } else {
        await createAchievementCategory(payload);
      }
      showToast(t('admin.achievements.toast_saved'), 'success');
      setCategoryForm(null);
      loadDefs();
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
  };

  const confirmDeleteCategory = async () => {
    if (!deleteCategory) return;
    try {
      await deleteAchievementCategory(deleteCategory.id);
      showToast(t('admin.achievements.category_deleted'), 'success');
      loadDefs();
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
  };

  const header = (actions) => (
    <AdminTabHeader
      icon={Medal}
      title={t('admin.achievements.title')}
      titleInfo={achievementsToggle.enabled ? null : t('admin.gamification.achievements_disabled_tooltip')}
      description={t('admin.gamification.desc_achievements')}
      actions={actions}
    />
  );
  const backButton = (onClick) => (
    <button type="button" className="ui-btn ui-btn--secondary" onClick={onClick}>
      <ArrowLeft size={16} aria-hidden="true" /> {t('admin.economy_settings.awards_back_to_list')}
    </button>
  );

  const payloadFields = (idPrefix, values, onChange) => {
    const disabledSuffix = ` (${t('admin.economy_settings.state_disabled')})`;
    return (
      <>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor={`${idPrefix}-payload-item`}>
            {t('admin.achievements.payload_item')}
          </label>
          <CustomSelect
            id={`${idPrefix}-payload-item`}
            value={values.payloadItemDefId || ''}
            onChange={(next) => onChange('payloadItemDefId')(next)}
            ariaLabel={t('admin.achievements.payload_item')}
            disabled={itemDefs.length === 0}
            options={[
              { value: '', label: '—' },
              ...itemDefs.map((d) => ({
                value: d.id,
                label: `${localized(d.name) || d.id}${d.enabled ? '' : disabledSuffix}`,
              })),
            ]}
          />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor={`${idPrefix}-payload-award`}>
            {t('admin.achievements.payload_award')}
          </label>
          <CustomSelect
            id={`${idPrefix}-payload-award`}
            value={values.payloadAwardDefId || ''}
            onChange={(next) => onChange('payloadAwardDefId')(next)}
            ariaLabel={t('admin.achievements.payload_award')}
            disabled={awardDefs.length === 0}
            options={[
              { value: '', label: '—' },
              ...awardDefs.map((d) => ({
                value: d.id,
                label: `${localized(d.title) || d.id}${d.enabled ? '' : disabledSuffix}`,
              })),
            ]}
          />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor={`${idPrefix}-payload-currency`}>
            {t('admin.achievements.payload_currency')}
          </label>
          <input
            id={`${idPrefix}-payload-currency`}
            className="ui-form__control"
            type="number"
            min="0"
            step="1"
            value={values.payloadCurrency ?? 0}
            onChange={onChange('payloadCurrency')}
          />
        </div>
      </>
    );
  };

  // ── Grant form for ONE definition (opened from its card) ─────────────
  if (view === 'grant' && grant) {
    const g = grant;
    const frozen = !achievementsToggle.enabled || !g.def.enabled;
    return (
      <>
        {header(backButton(() => { setGrant(null); setView('list'); }))}
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            <h4 className="ui-subtitle">
              {t('admin.achievements.grant_btn')}: {localized(g.def.title) || g.def.id}
            </h4>
            {!achievementsToggle.enabled && (
              <p className="ui-notice ui-notice--warning">{t('admin.achievements.grant_disabled_system')}</p>
            )}
            {achievementsToggle.enabled && !g.def.enabled && (
              <p className="ui-notice ui-notice--warning">{t('admin.achievements.grant_disabled_def')}</p>
            )}
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitGrant(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="achievement-grant-user">
                  {t('economy.inventory_gift_to')}
                </label>
                <UserMultiSelect
                  selectedUsers={g.users}
                  onChange={(users) => setGrant({ ...g, users: users.slice(-1) })}
                  placeholder={t('economy.inventory_gift_to')}
                  inputId="achievement-grant-user"
                  searchUsers={searchGrantUsers}
                  minLength={1}
                  t={t}
                />
              </div>
              {g.def.mode === 'levels' && (
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-grant-level">
                    {t('admin.achievements.grant_level')}
                  </label>
                  <CustomSelect
                    id="achievement-grant-level"
                    value={String(g.level || 1)}
                    onChange={(next) => setGrant({ ...g, level: Number(next) || 1 })}
                    ariaLabel={t('admin.achievements.grant_level')}
                    options={[...(g.def.levels || [])]
                      .sort((a, b) => (a.level || 0) - (b.level || 0))
                      .map((level) => ({
                        value: String(level.level),
                        label: localized(level.title)
                          || t('admin.achievements.level_number', { level: level.level }),
                      }))}
                  />
                </div>
              )}
              <div className="ui-actions">
                <button
                  type="submit"
                  className="ui-btn ui-btn--primary ui-btn--sm"
                  disabled={frozen || !g.users?.[0]?.id}
                >
                  {t('admin.achievements.grant_btn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      </>
    );
  }

  // ── Create / edit form (replaces the list, awards flow) ──────────────
  if (view === 'form' && form) {
    const f = form;
    const set = (key) => (e) =>
      setForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
    const setLevel = (index, key) => (e) => {
      const value = e?.target ? e.target.value : e;
      setForm({
        ...f,
        levels: f.levels.map((level, i) => (i === index ? { ...level, [key]: value } : level)),
      });
    };
    const langSpoilers = (values, onChange, idPrefix, titleRequired) => [
      { code: 'ru', label: t('admin.categories.lang_ru'), open: true, titleKey: 'titleRu', descKey: 'descRu', shortKey: 'shortRu' },
      { code: 'en', label: t('admin.categories.lang_en'), open: false, titleKey: 'titleEn', descKey: 'descEn', shortKey: 'shortEn' },
    ].map(({ code, label, open, titleKey, descKey, shortKey }) => (
      <details key={code} className="admin-lang-spoiler" open={open}>
        <summary className="admin-lang-spoiler__summary">{label}</summary>
        <div className="admin-lang-spoiler__body ui-stack ui-stack--md">
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor={`${idPrefix}-title-${code}`}>
              {t('admin.categories.modal_title')}
            </label>
            <input
              id={`${idPrefix}-title-${code}`}
              className="ui-form__control"
              value={values[titleKey] || ''}
              onChange={onChange(titleKey)}
              required={titleRequired && code === 'ru'}
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor={`${idPrefix}-short-${code}`}>
              {t('admin.economy_settings.award_short_text')}
            </label>
            <input
              id={`${idPrefix}-short-${code}`}
              className="ui-form__control"
              value={values[shortKey] || ''}
              onChange={onChange(shortKey)}
            />
            <p className="ui-form__hint">{t('admin.economy_settings.award_short_text_hint')}</p>
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor={`${idPrefix}-desc-${code}`}>
              {t('admin.categories.modal_desc')}
            </label>
            <textarea
              id={`${idPrefix}-desc-${code}`}
              className="ui-form__textarea"
              rows={5}
              value={values[descKey] || ''}
              onChange={onChange(descKey)}
            />
            <p className="ui-form__hint">{t('admin.categories.desc_html_hint')}</p>
          </div>
        </div>
      </details>
    ));
    const imageField = (idPrefix, imageUrl, applyUrl, clearUrl) => (
      <div className="ui-form__group">
        <span className="ui-form__label">{t('admin.economy_settings.award_image_label')}</span>
        {imageUrl && (
          <img className="economy-admin__award-preview" src={resolveAvatarUrl(imageUrl)} alt="" />
        )}
        <div className="ui-actions">
          <label className="ui-btn ui-btn--secondary ui-btn--sm" htmlFor={`${idPrefix}-image-file`}>
            {imageUploading ? t('common.loading') : t('admin.economy_settings.award_image_upload')}
          </label>
          <input
            id={`${idPrefix}-image-file`}
            type="file"
            accept="image/*"
            hidden
            disabled={imageUploading}
            onChange={(e) => { uploadImage(e.target.files?.[0], applyUrl); e.target.value = ''; }}
          />
          {imageUrl && (
            <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={clearUrl}>
              {t('admin.economy_settings.award_image_clear')}
            </button>
          )}
        </div>
        <p className="ui-form__hint">{t('admin.economy_settings.award_image_hint')}</p>
      </div>
    );
    const booleanCondition = BOOLEAN_CONDITIONS.includes(f.conditionType);
    return (
      <>
        {header(backButton(() => { setForm(null); setView('list'); }))}
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            <h4 className="ui-subtitle">
              {t(f.id ? 'admin.achievements.edit' : 'admin.achievements.create')}
            </h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitDef(); }}>
              <div className="economy-admin__award-config ui-form">
                <div className="ui-form__group">
                  <label className="ui-switch" htmlFor="achievement-secret">
                    <input
                      type="checkbox"
                      id="achievement-secret"
                      className="ui-switch__input"
                      checked={Boolean(f.secret)}
                      onChange={set('secret')}
                    />
                    {t('admin.achievements.secret')}
                  </label>
                  <p className="ui-form__hint">{t('admin.achievements.secret_hint')}</p>
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-condition">
                    {t('admin.achievements.condition')}
                  </label>
                  <CustomSelect
                    id="achievement-condition"
                    value={f.conditionType}
                    onChange={(next) => setForm({ ...f, conditionType: next, conditionTarget: '', conditionTargetTitle: '' })}
                    ariaLabel={t('admin.achievements.condition')}
                    options={ACHIEVEMENT_CONDITIONS.map((type) => ({
                      value: type,
                      label: conditionLabel(type),
                    }))}
                  />
                </div>
                {f.conditionType === 'post_in_category' && (
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="achievement-condition-target">
                      {t('admin.achievements.condition_target_category')}
                    </label>
                    <CustomSelect
                      id="achievement-condition-target"
                      value={f.conditionTarget || ''}
                      onChange={(next) => set('conditionTarget')(next)}
                      ariaLabel={t('admin.achievements.condition_target_category')}
                      options={[
                        { value: '', label: '—' },
                        ...forumCategories.map((c) => ({
                          value: c.id,
                          label: resolveField(c.title, lang) || c.slug || c.id,
                        })),
                      ]}
                    />
                    <div className="ui-form__hint">{t('admin.achievements.condition_target_hint')}</div>
                  </div>
                )}
                {f.conditionType === 'post_in_topic' && (
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="achievement-condition-target">
                      {t('admin.achievements.condition_target_topic')}
                    </label>
                    <TopicMultiSelect
                      selectedTopics={f.conditionTarget
                        ? [{ id: f.conditionTarget, title: f.conditionTargetTitle || f.conditionTarget }]
                        : []}
                      onChange={(topics) => {
                        const topic = topics.slice(-1)[0];
                        setForm({
                          ...f,
                          conditionTarget: topic?.id || '',
                          conditionTargetTitle: topic?.title || '',
                        });
                      }}
                      placeholder={t('admin.achievements.condition_target_topic')}
                      inputId="achievement-condition-target"
                      lang={lang}
                      t={t}
                    />
                    <div className="ui-form__hint">{t('admin.achievements.condition_target_hint')}</div>
                  </div>
                )}
                {RANGE_CONDITIONS.includes(f.conditionType) && (
                  <>
                    <div className="ui-form__group">
                      <label className="ui-form__label" htmlFor="achievement-condition-from">
                        {t('admin.achievements.condition_from')}
                      </label>
                      <input
                        id="achievement-condition-from"
                        type="date"
                        className="ui-form__control"
                        value={f.conditionFrom || ''}
                        onChange={(e) => setForm({ ...f, conditionFrom: e.target.value })}
                      />
                    </div>
                    <div className="ui-form__group">
                      <label className="ui-form__label" htmlFor="achievement-condition-to">
                        {t('admin.achievements.condition_to')}
                      </label>
                      <input
                        id="achievement-condition-to"
                        type="date"
                        className="ui-form__control"
                        value={f.conditionTo || ''}
                        onChange={(e) => setForm({ ...f, conditionTo: e.target.value })}
                      />
                      <div className="ui-form__hint">
                        {t(f.conditionType === 'visited_between'
                          ? 'admin.achievements.condition_visited_hint'
                          : 'admin.achievements.condition_registered_hint')}
                      </div>
                    </div>
                  </>
                )}
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-mode">
                    {t('admin.achievements.mode')}
                  </label>
                  <CustomSelect
                    id="achievement-mode"
                    value={f.mode}
                    onChange={(next) => set('mode')(next)}
                    ariaLabel={t('admin.achievements.mode')}
                    options={[
                      { value: 'single', label: t('admin.achievements.mode_single') },
                      { value: 'levels', label: t('admin.achievements.mode_levels') },
                    ]}
                  />
                  <div className="ui-form__hint">{t('admin.achievements.mode_hint')}</div>
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category">
                    {t('admin.achievements.category')}
                  </label>
                  <CustomSelect
                    id="achievement-category"
                    value={f.categoryId || ''}
                    onChange={(next) => set('categoryId')(next)}
                    ariaLabel={t('admin.achievements.category')}
                    options={[
                      { value: '', label: t('admin.achievements.category_none') },
                      ...categories.map((c) => ({
                        value: c.id,
                        label: localized(c.title) || c.slug || c.id,
                      })),
                    ]}
                  />
                </div>
              </div>
              {langSpoilers(f, set, 'achievement', true)}
              {imageField(
                'achievement',
                f.imageUrl,
                (url) => setForm((prev) => ({ ...(prev || {}), imageUrl: url })),
                () => setForm({ ...f, imageUrl: '' }),
              )}
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="achievement-icon">
                  {t('admin.economy_settings.field_icon')}
                </label>
                <input id="achievement-icon" className="ui-form__control" value={f.icon} onChange={set('icon')} />
                <div className="ui-form__hint">{t('admin.achievements.field_icon_hint')}</div>
              </div>
              <div className="ui-form__group">
                <span className="ui-form__label">{t('admin.economy_settings.award_preview')}</span>
                <div className="economy-admin__award-preview-card">
                  <AwardCard
                    title={(lang === 'en' ? f.titleEn : f.titleRu) || f.titleRu || f.titleEn || '—'}
                    imageUrl={f.imageUrl || ''}
                    icon={f.icon || ''}
                    shortText={(lang === 'en' ? f.shortEn : f.shortRu) || f.shortRu || f.shortEn || ''}
                  />
                </div>
              </div>
              {f.mode === 'single' ? (
                <>
                  {booleanCondition ? (
                    <p className="ui-form__hint">{t('admin.achievements.threshold_boolean_hint')}</p>
                  ) : (
                    <div className="ui-form__group">
                      <label className="ui-form__label" htmlFor="achievement-threshold">
                        {t('admin.achievements.threshold')}
                      </label>
                      <input
                        id="achievement-threshold"
                        className="ui-form__control"
                        type="number"
                        min="1"
                        step="1"
                        value={f.threshold}
                        onChange={set('threshold')}
                        required
                      />
                      <div className="ui-form__hint">{t('admin.achievements.threshold_hint')}</div>
                    </div>
                  )}
                  <h4 className="ui-subtitle economy-admin__section-title">
                    {t('admin.achievements.payload')}
                  </h4>
                  <div className="ui-form__hint">{t('admin.achievements.payload_hint')}</div>
                  {payloadFields('achievement', f, set)}
                </>
              ) : (
                <>
                  <h4 className="ui-subtitle economy-admin__section-title">
                    {t('admin.achievements.levels')}
                  </h4>
                  <div className="ui-form__hint">{t('admin.achievements.levels_hint')}</div>
                  {f.levels.map((level, index) => (
                    <section className="economy-admin__award-level ui-form" key={index}>
                      <div className="ui-actions economy-admin__row">
                        <span className="ui-subtitle">
                          {t('admin.achievements.level_number', { level: index + 1 })}
                        </span>
                        <button
                          type="button"
                          className="ui-btn ui-btn--secondary ui-btn--sm"
                          disabled={f.levels.length <= 1}
                          onClick={() => setForm({
                            ...f,
                            levels: f.levels.filter((_, i) => i !== index),
                          })}
                        >
                          <Trash2 size={16} aria-hidden="true" /> {t('admin.achievements.level_remove')}
                        </button>
                      </div>
                      <div className="ui-form__group">
                        <label className="ui-form__label" htmlFor={`achievement-level-${index}-threshold`}>
                          {t('admin.achievements.threshold')}
                        </label>
                        <input
                          id={`achievement-level-${index}-threshold`}
                          className="ui-form__control"
                          type="number"
                          min="1"
                          step="1"
                          value={level.threshold}
                          onChange={setLevel(index, 'threshold')}
                          required
                        />
                      </div>
                      {langSpoilers(level, (key) => setLevel(index, key), `achievement-level-${index}`, false)}
                      {imageField(
                        `achievement-level-${index}`,
                        level.imageUrl,
                        (url) => setForm((prev) => ({
                          ...(prev || {}),
                          levels: (prev?.levels || []).map((lv, i) => (
                            i === index ? { ...lv, imageUrl: url } : lv
                          )),
                        })),
                        () => setLevel(index, 'imageUrl')(''),
                      )}
                      <div className="ui-form__group">
                        <label className="ui-form__label" htmlFor={`achievement-level-${index}-icon`}>
                          {t('admin.achievements.level_icon')}
                        </label>
                        <input
                          id={`achievement-level-${index}-icon`}
                          className="ui-form__control"
                          value={level.icon}
                          onChange={setLevel(index, 'icon')}
                        />
                      </div>
                      {payloadFields(
                        `achievement-level-${index}`,
                        level,
                        (key) => setLevel(index, key),
                      )}
                    </section>
                  ))}
                  <div className="ui-actions">
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={() => setForm({ ...f, levels: [...f.levels, emptyAchievementLevel()] })}
                    >
                      <Plus size={16} aria-hidden="true" /> {t('admin.achievements.level_add')}
                    </button>
                  </div>
                  <div className="ui-form__hint">{t('admin.achievements.payload_hint')}</div>
                </>
              )}
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="achievement-sort-order">
                  {t('admin.achievements.sort_order')}
                </label>
                <input
                  id="achievement-sort-order"
                  className="ui-form__control"
                  type="number"
                  step="1"
                  value={f.sortOrder}
                  onChange={set('sortOrder')}
                />
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">
                  {t(f.id ? 'common.save' : 'common.create')}
                </button>
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  onClick={() => { clearDraft(f); setForm(null); setView('list'); }}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          </div>
        </div>
      </>
    );
  }

  // ── Categories (own view, not a form stacked under the list) ─────────
  if (view === 'categories') {
    const c = categoryForm;
    return (
      <>
        {header(backButton(() => { setCategoryForm(null); setView('list'); }))}
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            <div className="ui-actions economy-admin__row">
              <h4 className="ui-subtitle">{t('admin.achievements.categories_title')}</h4>
              {canManage && !c && (
                <button
                  type="button"
                  className="ui-btn ui-btn--primary ui-btn--sm"
                  onClick={() => setCategoryForm({
                    id: '', slug: '', slugTouched: false, titleEn: '', titleRu: '', sortOrder: 0,
                  })}
                >
                  <Plus size={16} aria-hidden="true" /> {t('admin.achievements.category_create')}
                </button>
              )}
            </div>
            {categories.length === 0 && !c ? (
              <p className="ui-muted">{t('admin.achievements.categories_empty')}</p>
            ) : (
              <ul className="ui-stack economy-admin__list">
                {categories.map((category) => (
                  <li key={category.id} className="ui-actions economy-admin__row">
                    <span>
                      {localized(category.title) || category.slug}
                      {` · ${category.slug}`}
                      {` · ${defs.filter((d) => d.category_id === category.id).length}`}
                    </span>
                    {canManage && (
                      <>
                        <TooltipTrigger content={t('common.edit')}>
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--icon"
                            aria-label={t('common.edit')}
                            onClick={() => setCategoryForm({
                              id: category.id,
                              slug: category.slug || '',
                              slugTouched: true,
                              titleEn: category.title?.en || '',
                              titleRu: category.title?.ru || '',
                              sortOrder: category.sort_order ?? 0,
                            })}
                          >
                            <Pencil size={16} aria-hidden="true" />
                          </button>
                        </TooltipTrigger>
                        <TooltipTrigger content={t('common.delete')}>
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--danger"
                            aria-label={t('common.delete')}
                            onClick={() => setDeleteCategory(category)}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </TooltipTrigger>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canManage && c && (
              <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitCategory(); }}>
                <h4 className="ui-subtitle economy-admin__section-title">
                  {t(c.id ? 'admin.achievements.category_edit' : 'admin.achievements.category_create')}
                </h4>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category-title-ru">
                    {t('admin.economy_settings.field_title_ru')}
                  </label>
                  <input
                    id="achievement-category-title-ru"
                    className="ui-form__control"
                    value={c.titleRu}
                    onChange={(e) => setCategoryForm({ ...c, titleRu: e.target.value })}
                    required
                  />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category-title-en">
                    {t('admin.economy_settings.field_title_en')}
                  </label>
                  <input
                    id="achievement-category-title-en"
                    className="ui-form__control"
                    value={c.titleEn}
                    onChange={(e) => setCategoryForm({
                      ...c,
                      titleEn: e.target.value,
                      slug: c.slugTouched ? c.slug : slugify(e.target.value),
                    })}
                  />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category-slug">
                    {t('admin.achievements.category_slug')}
                  </label>
                  <input
                    id="achievement-category-slug"
                    className="ui-form__control"
                    value={c.slug}
                    onChange={(e) => setCategoryForm({ ...c, slug: e.target.value, slugTouched: true })}
                    required
                  />
                  <div className="ui-form__hint">{t('admin.achievements.category_slug_hint')}</div>
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category-sort-order">
                    {t('admin.achievements.sort_order')}
                  </label>
                  <input
                    id="achievement-category-sort-order"
                    className="ui-form__control"
                    type="number"
                    step="1"
                    value={c.sortOrder}
                    onChange={(e) => setCategoryForm({ ...c, sortOrder: e.target.value })}
                  />
                </div>
                <div className="ui-actions">
                  <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">
                    {t(c.id ? 'common.save' : 'common.create')}
                  </button>
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--sm"
                    onClick={() => setCategoryForm(null)}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
        <ConfirmModal
          show={Boolean(deleteCategory)}
          onHide={() => setDeleteCategory(null)}
          onConfirm={confirmDeleteCategory}
          title={t('common.delete')}
          message={deleteCategory ? t('admin.achievements.category_delete_confirm', {
            category: localized(deleteCategory.title) || deleteCategory.slug,
            count: defs.filter((d) => d.category_id === deleteCategory.id).length,
          }) : ''}
          confirmText={t('common.delete')}
        />
      </>
    );
  }

  // ── The list: cards with toggle + Grant, like awards ─────────────────
  return (
    <>
      {header(
        canManage ? (
          <div className="ui-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setView('categories')}
            >
              {t('admin.achievements.categories_title')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={() => { setForm(openFormWithDraft(emptyAchievementForm())); setView('form'); }}
            >
              <Plus size={16} aria-hidden="true" /> {t('admin.achievements.create')}
            </button>
          </div>
        ) : null,
      )}
      {defs.length === 0 ? (
        <p className="ui-muted">{t('admin.achievements.empty')}</p>
      ) : (
        <ul className="economy-admin__award-grid">
          {defs.map((d) => (
            <li
              key={d.id}
              data-achievement-def-row=""
              className={`ui-card economy-admin__award-card${d.enabled ? '' : ' economy-admin__award-card--inactive'}`}
            >
              <div className="ui-card__body ui-form economy-admin__award-body">
                {d.image_url && (
                  <div className="economy-admin__award-cover">
                    <img className="economy-admin__award-image" src={resolveAvatarUrl(d.image_url)} alt="" />
                  </div>
                )}
                <div className="ui-actions economy-admin__row">
                  <h5 className="economy-admin__award-name">
                    {!d.image_url && d.icon ? `${d.icon} ` : ''}
                    {localized(d.title) || d.id}
                  </h5>
                  {canManage && (
                    <label className="ui-switch" htmlFor={`achievement-enabled-${d.id}`}>
                      <input
                        type="checkbox"
                        id={`achievement-enabled-${d.id}`}
                        className="ui-switch__input"
                        checked={Boolean(d.enabled)}
                        disabled={toggleBusy === d.id}
                        onChange={(e) => toggleEnabled(d, e.target.checked)}
                      />
                      {t('admin.economy_settings.enabled_label')}
                    </label>
                  )}
                </div>
                <span className="ui-muted">{conditionSummary(d)}</span>
                {(d.secret || d.mode === 'levels' || !d.enabled || d.category_id) && (
                  <div className="ui-actions">
                    {d.secret && (
                      <span className="ui-badge ui-badge--inline ui-badge--muted">
                        {t('admin.achievements.secret')}
                      </span>
                    )}
                    {d.mode === 'levels' && (
                      <span className="ui-badge ui-badge--inline ui-badge--muted">
                        {`${t('admin.achievements.mode_levels')} (${(d.levels || []).length})`}
                      </span>
                    )}
                    {d.category_id && categoryName(d.category_id) && (
                      <span className="ui-badge ui-badge--inline ui-badge--muted">
                        {categoryName(d.category_id)}
                      </span>
                    )}
                    {!d.enabled && (
                      <span className="ui-badge ui-badge--inline ui-badge--muted">
                        {t('admin.economy_settings.state_disabled')}
                      </span>
                    )}
                  </div>
                )}
                <div className="ui-actions economy-admin__award-actions">
                  {canGrant && (
                    <button
                      type="button"
                      className="ui-btn ui-btn--primary"
                      onClick={() => openGrant(d)}
                    >
                      {t('admin.achievements.grant_btn')}
                    </button>
                  )}
                  {canManage && (
                    <TooltipTrigger content={t('common.edit')}>
                      <button
                        type="button"
                        className="ui-btn ui-btn--ghost ui-btn--icon"
                        aria-label={t('common.edit')}
                        onClick={() => openEdit(d)}
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                  )}
                  <TooltipTrigger content={t('admin.achievements.holders_btn')}>
                    <button
                      type="button"
                      className="ui-btn ui-btn--ghost ui-btn--icon"
                      aria-label={t('admin.achievements.holders_btn')}
                      onClick={() => openHolders(d)}
                    >
                      <Eye size={16} aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  {canManage && canGrant && (
                    <TooltipTrigger content={t('admin.achievements.convert_to_award')}>
                      <button
                        type="button"
                        className="ui-btn ui-btn--ghost ui-btn--icon"
                        aria-label={t('admin.achievements.convert_to_award')}
                        onClick={() => setConvertDef(d)}
                      >
                        <ArrowRightLeft size={16} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                  )}
                  {canManage && (
                    <TooltipTrigger content={t('common.delete')}>
                      <button
                        type="button"
                        className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--danger economy-admin__award-delete"
                        aria-label={t('common.delete')}
                        onClick={() => openDelete(d)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ForumModal
        show={Boolean(holders)}
        onHide={() => setHolders(null)}
        backdrop="static"
        size="lg"
        title={holders
          ? `${t('admin.achievements.holders_title')}: ${localized(holders.def.title) || holders.def.id}`
          : ''}
      >
        {holders?.loading ? (
          <p className="ui-muted">{t('common.loading')}</p>
        ) : (
          <div className="ui-stack ui-stack--md">
            {!achievementsToggle.enabled && canGrant && (
              <p className="ui-notice ui-notice--warning">{t('admin.achievements.grant_disabled_system')}</p>
            )}
            {!holders?.items?.length ? (
              <p className="ui-muted">{t('admin.achievements.holders_empty')}</p>
            ) : holderLevelGroups.length > 0 ? (
              <AwardLevelGroups
                groups={holderLevelGroups}
                renderItem={renderHolder}
                listClassName="economy-admin__holders"
              />
            ) : (
              <ul className="ui-stack ui-stack--cards economy-admin__holders">
                {holders.items.map(renderHolder)}
              </ul>
            )}
          </div>
        )}
      </ForumModal>
      <ConfirmModal
        show={Boolean(revokeHolder)}
        onHide={() => setRevokeHolder(null)}
        onConfirm={() => revokeFromHolder(revokeHolder)}
        title={t('admin.achievements.revoke_btn')}
        message={revokeHolder && holders ? t('admin.achievements.revoke_confirm', {
          nick: revokeHolder.nickname || revokeHolder.user_id,
          achievement: localized(holders.def.title) || holders.def.id,
        }) : ''}
        confirmText={t('admin.achievements.revoke_btn')}
      />
      <ConfirmModal
        show={Boolean(deleteDef)}
        onHide={() => setDeleteDef(null)}
        onConfirm={confirmDelete}
        title={t('common.delete')}
        message={deleteDef ? t(
          deleteDef.count === null
            ? 'admin.achievements.delete_confirm'
            : 'admin.achievements.delete_confirm_count',
          {
            achievement: localized(deleteDef.def.title) || deleteDef.def.id,
            count: deleteDef.count ?? 0,
          },
        ) : ''}
        confirmText={t('common.delete')}
      />
      <ConfirmModal
        show={Boolean(convertDef)}
        onHide={() => setConvertDef(null)}
        onConfirm={confirmConvert}
        title={t('admin.achievements.convert_to_award')}
        message={convertDef ? t('admin.achievements.convert_to_award_confirm', {
          title: localized(convertDef.title) || convertDef.id,
        }) : ''}
        confirmText={t('admin.achievements.convert_to_award')}
      />
    </>
  );
};

export default AchievementsSection;
