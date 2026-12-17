import React, { useCallback, useEffect, useState } from 'react';
import {
  Award, Banknote, Download, Inbox, Package, Plus, RefreshCw, ScrollText, ShoppingBag, Zap,
} from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useAuth } from '../../contexts/AuthProvider';
import {
  fetchEconomySettings,
  updateEconomySettings,
  fetchLedger,
  fetchAdminGoods,
  createAdminGood,
  fetchAccrualRequests,
  respondToWidget,
  bulkWelcomePreview,
  bulkWelcomeGrant,
  reverseLedgerRow,
  fetchAdminItemDefs,
  createItemDef,
  updateItemDef,
  adminGrantItem,
  fetchRarityTiers,
  fetchAdminRules,
  createRule,
  updateRule,
  fetchRetroPreview,
  runRetroactive,
  fetchAdminAwardDefs,
  createAwardDef,
  updateAwardDef,
  adminGrantAward,
  adminRevokeAward,
} from '../../api/economy';
import ForumPagination from '../common/ForumPagination';
import { CustomSelect } from '../common/CustomSelect';
import { pbUrl, pb } from '../../api/pocketbase';
import AdminTabHeader from './AdminTabHeader';

/**
 * EconomyTab — the admin Economy section (§2): second level with the
 * third level inside (Currency / Shop / Items / Rules / Awards /
 * Requests / Journal). Phase 1 ships Currency + Journal; later phases
 * fill their sub-tabs. The section stays visible with the master toggle
 * OFF: it is how the module is configured before enabling.
 */
