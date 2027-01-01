import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, Award, Eye, Pencil, Plus, Trash2 } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import {
  fetchAdminAwardDefs,
  createAwardDef,
  updateAwardDef,
  adminGrantAward,
  adminRevokeAward,
  fetchAwardHolders,
  deleteAwardDef,
} from '../../../api/economy';
import { CustomSelect } from '../../common/CustomSelect';
import AwardCard from '../../profile/preview/AwardCard';
import ForumModal from '../../common/ForumModal';
import ConfirmModal from '../../common/ConfirmModal';
import HtmlContent from '../../common/HtmlContent';
import AwardLevelGroups from '../../common/AwardLevelStats';
import UserMultiSelect from '../../common/UserMultiSelect';
import ForumPagination from '../../common/ForumPagination';
import AdminUsersFilterBar from '../AdminUsersFilterBar';
import { EMPTY_ADMIN_USERS_FILTERS, adminUsersFilterParams } from '../adminUsersFilters';
import { fetchAdminUsers } from '../../../api/admin';
import { useAuth } from '../../../contexts/AuthProvider';
import { TooltipTrigger } from '../../common/Tooltip';
import { uploadAsset } from '../../../api/assets';
import { sendApi } from '../../../api/pocketbase';
import { resolveAvatarUrl } from '../../../utils/identity';
import { awardModeOf, awardBody, awardToggle } from './awardForm';
import { convertAwardToAchievement } from '../../../api/achievements';
import {
  ACHIEVEMENT_CONDITIONS, TARGET_CONDITIONS, BOOLEAN_CONDITIONS, RANGE_CONDITIONS,
} from './achievementForm';
import AdminTabHeader from '../AdminTabHeader';
import {
  makeLocalized,
  useSystemToggle,
} from './shared';

/**
 * RewardsSection — the Rewards section of the Gamification group:
 * award definitions and the grant/holders flows. Rewards are AWARDS
 * only; item inventory is its own system and section
 * (InventorySection, enableInventory). The rewards master toggle
 * lives in forum Settings -> Features like the other systems; the
 * section stays visible with the toggle OFF so awards can be
 * configured before enabling, and rewards work fully without the
 * economy and without the inventory.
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
    shortEn: d.short_text?.en || rung1.short_text?.en || '',
    shortRu: d.short_text?.ru || rung1.short_text?.ru || '',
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
        shortEn: lv.short_text?.en || '',
        shortRu: lv.short_text?.ru || '',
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

const RewardsSection = () => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { roles } = useAuth();
  const localized = makeLocalized(lang);
  const rewardsToggle = useSystemToggle('enableRewards');

  const [awardDefs, setAwardDefs] = useState([]);
  // Awards flow like DesignsTab: the list is the surface, "New award" and
  // Edit open the definition form INSTEAD of the list (Back returns), and
  // Grant opens the grant form for that one award. Nothing is stacked.
  const [awardForm, setAwardForm] = useState(null);
  const [awardGrant, setAwardGrant] = useState(null); // { def, users: [], reason: '' }
  // Grant recipient picker (owner, 2026-12-31): the single field is
  // the default; the list mode is the whole member list with
  // checkboxes and the shared sort/filter axes. Selection persists
  // across pages; one-time awards disable current holders.
  const [grantMode, setGrantMode] = useState('single');
  const [grantSelected, setGrantSelected] = useState(() => new Set());
  const [grantSearch, setGrantSearch] = useState('');
  const [grantFilters, setGrantFilters] = useState(EMPTY_ADMIN_USERS_FILTERS);
  const [grantPage, setGrantPage] = useState(1);
  const [grantRows, setGrantRows] = useState([]);
  const [grantTotalPages, setGrantTotalPages] = useState(1);
  const [grantLoading, setGrantLoading] = useState(false);
  const [grantHolderIds, setGrantHolderIds] = useState(() => new Set());
  const [grantBusy, setGrantBusy] = useState(false);
  const [awardImageUploading, setAwardImageUploading] = useState(false);
  const [awardToggleBusy, setAwardToggleBusy] = useState(null);
  const [awardHolders, setAwardHolders] = useState(null); // { def, items, levelStats, holdersCount, percent, loading }
  const [revokeHolder, setRevokeHolder] = useState(null); // holder pending revoke confirm
  const [deleteDef, setDeleteDef] = useState(null); // def pending delete confirm
  const [convertAward, setConvertAward] = useState(null); // { def, conditionType, from, to, threshold, thresholds }

  useEffect(() => {
    if (!awardForm) return;
    try {
      localStorage.setItem(awardDraftKey(awardForm), JSON.stringify(awardForm));
    } catch { /* private mode / quota: draft is best-effort */ }
  }, [awardForm]);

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
    const payload = awardBody(awardForm);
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

  const openAwardGrant = (def) => {
    setGrantMode('single');
    setGrantSelected(new Set());
    setGrantSearch('');
    setGrantFilters(EMPTY_ADMIN_USERS_FILTERS);
    setGrantPage(1);
    setGrantRows([]);
    setGrantHolderIds(new Set());
    setAwardGrant({ def, users: [], reason: '', level: 1 });
  };

  // List mode reads one server page through the shared staff list;
  // the holders read marks who already holds a one-time award so
  // their checkbox starts disabled (the server conflicts regardless).
  useEffect(() => {
    if (!awardGrant || grantMode !== 'list') return undefined;
    let alive = true;
    setGrantLoading(true);
    const timer = setTimeout(() => {
      Promise.all([
        fetchAdminUsers({
          page: grantPage,
          // Ten tall cards a page (owner, 2026-12-31): at the admin
          // tab's 30 the picker was one endless column and the
          // pagination never appeared on a small forum. Selection
          // is a Set outside the page, so checks survive paging
          // exactly like the users tab.
          perPage: 10,
          search: grantSearch,
          filters: adminUsersFilterParams(grantFilters),
        }),
        fetchAwardHolders(awardGrant.def.id).catch(() => null),
      ])
        .then(([res, holders]) => {
          if (!alive) return;
          setGrantRows(res?.items || []);
          setGrantTotalPages(Math.max(1, res?.totalPages ?? 1));
          setGrantHolderIds(new Set((holders?.items || []).map((h) => h.user_id).filter(Boolean)));
        })
        .catch((err) => {
          if (alive) showToast(err?.message || t('admin.users.error_load'), 'danger');
        })
        .finally(() => { if (alive) setGrantLoading(false); });
    }, 300);
    return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awardGrant?.def?.id, grantMode, grantPage, grantSearch, grantFilters]);

  const submitAwardGrant = async () => {
    const g = awardGrant;
    if (!g?.def?.id || grantBusy) return;
    const recipientIds = grantMode === 'list'
      ? [...grantSelected]
      : (g.users?.[0]?.id ? [g.users[0].id] : []);
    if (recipientIds.length === 0) return;
    setGrantBusy(true);
    let succeeded = 0;
    const failedIds = [];
    for (const userId of recipientIds) {
      try {
        // Sequential on purpose: each grant is its own command with
        // its own notification and journal entry, and a conflict for
        // one recipient must not roll back the rest.
        await adminGrantAward({ userId, awardDefId: g.def.id, reason: g.reason.trim(), level: g.level || 0 });
        succeeded += 1;
      } catch {
        failedIds.push(userId);
      }
    }
    setGrantBusy(false);
    if (failedIds.length === 0) {
      showToast(
        recipientIds.length > 1
          ? t('economy.award_granted_many', { count: succeeded })
          : t('economy.award_granted'),
        'success',
      );
      setAwardGrant(null);
      return;
    }
    showToast(t('economy.award_granted_partial', { succeeded, failed: failedIds.length }), 'danger');
    // Keep only the failures selected; the refreshed holder set
    // disables the ones who just received a one-time award.
    setGrantSelected(new Set(failedIds));
    fetchAwardHolders(g.def.id)
      .then((holders) => setGrantHolderIds(
        new Set((holders?.items || []).map((h) => h.user_id).filter(Boolean)),
      ))
      .catch(() => {});
  };


  // Holders modal (owner, 2026-12-29): who has this award, with revoke
  // per holder — revoke does not belong in the grant form.
  const openAwardHolders = async (def) => {
    setAwardHolders({ def, items: [], levelStats: [], loading: true });
    try {
      const res = await fetchAwardHolders(def.id);
      setAwardHolders({
        def,
        items: res?.items || [],
        levelStats: res?.level_stats || [],
        holdersCount: res?.holders_count,
        membersTotal: res?.members_total,
        percent: res?.percent,
        loading: false,
      });
    } catch (err) {
      setAwardHolders({ def, items: [], levelStats: [], loading: false });
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  // Leveled award holders grouped by level (owner, 2026-12-30): level
  // chip + that level's own stats, holders under it, empty levels
  // hidden, no overall total. Stats come from the server's
  // level_stats (distinct members at their highest level); grant
  // rows list under their own level so revoke stays per row.
  const awardHolderLevelGroups = (() => {
    const stats = awardHolders?.levelStats || [];
    if (stats.length === 0) return [];
    const items = awardHolders?.items || [];
    const groups = stats
      .filter((row) => row.count > 0)
      .map((row) => ({
        level: row.level,
        count: row.count,
        percent: row.percent,
        items: items.filter((h) => Math.max(1, h.level || 1) === row.level),
      }))
      .filter((group) => group.items.length > 0);
    const grouped = new Set(groups.flatMap((g) => g.items.map((h) => h.id)));
    const orphans = items.filter((h) => !grouped.has(h.id));
    [...new Set(orphans.map((h) => Math.max(1, h.level || 1)))]
      .sort((a, b) => a - b)
      .forEach((level) => {
        const levelItems = orphans.filter((h) => Math.max(1, h.level || 1) === level);
        groups.push({
          level,
          items: levelItems,
          count: levelItems.length,
          percent: awardHolders?.membersTotal > 0
            ? (levelItems.length * 100) / awardHolders.membersTotal
            : 0,
        });
      });
    return groups.sort((a, b) => a.level - b.level);
  })();

  const renderAwardHolder = (holder) => (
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
          {awardHolders?.def?.repeatable && holder.level > 1
            ? ` · ${t('economy.awards_level', { level: holder.level })}`
            : ''}
        </span>
        <span className="ui-muted">
          {holder.created ? new Date(holder.created).toLocaleDateString(lang) : ''}
        </span>
        {holder.reason && <HtmlContent html={holder.reason} />}
      </div>
      <button
        type="button"
        className="ui-btn ui-btn--secondary ui-btn--sm"
        onClick={() => setRevokeHolder(holder)}
      >
        {t('admin.economy_settings.award_revoke_btn')}
      </button>
    </li>
  );

  const revokeFromHolder = async (holder) => {
    const def = awardHolders?.def;
    if (!def || !holder?.user_id) return;
    try {
      await adminRevokeAward({ userId: holder.user_id, awardDefId: def.id, reason: '' });
      showToast(t('admin.economy_settings.award_revoked'), 'success');
      openAwardHolders(def);
    } catch (err) {
      showToast(err?.message || t('economy.award_revoke_error'), 'danger');
    }
  };

  const confirmDeleteDef = async () => {
    if (!deleteDef) return;
    try {
      await deleteAwardDef(deleteDef.id);
      showToast(t('admin.economy_settings.award_deleted'), 'success');
      setAwardDefs((prev) => prev.filter((row) => row.id !== deleteDef.id));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  // Apply the server snapshot so the card also picks up concurrent edits.
  const toggleAwardEnabled = async (d, next) => {
    if (awardToggleBusy) return;
    setAwardToggleBusy(d.id);
    try {
      const { award_def: saved } = await updateAwardDef(awardToggle(d, next));
      setAwardDefs((prev) => prev.map((row) => (row.id === d.id ? saved : row)));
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

  useEffect(() => { loadAwardDefs(); }, [loadAwardDefs]);

  const offInfo = rewardsToggle.enabled ? null : t('admin.gamification.rewards_disabled_tooltip');

  return renderAwards();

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

    // ── Convert award to achievement (owner, 2026-12-31) ───────────────
    // Holders transfer as unlocks and the award is deleted, so an
    // event badge made automatic never duplicates. Target conditions
    // (post in topic/category) are set afterwards in the achievements
    // section; the converted definition starts disabled.
    if (convertAward) {
      const c = convertAward;
      const range = RANGE_CONDITIONS.includes(c.conditionType);
      const boolean = BOOLEAN_CONDITIONS.includes(c.conditionType);
      const submitConvert = async () => {
        try {
          const res = await convertAwardToAchievement({
            award_def_id: c.def.id,
            condition_type: c.conditionType,
            condition_from: range ? c.from : '',
            condition_to: range ? c.to : '',
            threshold: boolean ? 1 : Number(c.threshold) || 0,
            thresholds: c.def.leveled
              ? c.thresholds.split(',').map((v) => Number(v.trim()) || 0)
              : [],
          });
          showToast(t('admin.achievements.convert_done', { count: res?.holders_moved ?? 0 }), 'success');
          setConvertAward(null);
          loadAwardDefs();
        } catch (err) {
          showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
        }
      };
      return (
        <>
          {header(backButton(() => setConvertAward(null)))}
          <div className="ui-card">
            <div className="ui-card__body ui-form">
              <h4 className="ui-subtitle">
                {t('admin.achievements.convert_title', { title: localized(c.def.title) || c.def.id })}
              </h4>
              <p className="ui-form__hint">{t('admin.achievements.convert_hint')}</p>
              <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitConvert(); }}>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="convert-condition">
                    {t('admin.achievements.condition')}
                  </label>
                  <CustomSelect
                    id="convert-condition"
                    value={c.conditionType}
                    onChange={(next) => setConvertAward({ ...c, conditionType: next })}
                    ariaLabel={t('admin.achievements.condition')}
                    options={ACHIEVEMENT_CONDITIONS
                      .filter((type) => !TARGET_CONDITIONS.includes(type))
                      .map((type) => ({
                        value: type,
                        label: t(`admin.achievements.condition_${type}`),
                      }))}
                  />
                </div>
                {range && (
                  <>
                    <div className="ui-form__group">
                      <label className="ui-form__label" htmlFor="convert-from">
                        {t('admin.achievements.condition_from')}
                      </label>
                      <input
                        id="convert-from"
                        type="date"
                        className="ui-form__control"
                        value={c.from}
                        onChange={(e) => setConvertAward({ ...c, from: e.target.value })}
                      />
                    </div>
                    <div className="ui-form__group">
                      <label className="ui-form__label" htmlFor="convert-to">
                        {t('admin.achievements.condition_to')}
                      </label>
                      <input
                        id="convert-to"
                        type="date"
                        className="ui-form__control"
                        value={c.to}
                        onChange={(e) => setConvertAward({ ...c, to: e.target.value })}
                      />
                      <div className="ui-form__hint">
                        {t(c.conditionType === 'visited_between'
                          ? 'admin.achievements.condition_visited_hint'
                          : 'admin.achievements.condition_registered_hint')}
                      </div>
                    </div>
                  </>
                )}
                {!range && !boolean && !c.def.leveled && (
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="convert-threshold">
                      {t('admin.achievements.threshold')}
                    </label>
                    <input
                      id="convert-threshold"
                      type="number"
                      min="1"
                      className="ui-form__control"
                      value={c.threshold}
                      onChange={(e) => setConvertAward({ ...c, threshold: e.target.value })}
                    />
                  </div>
                )}
                {c.def.leveled && (
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="convert-thresholds">
                      {t('admin.achievements.convert_thresholds')}
                    </label>
                    <input
                      id="convert-thresholds"
                      type="text"
                      className="ui-form__control"
                      value={c.thresholds}
                      onChange={(e) => setConvertAward({ ...c, thresholds: e.target.value })}
                    />
                    <div className="ui-form__hint">{t('admin.achievements.convert_thresholds_hint')}</div>
                  </div>
                )}
                <div className="ui-actions">
                  <button type="submit" className="ui-btn ui-btn--primary">
                    {t('admin.achievements.convert_from_award')}
                  </button>
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary"
                    onClick={() => setConvertAward(null)}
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

    // ── Grant form for ONE award (opened from its card) ──────────────────
    if (awardGrant) {
      const g = awardGrant;
      const recipient = g.users?.[0];
      const grantReady = !grantBusy && (grantMode === 'list'
        ? grantSelected.size > 0
        : Boolean(recipient?.id));
      const oneTime = !g.def.repeatable && !g.def.leveled;
      const toggleGrantSelected = (userId) => {
        setGrantSelected((prev) => {
          const next = new Set(prev);
          if (next.has(userId)) next.delete(userId);
          else next.add(userId);
          return next;
        });
      };
      return (
        <>
          {header(backButton(() => setAwardGrant(null)))}
          <div className="ui-card">
            <div className="ui-card__body ui-form">
              <h4 className="ui-subtitle">
                {t('admin.economy_settings.award_grant_btn')}: {localized(g.def.title) || g.def.id}
              </h4>
              <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitAwardGrant(); }}>
                <div className="ui-actions">
                  <button
                    type="button"
                    className={`ui-btn ui-btn--sm ${grantMode === 'single' ? 'ui-btn--primary' : 'ui-btn--secondary'}`}
                    onClick={() => setGrantMode('single')}
                  >
                    {t('economy.award_grant_mode_single')}
                  </button>
                  <button
                    type="button"
                    className={`ui-btn ui-btn--sm ${grantMode === 'list' ? 'ui-btn--primary' : 'ui-btn--secondary'}`}
                    onClick={() => setGrantMode('list')}
                  >
                    {t('economy.award_grant_mode_list')}
                  </button>
                </div>
                {grantMode === 'single' ? (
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
                ) : (
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="award-grant-search">{t('economy.inventory_gift_to')}</label>
                    <input
                      id="award-grant-search"
                      type="text"
                      className="ui-form__control"
                      placeholder={t('common.search_placeholder')}
                      value={grantSearch}
                      onChange={(e) => { setGrantSearch(e.target.value); setGrantPage(1); }}
                    />
                    <AdminUsersFilterBar
                      value={grantFilters}
                      roles={roles}
                      idPrefix="award-grant-filter"
                      onChange={(next) => { setGrantFilters(next); setGrantPage(1); }}
                    />
                    <div className="ui-actions">
                      <span className="ui-muted">
                        {t('economy.award_grant_selected', { count: grantSelected.size })}
                      </span>
                      <button
                        type="button"
                        className="ui-btn ui-btn--secondary ui-btn--sm"
                        onClick={() => setGrantSelected((prev) => {
                          const next = new Set(prev);
                          grantRows.forEach((row) => {
                            if (!(oneTime && grantHolderIds.has(row.id))) next.add(row.id);
                          });
                          return next;
                        })}
                      >
                        {t('economy.award_grant_select_page')}
                      </button>
                      <button
                        type="button"
                        className="ui-btn ui-btn--secondary ui-btn--sm"
                        onClick={() => setGrantSelected(new Set())}
                      >
                        {t('economy.award_grant_clear_selection')}
                      </button>
                    </div>
                    {grantLoading && grantRows.length === 0 ? (
                      <p className="ui-muted">{t('common.loading')}</p>
                    ) : grantRows.length === 0 ? (
                      <p className="ui-muted">{t('admin.users.empty')}</p>
                    ) : (
                      <ul className="ui-stack ui-stack--cards economy-admin__holders">
                        {grantRows.map((row) => {
                          const alreadyGranted = oneTime && grantHolderIds.has(row.id);
                          return (
                            <li key={row.id} className="ui-card economy-admin__holder">
                              {/* Already holding a one-time award: no
                                  checkbox at all (owner, 2026-12-31),
                                  just the alignment spacer. */}
                              {alreadyGranted ? (
                                <span className="economy-admin__holder-check-spacer" aria-hidden="true" />
                              ) : (
                                <input
                                  id={`award-grant-member-${row.id}`}
                                  type="checkbox"
                                  className="ui-form__check"
                                  checked={grantSelected.has(row.id)}
                                  onChange={() => toggleGrantSelected(row.id)}
                                  aria-label={row.nickname || row.id}
                                />
                              )}
                              {row.avatar_url ? (
                                <img className="economy-admin__holder-avatar" src={resolveAvatarUrl(row.avatar_url)} alt="" />
                              ) : (
                                <span className="economy-admin__holder-avatar economy-admin__holder-avatar--empty" aria-hidden="true" />
                              )}
                              <div className="economy-admin__holder-main">
                                {alreadyGranted ? (
                                  <span className="economy-admin__holder-nick">
                                    {row.nickname || row.id}
                                    {` — ${t('economy.award_already_granted')}`}
                                  </span>
                                ) : (
                                  <label className="economy-admin__holder-nick" htmlFor={`award-grant-member-${row.id}`}>
                                    {row.nickname || row.id}
                                  </label>
                                )}
                                <span className="admin-users__meta-line">
                                  {t('admin.users.meta_line', {
                                    posts: row.post_count ?? 0,
                                    topics: row.topics_count ?? 0,
                                    reputation: row.reputation ?? 0,
                                    joined: row.created ? new Date(row.created).toLocaleDateString(lang) : '—',
                                    lastSeen: row.last_seen ? new Date(row.last_seen).toLocaleDateString(lang) : '—',
                                  })}
                                </span>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <ForumPagination
                      currentPage={grantPage}
                      totalPages={grantTotalPages}
                      onPageChange={setGrantPage}
                    />
                  </div>
                )}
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
                  <textarea id="award-grant-reason" className="ui-form__textarea" rows={4} placeholder={t('economy.award_reason_placeholder')} value={g.reason} onChange={(e) => setAwardGrant({ ...g, reason: e.target.value })} />
                  <p className="ui-form__hint">{t('admin.categories.desc_html_hint')}</p>
                </div>
                <div className="ui-actions">
                  <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm" disabled={!grantReady}>
                    {grantMode === 'list'
                      ? t('economy.award_grant_to_selected', { count: grantSelected.size })
                      : t('admin.economy_settings.award_grant_btn')}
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
                {/* Whole-award config first (owner, 2026-12-29): a tinted
                    fill, not a border frame — too many borders. */}
                <div className="economy-admin__award-config ui-form">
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
                {/* Languages as spoilers, Russian first and open — the
                    category-modal pattern (owner, 2026-12-29). */}
                {[
                  { code: 'ru', label: t('admin.categories.lang_ru'), open: true, titleKey: 'titleRu', descKey: 'descRu', shortKey: 'shortRu' },
                  { code: 'en', label: t('admin.categories.lang_en'), open: false, titleKey: 'titleEn', descKey: 'descEn', shortKey: 'shortEn' },
                ].map(({ code, label, open, titleKey, descKey, shortKey }) => (
                  <details key={code} className="admin-lang-spoiler" open={open}>
                    <summary className="admin-lang-spoiler__summary">{label}</summary>
                    <div className="admin-lang-spoiler__body ui-stack ui-stack--md">
                      <div className="ui-form__group">
                        <label className="ui-form__label" htmlFor={`award-title-${code}`}>{t('admin.categories.modal_title')}</label>
                        <input id={`award-title-${code}`} className="ui-form__control" value={f[titleKey] || ''} onChange={set(titleKey)} required={code === 'ru'} />
                      </div>
                      <div className="ui-form__group">
                        <label className="ui-form__label" htmlFor={`award-short-${code}`}>{t('admin.economy_settings.award_short_text')}</label>
                        <input id={`award-short-${code}`} className="ui-form__control" value={f[shortKey] || ''} onChange={set(shortKey)} />
                        <p className="ui-form__hint">{t('admin.economy_settings.award_short_text_hint')}</p>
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
                {/* Live preview: the same compact card as in the profile. */}
                <div className="ui-form__group">
                  <span className="ui-form__label">{t('admin.economy_settings.award_preview')}</span>
                  <div className="economy-admin__award-preview-card">
                    <AwardCard
                      title={(lang === 'en' ? f.titleEn : f.titleRu) || f.titleRu || f.titleEn || '—'}
                      imageUrl={f.imageUrl || ''}
                      shortText={(lang === 'en' ? f.shortEn : f.shortRu) || f.shortRu || f.shortEn || ''}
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
                        <section className="economy-admin__award-level ui-form" key={index}>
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
                          { code: 'ru', label: t('admin.categories.lang_ru'), open: true, titleKey: 'titleRu', descKey: 'descRu', shortKey: 'shortRu' },
                          { code: 'en', label: t('admin.categories.lang_en'), open: false, titleKey: 'titleEn', descKey: 'descEn', shortKey: 'shortEn' },
                        ].map(({ code, label, open, titleKey, descKey, shortKey }) => (
                          <details key={code} className="admin-lang-spoiler" open={open}>
                            <summary className="admin-lang-spoiler__summary">{label}</summary>
                            <div className="admin-lang-spoiler__body ui-stack ui-stack--md">
                              <div className="ui-form__group">
                                <label className="ui-form__label" htmlFor={`award-level-${index}-title-${code}`}>{t('admin.categories.modal_title')}</label>
                                <input id={`award-level-${index}-title-${code}`} className="ui-form__control" value={lv[titleKey] || ''} onChange={setLevel(titleKey)} />
                              </div>
                              <div className="ui-form__group">
                                <label className="ui-form__label" htmlFor={`award-level-${index}-short-${code}`}>{t('admin.economy_settings.award_short_text')}</label>
                                <input id={`award-level-${index}-short-${code}`} className="ui-form__control" value={lv[shortKey] || ''} onChange={setLevel(shortKey)} />
                                <p className="ui-form__hint">{t('admin.economy_settings.award_short_text_hint')}</p>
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
                        </section>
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
                  <li key={d.id} data-award-def-row="" className={`ui-card economy-admin__award-card${d.enabled ? '' : ' economy-admin__award-card--inactive'}`}>
                    <div className="ui-card__body ui-form economy-admin__award-body">
                      {d.image_url && (
                        <div className="economy-admin__award-cover">
                          <img className="economy-admin__award-image" src={resolveAvatarUrl(d.image_url)} alt="" />
                        </div>
                      )}
                      <div className="ui-actions economy-admin__row">
                        <h5 className="economy-admin__award-name">
                          {localized(d.title) || d.id}
                        </h5>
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
                      {(d.secret || d.leveled || d.repeatable || !d.enabled) && (
                        <div className="ui-actions">
                          {d.secret && <span className="ui-badge ui-badge--inline ui-badge--muted">{t('economy.awards_secret')}</span>}
                          {d.leveled
                            ? <span className="ui-badge ui-badge--inline ui-badge--muted">{t('economy.awards_leveled')}</span>
                            : d.repeatable && <span className="ui-badge ui-badge--inline ui-badge--muted">{t('economy.awards_repeatable')}</span>}
                          {!d.enabled && <span className="ui-badge ui-badge--inline ui-badge--muted">{t('admin.economy_settings.state_disabled')}</span>}
                        </div>
                      )}
                      <div className="ui-actions economy-admin__award-actions">
                        <button
                          type="button"
                          className="ui-btn ui-btn--primary"
                          onClick={() => openAwardGrant(d)}
                        >
                          {t('economy.awards_grant_btn')}
                        </button>
                        <TooltipTrigger content={t('common.edit')}>
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--icon"
                            aria-label={t('common.edit')}
                            onClick={() => setAwardForm(openAwardForm(awardFormFromDef(d)))}
                          >
                            <Pencil size={16} aria-hidden="true" />
                          </button>
                        </TooltipTrigger>
                        <TooltipTrigger content={t('admin.economy_settings.award_holders_btn')}>
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--icon"
                            aria-label={t('admin.economy_settings.award_holders_btn')}
                            onClick={() => openAwardHolders(d)}
                          >
                            <Eye size={16} aria-hidden="true" />
                          </button>
                        </TooltipTrigger>
                        <TooltipTrigger content={t('admin.achievements.convert_from_award')}>
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--icon"
                            aria-label={t('admin.achievements.convert_from_award')}
                            onClick={() => setConvertAward({
                              def: d, conditionType: 'visited_between', from: '', to: '', threshold: 1, thresholds: '',
                            })}
                          >
                            <ArrowRightLeft size={16} aria-hidden="true" />
                          </button>
                        </TooltipTrigger>
                        <TooltipTrigger content={t('common.delete')}>
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--danger economy-admin__award-delete"
                            aria-label={t('common.delete')}
                            onClick={() => setDeleteDef(d)}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </TooltipTrigger>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
        <ForumModal
          show={Boolean(awardHolders)}
          onHide={() => setAwardHolders(null)}
          backdrop="static"
          size="lg"
          title={awardHolders
            ? `${t('admin.economy_settings.award_holders_title')}: ${localized(awardHolders.def.title) || awardHolders.def.id}`
            : ''}
        >
          {awardHolders?.loading ? (
            <p className="ui-muted">{t('common.loading')}</p>
          ) : (
            <div className="ui-stack ui-stack--md">
              {!awardHolders?.items?.length ? (
                <p className="ui-muted">{t('admin.economy_settings.award_holders_empty')}</p>
              ) : awardHolderLevelGroups.length > 0 ? (
                <AwardLevelGroups
                  groups={awardHolderLevelGroups}
                  renderItem={renderAwardHolder}
                  listClassName="economy-admin__holders"
                />
              ) : (
                <ul className="ui-stack ui-stack--cards economy-admin__holders">
                  {awardHolders.items.map(renderAwardHolder)}
                </ul>
              )}
            </div>
          )}
        </ForumModal>
        <ConfirmModal
          show={Boolean(revokeHolder)}
          onHide={() => setRevokeHolder(null)}
          onConfirm={() => revokeFromHolder(revokeHolder)}
          title={t('admin.economy_settings.award_revoke_btn')}
          message={revokeHolder && awardHolders ? t('admin.economy_settings.award_revoke_confirm', {
            nick: revokeHolder.nickname || revokeHolder.user_id,
            award: localized(awardHolders.def.title) || awardHolders.def.id,
          }) : ''}
          confirmText={t('admin.economy_settings.award_revoke_btn')}
        />
        <ConfirmModal
          show={Boolean(deleteDef)}
          onHide={() => setDeleteDef(null)}
          onConfirm={confirmDeleteDef}
          title={t('common.delete')}
          message={deleteDef ? t('admin.economy_settings.award_delete_confirm', {
            award: localized(deleteDef.title) || deleteDef.id,
          }) : ''}
          confirmText={t('common.delete')}
        />
      </>
    );
  }
};

export default RewardsSection;