const EconomyTab = ({ subTab = 'currency' }) => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { hasPermission, PERMISSIONS } = useAuth();
  const canManage = hasPermission(PERMISSIONS.MANAGE_ECONOMY);
  const canViewLogs = hasPermission(PERMISSIONS.VIEW_ECONOMY_LOGS);

  // Bilingual admin-defined names follow the interface language, with the
  // other language as the fallback (never a hardcoded EN-first order).
  const localized = (obj) => obj?.[lang] || obj?.en || obj?.ru || '';
  const kindLabel = (kind) => ({
    profile_field: t('admin.economy_settings.kind_profile_field'),
    item: t('admin.economy_settings.kind_item'),
    award: t('admin.economy_settings.kind_award'),
    nickname_color: t('admin.economy_settings.kind_nickname_color'),
    mask_slot: t('admin.economy_settings.kind_mask_slot'),
    nickname_token: t('admin.economy_settings.kind_nickname_token'),
    status_style: t('admin.economy_settings.kind_status_style'),
  }[kind] || kind);
  const triggerLabel = (trigger) => ({
    post_created: t('admin.economy_settings.trigger_post_created'),
    topic_created: t('admin.economy_settings.trigger_topic_created'),
    topic_replies: t('admin.economy_settings.trigger_topic_replies'),
    post_count_milestone: t('admin.economy_settings.trigger_post_count_milestone'),
    game_post_milestone: t('admin.economy_settings.trigger_game_post_milestone'),
    account_age: t('admin.economy_settings.trigger_account_age'),
    daily_visit: t('admin.economy_settings.trigger_daily_visit'),
    streak_milestone: t('admin.economy_settings.trigger_streak_milestone'),
    post_in_topic: t('admin.economy_settings.trigger_post_in_topic'),
    first_post_of: t('admin.economy_settings.trigger_first_post_of'),
  }[trigger] || trigger);

  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [bulkPreview, setBulkPreview] = useState(null);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const [ledgerItems, setLedgerItems] = useState([]);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerTotalPages, setLedgerTotalPages] = useState(1);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [filters, setFilters] = useState({ user_id: '', type: '', status: '', source: '' });
  const [requests, setRequests] = useState([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [goods, setGoods] = useState([]);
  const [goodForm, setGoodForm] = useState(null);
  const [itemDefs, setItemDefs] = useState([]);
  const [itemForm, setItemForm] = useState(null);
  const [rarityTiers, setRarityTiers] = useState([]);
  const [grantItemForm, setGrantItemForm] = useState({ userId: '', itemDefId: '', quantity: 1 });
  const [rules, setRules] = useState([]);
  const [ruleForm, setRuleForm] = useState(null);
  const [retroByRule, setRetroByRule] = useState({});
  const [awardDefs, setAwardDefs] = useState([]);
  const [awardForm, setAwardForm] = useState(null);
  const [awardGrantForm, setAwardGrantForm] = useState({ userId: '', awardDefId: '', reason: '' });

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetchEconomySettings();
      const s = res?.settings || {};
      setForm({
        name_ru_one: s.names?.ru_one || '',
        name_ru_few: s.names?.ru_few || '',
        name_ru_many: s.names?.ru_many || '',
        name_en_one: s.names?.en_one || '',
        name_en_other: s.names?.en_other || '',
        symbol: s.symbol || '',
        icon_emoji: s.icon_emoji || '',
        icon_url: s.icon_url || '',
        icon_color: s.icon_color || '',
        show_in_posts: Boolean(s.show_in_posts),
        show_in_members: Boolean(s.show_in_members),
        show_in_navbar: Boolean(s.show_in_navbar),
        balance_visibility: s.balance_visibility || 'members',
        starting_balance: s.starting_balance ?? 0,
        max_transfer_amount: s.max_transfer_amount ?? 0,
        daily_transfer_limit: s.daily_transfer_limit ?? 0,
        enable_transfers: s.enable_transfers !== false,
        enable_shop: s.enable_shop !== false,
        enable_inventory: s.enable_inventory !== false,
        enable_automation: s.enable_automation !== false,
        enable_awards: s.enable_awards !== false,
        forum_timezone: s.forum_timezone || 'UTC',
      });
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { loadSettings(); }, [loadSettings]);

  const loadLedger = useCallback(async (page = ledgerPage) => {
    if (!canViewLogs) return;
    setLedgerLoading(true);
    setLedgerError('');
    try {
      const res = await fetchLedger({ page, limit: 50, ...filters });
      setLedgerItems(res?.items || []);
      setLedgerTotalPages(Math.max(1, res?.totalPages || 1));
    } catch (err) {
      setLedgerError(err?.message || t('admin.economy_settings.ledger_load_error'));
      setLedgerItems([]);
    } finally {
      setLedgerLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewLogs, filters]);

  const loadRequests = useCallback(async () => {
    setRequestsLoading(true);
    try {
      const res = await fetchAccrualRequests();
      setRequests(res?.items || []);
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.ledger_load_error'), 'danger');
    } finally {
      setRequestsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const decideRequest = async (widget, action) => {
    try {
      await respondToWidget({ widgetId: widget.id, action });
      showToast(t('economy.grant_success'), 'success');
      loadRequests();
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    }
  };

  const loadGoods = useCallback(async () => {
    try {
      const res = await fetchAdminGoods();
      setGoods(res?.items || []);
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitGood = async () => {
    if (!goodForm) return;
    try {
      await createAdminGood({
        title: { en: goodForm.titleEn, ru: goodForm.titleRu },
        description: { en: goodForm.descEn, ru: goodForm.descRu },
        price: Number(goodForm.price) || 0,
        stock: Number(goodForm.stock) || 0,
        unlimited_stock: Boolean(goodForm.unlimited),
        per_user_limit: Number(goodForm.limit) || 0,
        kind: goodForm.kind || 'profile_field',
        profile_field_key: goodForm.fieldKey,
        profile_field_value: goodForm.fieldValue,
        style_value: goodForm.styleValue,
        token_key: goodForm.tokenKey,
        sellback_price: Number(goodForm.sellback) || 0,
        enabled: goodForm.enabled !== false,
      });
      showToast(t('admin.economy_settings.toast_saved'), 'success');
      setGoodForm(null);
      loadGoods();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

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

  const loadRules = useCallback(async () => {
    try {
      const res = await fetchAdminRules();
      setRules(res?.items || []);
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitRule = async () => {
    if (!ruleForm) return;
    const payload = {
      title: { en: ruleForm.titleEn, ru: ruleForm.titleRu },
      trigger: ruleForm.trigger || 'post_created',
      conditions: { min_signs: Number(ruleForm.minSigns) || 0 },
      rewards: { currency_fixed: Number(ruleForm.reward) || 0 },
      cap_total_per_user: Number(ruleForm.cap) || 0,
      cap_per_day_per_user: Number(ruleForm.capPerDay) || 0,
      cooldown_hours: Number(ruleForm.cooldown) || 0,
      chance_bps: Number(ruleForm.chance) || 0,
      frequency_every: Number(ruleForm.frequency) || 0,
      once_per: ruleForm.oncePer || '',
      mode: ruleForm.mode || 'all',
      moderated: Boolean(ruleForm.moderated),
      enabled: ruleForm.enabled !== false,
      sort_order: Number(ruleForm.sortOrder) || 0,
    };
    try {
      if (ruleForm.id) {
        await updateRule({ id: ruleForm.id, ...payload });
      } else {
        await createRule(payload);
      }
      showToast(t('admin.economy_settings.toast_saved'), 'success');
      setRuleForm(null);
      loadRules();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  const previewRetro = async (ruleId) => {
    try {
      const res = await fetchRetroPreview(ruleId);
      setRetroByRule((prev) => ({ ...prev, [ruleId]: res }));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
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

  const runRetro = async (ruleId) => {
    try {
      const res = await runRetroactive(ruleId);
      showToast(
        t('admin.economy_settings.toast_saved'),
        'success',
      );
      setRetroByRule((prev) => ({ ...prev, [ruleId]: { ...res, emission: res?.emission ?? 0 } }));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  useEffect(() => {
    if (subTab === 'shop') loadGoods();
    if (subTab === 'items') loadItemDefs();
    if (subTab === 'rules') loadRules();
    if (subTab === 'awards') loadAwardDefs();
    if (subTab === 'requests') loadRequests();
    if (subTab === 'ledger') loadLedger(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab]);

  const saveSettings = async () => {
    if (!form || saving) return;
    setSaving(true);
    try {
      await updateEconomySettings({
        name_ru_one: form.name_ru_one,
        name_ru_few: form.name_ru_few,
        name_ru_many: form.name_ru_many,
        name_en_one: form.name_en_one,
        name_en_other: form.name_en_other,
        symbol: form.symbol,
        icon_emoji: form.icon_emoji,
        icon_url: form.icon_url,
        icon_color: form.icon_color,
        show_in_posts: form.show_in_posts,
        show_in_members: form.show_in_members,
        show_in_navbar: form.show_in_navbar,
        balance_visibility: form.balance_visibility,
        starting_balance: Number(form.starting_balance) || 0,
        max_transfer_amount: Number(form.max_transfer_amount) || 0,
        daily_transfer_limit: Number(form.daily_transfer_limit) || 0,
        enable_transfers: form.enable_transfers,
        enable_shop: form.enable_shop,
        enable_inventory: form.enable_inventory,
        enable_automation: form.enable_automation,
        enable_awards: form.enable_awards,
        forum_timezone: form.forum_timezone,
      });
      showToast(t('admin.economy_settings.toast_saved'), 'success');
      loadSettings();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  const runBulkPreview = async () => {
    try {
      setBulkPreview(await bulkWelcomePreview());
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  const runBulk = async () => {
    if (!bulkReason.trim() || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await bulkWelcomeGrant({ reason: bulkReason.trim() });
      showToast(t('admin.economy_settings.bulk_done', { count: res?.granted ?? 0, skipped: res?.skipped ?? 0 }), 'success');
      await runBulkPreview();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    } finally {
      setBulkBusy(false);
    }
  };

  const reverseRow = async (row) => {
    const reason = window.prompt(t('admin.economy_settings.award_reason'));
    if (!reason || !reason.trim()) return;
    try {
      await reverseLedgerRow({ ledgerId: row.id, reason: reason.trim() });
      showToast(t('economy.grant_success'), 'success');
      loadLedger(ledgerPage);
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    }
  };

  const exportCsv = () => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v) qs.set(k, v);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    fetch(`${pbUrl}/api/aerun/admin/economy/ledger.csv${suffix}`, {
      headers: { Authorization: pb.authStore.token || '' },
    })
      .then((r) => r.blob())
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'economy-ledger.csv';
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => showToast(t('admin.economy_settings.ledger_load_error'), 'danger'));
  };


  // "Create new" primary action (actions card): the create/edit form is
  // always open in its card below, so starting a new entry clears any
  // edit draft and puts the cursor in its first field. The form's own
  // submit row stays inside the card.
  const startCreate = (clearForm, fieldId) => {
    clearForm(null);
    requestAnimationFrame(() => document.getElementById(fieldId)?.focus());
  };
  const createAction = (labelKey, clearForm, fieldId) => (
    <button
      type="button"
      className="ui-btn ui-btn--primary"
      onClick={() => startCreate(clearForm, fieldId)}
    >
      <Plus size={16} aria-hidden="true" /> {t(labelKey)}
    </button>
  );

  const num = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const txt = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const bool = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.checked }));

  if (subTab === 'shop') {
    return renderShop();
  }

  if (subTab === 'items') {
    return renderItems();
  }

  if (subTab === 'rules') {
    return renderRules();
  }

  if (subTab === 'awards') {
    return renderAwards();
  }

  if (subTab === 'requests') {
    return renderRequests();
  }

  if (subTab === 'ledger' && canViewLogs) {
    return renderLedger();
  }

  if (!canManage) {
    return (
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} />
        <p className="ui-notice ui-notice--warning">{t('economy.disabled_note')}</p>
      </div>
    );
  }

  if (!form) {
    return (
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} />
        <p className="ui-muted">{t('common.loading')}</p>
      </div>
    );
  }

  const switchRow = (id, labelKey, hintKey, checked, onChange) => (
    <div className="ui-form__group" key={id}>
      <label className="ui-switch" htmlFor={id}>
        <input type="checkbox" id={id} className="ui-switch__input" checked={Boolean(checked)} onChange={onChange} />
        {t(labelKey)}
      </label>
      {hintKey && <div className="ui-form__hint">{t(hintKey)}</div>}
    </div>
  );

  const textRow = (id, labelKey, key, type = 'text') => (
    <div className="ui-form__group" key={id}>
      <label className="ui-form__label" htmlFor={id}>{t(labelKey)}</label>
      <input id={id} className="ui-form__control" type={type} value={form[key] ?? ''} onChange={type === 'number' ? num(key) : txt(key)} />
    </div>
  );

  return renderCurrency();

  function renderCurrency() {
    return (
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} />
        <div className="ui-card ui-card--spacing">
          <div className="ui-card__body ui-form">
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); saveSettings(); }}>
              {textRow('eco-name-ru-one', 'admin.economy_settings.currency_name_ru_one', 'name_ru_one')}
              {textRow('eco-name-ru-few', 'admin.economy_settings.currency_name_ru_few', 'name_ru_few')}
              {textRow('eco-name-ru-many', 'admin.economy_settings.currency_name_ru_many', 'name_ru_many')}
              {textRow('eco-name-en-one', 'admin.economy_settings.currency_name_en_one', 'name_en_one')}
              {textRow('eco-name-en-other', 'admin.economy_settings.currency_name_en_other', 'name_en_other')}
              {textRow('eco-symbol', 'admin.economy_settings.currency_symbol', 'symbol')}
              {textRow('eco-icon-emoji', 'admin.economy_settings.currency_icon_emoji', 'icon_emoji')}
              {textRow('eco-icon-url', 'admin.economy_settings.currency_icon_url', 'icon_url')}
              {textRow('eco-icon-color', 'admin.economy_settings.currency_icon_color', 'icon_color')}
              {switchRow('eco-show-posts', 'admin.economy_settings.show_in_posts', null, form.show_in_posts, bool('show_in_posts'))}
              {switchRow('eco-show-members', 'admin.economy_settings.show_in_members', null, form.show_in_members, bool('show_in_members'))}
              {switchRow('eco-show-navbar', 'admin.economy_settings.show_in_navbar', null, form.show_in_navbar, bool('show_in_navbar'))}
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="eco-visibility">{t('admin.economy_settings.balance_visibility')}</label>
                <CustomSelect
                  id="eco-visibility"
                  value={form.balance_visibility}
                  onChange={(next) => setForm({ ...form, balance_visibility: next })}
                  ariaLabel={t('admin.economy_settings.balance_visibility')}
                  options={[
                    { value: 'all', label: t('admin.economy_settings.visibility_all') },
                    { value: 'members', label: t('admin.economy_settings.visibility_members') },
                    { value: 'owner_staff', label: t('admin.economy_settings.visibility_owner_staff') },
                  ]}
                />
              </div>
              {textRow('eco-starting', 'admin.economy_settings.starting_balance', 'starting_balance', 'number')}
              {textRow('eco-max-transfer', 'admin.economy_settings.max_transfer_amount', 'max_transfer_amount', 'number')}
              {textRow('eco-daily-limit', 'admin.economy_settings.daily_transfer_limit', 'daily_transfer_limit', 'number')}
              {switchRow('eco-sub-transfers', 'admin.economy_settings.sub_transfers', null, form.enable_transfers, bool('enable_transfers'))}
              {switchRow('eco-sub-shop', 'admin.economy_settings.sub_shop', null, form.enable_shop, bool('enable_shop'))}
              {switchRow('eco-sub-inventory', 'admin.economy_settings.sub_inventory', null, form.enable_inventory, bool('enable_inventory'))}
              {switchRow('eco-sub-automation', 'admin.economy_settings.sub_automation', null, form.enable_automation, bool('enable_automation'))}
              {switchRow('eco-sub-awards', 'admin.economy_settings.sub_awards', null, form.enable_awards, bool('enable_awards'))}
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="eco-timezone">{t('admin.economy_settings.forum_timezone')}</label>
                <input id="eco-timezone" className="ui-form__control" value={form.forum_timezone} onChange={txt('forum_timezone')} />
                <div className="ui-form__hint">{t('admin.economy_settings.forum_timezone_help')}</div>
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary" disabled={saving}>
                  {saving ? t('admin.economy_settings.saving') : t('admin.economy_settings.save_btn')}
                </button>
              </div>
            </form>
            {renderBulk()}
          </div>
        </div>
      </div>
    );
  }


  function renderBulk() {
    return (
      <>
        <h4 className="ui-subtitle economy-admin__section-title">{t('admin.economy_settings.bulk_title')}</h4>
        <p className="ui-muted">{t('admin.economy_settings.bulk_desc')}</p>
        <div className="ui-actions">
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={runBulkPreview}>
            {t('admin.economy_settings.bulk_preview_btn')}
          </button>
        </div>
        {bulkPreview && (
          <dl className="ui-stack economy-admin__list">
            <div className="ui-actions"><dt className="ui-muted">{t('admin.economy_settings.bulk_accounts')}</dt><dd>{bulkPreview.accounts_total}</dd></div>
            <div className="ui-actions"><dt className="ui-muted">{t('admin.economy_settings.bulk_eligible')}</dt><dd>{bulkPreview.eligible}</dd></div>
            <div className="ui-actions"><dt className="ui-muted">{t('admin.economy_settings.bulk_emission')}</dt><dd>{bulkPreview.total_emission}</dd></div>
          </dl>
        )}
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="eco-bulk-reason">{t('admin.economy_settings.bulk_reason')}</label>
          <input id="eco-bulk-reason" className="ui-form__control" value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} />
        </div>
        <div className="ui-actions">
          <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={runBulk} disabled={!bulkReason.trim() || bulkBusy}>
            {t('admin.economy_settings.bulk_run_btn')}
          </button>
        </div>
      </>
    );
  }


  function renderLedger() {
    return (
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader
          icon={ScrollText}
          title={t('admin.economy.subtab_ledger')}
          actions={(
            <button type="button" className="ui-btn ui-btn--secondary" onClick={exportCsv}>
              <Download size={16} aria-hidden="true" /> {t('admin.economy_settings.ledger_export_csv')}
            </button>
          )}
        />
        <div className="ui-card ui-card--spacing">
          <div className="ui-card__body ui-form">
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); setLedgerPage(1); loadLedger(1); }}>
              <div className="ui-actions economy-admin__filters">
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="eco-ledger-filter-user">{t('admin.economy_settings.ledger_filter_user')}</label>
                  <input id="eco-ledger-filter-user" className="ui-form__control" value={filters.user_id} onChange={(e) => setFilters({ ...filters, user_id: e.target.value })} />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="eco-ledger-filter-type">{t('admin.economy_settings.ledger_filter_type')}</label>
                  <input id="eco-ledger-filter-type" className="ui-form__control" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })} />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="eco-ledger-filter-status">{t('admin.economy_settings.ledger_filter_status')}</label>
                  <input id="eco-ledger-filter-status" className="ui-form__control" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="eco-ledger-filter-source">{t('admin.economy_settings.ledger_filter_source')}</label>
                  <input id="eco-ledger-filter-source" className="ui-form__control" value={filters.source} onChange={(e) => setFilters({ ...filters, source: e.target.value })} />
                </div>
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm" disabled={ledgerLoading}>
                  <RefreshCw size={14} aria-hidden="true" /> {t('admin.visits.refresh')}
                </button>
              </div>
            </form>
            {ledgerError && <p className="ui-notice ui-notice--danger">{ledgerError}</p>}
            {ledgerItems.length === 0 && !ledgerLoading ? (
              <p className="ui-muted">{t('admin.economy_settings.ledger_empty')}</p>
            ) : (
              <div data-economy-table-wrap="">
              <table className="economy-ledger-table">
                <thead>
                  <tr>
                    <th>{t('admin.economy_settings.ledger_col_time')}</th>
                    <th>{t('admin.economy_settings.ledger_col_type')}</th>
                    <th>{t('admin.economy_settings.ledger_col_status')}</th>
                    <th>{t('admin.economy_settings.ledger_col_amount')}</th>
                    <th>{t('admin.economy_settings.ledger_col_balance_after')}</th>
                    <th>{t('admin.economy_settings.ledger_col_source')}</th>
                    <th>{t('admin.economy_settings.ledger_col_reason')}</th>
                    <th>{t('admin.economy_settings.ledger_col_actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {ledgerItems.map((row) => (
                    <tr key={row.id} data-ledger-row="">
                      <td>{String(row.created || '').replace('T', ' ').slice(0, 19)}</td>
                      <td>{row.type}</td>
                      <td>{row.status}</td>
                      <td>{row.amount}</td>
                      <td>{row.balance_after}</td>
                      <td>{row.source}</td>
                      <td>{row.reason || ''}</td>
                      <td>
                        {row.status === 'completed' && (
                          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => reverseRow(row)}>
                            {t('admin.economy_settings.ledger_reverse_btn')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            <ForumPagination currentPage={ledgerPage} totalPages={ledgerTotalPages} onPageChange={(p) => { setLedgerPage(p); loadLedger(p); }} />
          </div>
        </div>
      </div>
    );
  }

  function renderRequests() {
    return (
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader icon={Inbox} title={t('admin.economy.subtab_requests')} />
        <div className="ui-card ui-card--spacing">
          <div className="ui-card__body ui-form">
            {requestsLoading ? (
              <p className="ui-muted">{t('common.loading')}</p>
            ) : requests.length === 0 ? (
              <p className="ui-muted">{t('admin.economy_settings.requests_empty')}</p>
            ) : (
              <div data-economy-table-wrap="">
              <table className="economy-ledger-table">
                <thead>
                  <tr>
                    <th>{t('admin.economy_settings.ledger_col_time')}</th>
                    <th>{t('admin.economy_settings.request_creator')}</th>
                    <th>{t('admin.economy_settings.request_amount')}</th>
                    <th>{t('admin.economy_settings.ledger_col_reason')}</th>
                    <th>{t('admin.economy_settings.ledger_col_actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((w) => (
                    <tr key={w.id} data-accrual-request="">
                      <td>{String(w.created || '').replace('T', ' ').slice(0, 19)}</td>
                      <td>{w.creator_id}</td>
                      <td>{w.amount}</td>
                      <td>{w.caption || ''}</td>
                      <td>
                        <span className="ui-actions">
                          <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={() => decideRequest(w, 'approve')}>
                            {t('admin.economy_settings.requests_approve')}
                          </button>
                          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => decideRequest(w, 'reject')}>
                            {t('admin.economy_settings.requests_reject')}
                          </button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  function renderShop() {
    const f = goodForm || {};
    // CustomSelect hands over the raw value, inputs hand over an event.
    const set = (key) => (e) => setGoodForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
    return (
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader
          icon={ShoppingBag}
          title={t('admin.economy_settings.shop_admin_title')}
          actions={createAction('admin.economy_settings.shop_admin_create', setGoodForm, 'good-title-en')}
        />
        <div className="ui-card ui-card--spacing">
          <div className="ui-card__body ui-form">
            {goods.length === 0 ? (
              <p className="ui-muted">{t('economy.shop_empty')}</p>
            ) : (
              <ul className="ui-stack economy-admin__list">
                {goods.map((g) => (
                  <li key={g.id} data-good-row="" className="ui-actions economy-admin__row">
                    <span>
                      {localized(g.title) || g.id} · {g.price} · {kindLabel(g.kind)}
                      {g.enabled ? '' : ` · ${t('admin.economy_settings.state_disabled')}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <h4 className="ui-subtitle economy-admin__section-title">{t('admin.economy_settings.shop_admin_create')}</h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitGood(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-title-en">{t('admin.economy_settings.field_title_en')}</label>
                <input id="good-title-en" className="ui-form__control" value={f.titleEn || ''} onChange={set('titleEn')} required />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-title-ru">{t('admin.economy_settings.field_title_ru')}</label>
                <input id="good-title-ru" className="ui-form__control" value={f.titleRu || ''} onChange={set('titleRu')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-kind">{t('admin.economy_settings.field_kind')}</label>
                <CustomSelect
                  id="good-kind"
                  value={f.kind || 'profile_field'}
                  onChange={(next) => set('kind')(next)}
                  ariaLabel={t('admin.economy_settings.field_kind')}
                  options={['profile_field', 'item', 'award', 'nickname_color', 'mask_slot', 'nickname_token', 'status_style']
                    .map((kind) => ({ value: kind, label: kindLabel(kind) }))}
                />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-price">{t('economy.price_label')}</label>
                <input id="good-price" className="ui-form__control" type="number" min="0" step="1" value={f.price || ''} onChange={set('price')} required />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-stock">{t('admin.economy_settings.field_stock')}</label>
                <input id="good-stock" className="ui-form__control" type="number" min="0" step="1" value={f.stock ?? ''} onChange={set('stock')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="good-unlimited">
                  <input type="checkbox" id="good-unlimited" className="ui-switch__input" checked={Boolean(f.unlimited)} onChange={set('unlimited')} />
                  {t('economy.stock_unlimited')}
                </label>
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-field-key">{t('admin.economy_settings.field_profile_field_key')}</label>
                <input id="good-field-key" className="ui-form__control" value={f.fieldKey || ''} onChange={set('fieldKey')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-field-value">{t('admin.economy_settings.field_profile_field_value')}</label>
                <input id="good-field-value" className="ui-form__control" value={f.fieldValue || ''} onChange={set('fieldValue')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="good-enabled">
                  <input type="checkbox" id="good-enabled" className="ui-switch__input" checked={f.enabled !== false} onChange={set('enabled')} />
                  {t('admin.economy_settings.enabled_label')}
                </label>
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">
                  {t('admin.economy_settings.shop_admin_create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    );
  }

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
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader
          icon={Package}
          title={t('admin.economy_settings.item_admin_title')}
          actions={createAction('admin.economy_settings.item_admin_create', setItemForm, 'item-name-en')}
        />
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
      </div>
    );
  }

  function renderRules() {
    const f = ruleForm || {};
    const set = (key) => (e) =>
      setRuleForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
    const triggers = ['post_created', 'topic_created', 'topic_replies', 'post_count_milestone', 'game_post_milestone', 'account_age', 'daily_visit', 'streak_milestone', 'post_in_topic', 'first_post_of'];
    const numField = (id, labelKey, key) => (
      <div className="ui-form__group" key={id}>
        <label className="ui-form__label" htmlFor={id}>{t(labelKey)}</label>
        <input id={id} className="ui-form__control" type="number" min="0" value={f[key] ?? ''} onChange={set(key)} />
      </div>
    );
    return (
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader
          icon={Zap}
          title={t('admin.economy_settings.rules_admin_title')}
          actions={createAction('admin.economy_settings.rules_admin_create', setRuleForm, 'rule-title-en')}
        />
        <div className="ui-card ui-card--spacing">
          <div className="ui-card__body ui-form">
            {rules.length === 0 ? (
              <p className="ui-muted">{t('admin.economy_settings.rules_empty')}</p>
            ) : (
              <ul className="ui-stack economy-admin__list">
                {rules.map((r) => {
                  const retro = retroByRule[r.id];
                  return (
                    <li key={r.id} data-rule-row="" className="ui-stack economy-admin__list">
                      <div className="ui-actions economy-admin__row">
                        <span>{localized(r.title) || r.id} · {triggerLabel(r.trigger)} · v{r.version}{r.enabled ? '' : ` · ${t('admin.economy_settings.state_disabled')}`}</span>
                        <span className="ui-actions">
                          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setRuleForm({
                            id: r.id, titleEn: r.title?.en || '', titleRu: r.title?.ru || '', trigger: r.trigger,
                            minSigns: r.conditions?.min_signs ?? 0, reward: r.rewards?.currency_fixed ?? 0,
                            cap: r.cap_total_per_user ?? 0, capPerDay: r.cap_per_day_per_user ?? 0,
                            cooldown: r.cooldown_hours ?? 0, chance: r.chance_bps ?? 0,
                            frequency: r.frequency_every ?? 0, oncePer: r.once_per || '',
                            mode: r.mode || 'all', moderated: Boolean(r.moderated),
                            enabled: Boolean(r.enabled), sortOrder: r.sort_order ?? 0,
                          })}>{t('common.edit')}</button>
                          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => previewRetro(r.id)}>{t('economy.rules_retro_preview')}</button>
                          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => runRetro(r.id)}>{t('economy.rules_retro_run')}</button>
                        </span>
                      </div>
                      {retro && (
                        <p className="ui-muted">{t('economy.rules_retro_users')}: {retro.users ?? retro.paid ?? 0} · {t('economy.rules_retro_emission')}: {retro.emission ?? 0}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <h4 className="ui-subtitle economy-admin__section-title">{t(f.id ? 'admin.economy_settings.rules_admin_edit' : 'admin.economy_settings.rules_admin_create')}</h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitRule(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="rule-title-en">{t('admin.economy_settings.field_title_en')}</label>
                <input id="rule-title-en" className="ui-form__control" value={f.titleEn || ''} onChange={set('titleEn')} required />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="rule-title-ru">{t('admin.economy_settings.field_title_ru')}</label>
                <input id="rule-title-ru" className="ui-form__control" value={f.titleRu || ''} onChange={set('titleRu')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="rule-trigger">{t('economy.rules_trigger')}</label>
                <CustomSelect
                  id="rule-trigger"
                  value={f.trigger || 'post_created'}
                  onChange={(next) => set('trigger')(next)}
                  ariaLabel={t('economy.rules_trigger')}
                  options={triggers.map((tr) => ({ value: tr, label: triggerLabel(tr) }))}
                />
              </div>
              {numField('rule-min-signs', 'economy.rules_min_signs', 'minSigns')}
              {numField('rule-reward', 'economy.rules_reward', 'reward')}
              {numField('rule-cap', 'economy.rules_cap', 'cap')}
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="rule-moderated">
                  <input type="checkbox" id="rule-moderated" className="ui-switch__input" checked={Boolean(f.moderated)} onChange={set('moderated')} />
                  {t('admin.economy_settings.rule_moderated')}
                </label>
              </div>
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="rule-enabled">
                  <input type="checkbox" id="rule-enabled" className="ui-switch__input" checked={f.enabled !== false} onChange={set('enabled')} />
                  {t('admin.economy_settings.enabled_label')}
                </label>
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">{t(f.id ? 'common.save' : 'admin.economy_settings.rules_admin_create')}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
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
      <div className="admin-tab" data-tab="economy">
        <AdminTabHeader
          icon={Award}
          title={t('admin.economy_settings.awards_admin_title')}
          actions={createAction('admin.economy_settings.awards_admin_create', setAwardForm, 'award-title-en')}
        />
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
      </div>
    );
  }
};

export default EconomyTab;

