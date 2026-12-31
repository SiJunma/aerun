import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, Download, Inbox, RefreshCw, ScrollText } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import {
  fetchEconomySettings,
  updateEconomySettings,
  fetchLedger,
  fetchAccrualRequests,
  respondToWidget,
  bulkWelcomePreview,
  bulkWelcomeGrant,
  reverseLedgerRow,
} from '../../../api/economy';
import ForumPagination from '../../common/ForumPagination';
import ForumModal from '../../common/ForumModal';
import { CustomSelect } from '../../common/CustomSelect';
import { pbUrl, pb } from '../../../api/pocketbase';
import AdminTabHeader from '../AdminTabHeader';
import {
  economySettingsFormFrom,
  economySettingsPayload,
  useSystemToggle,
} from './shared';
import AdminListHead from '../AdminListHead';
import { uploadAsset } from '../../../api/assets';
import { resolveAvatarUrl } from '../../../utils/identity';
import CurrencyAmount from '../../common/CurrencyAmount';

/**
 * EconomySection — the Economy section of the Gamification group:
 * currency settings, accrual requests and the journal as its third
 * level. The economy master toggle lives in the section header and in
 * forum Settings → Features; the section stays visible with the toggle OFF so the
 * system can be configured before enabling. Currency is manage-only;
 * requests and the journal open to the grant right as well — there is
 * no view-only journal permission any more.
 */
const EconomySection = ({ subTab = 'currency' }) => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { hasPermission, PERMISSIONS } = useAuth();
  const canManage = hasPermission(PERMISSIONS.MANAGE_ECONOMY);
  const canGrant = hasPermission(PERMISSIONS.ECONOMY_GRANT);
  const canViewLedger = canManage || canGrant;
  const economyToggle = useSystemToggle('enableEconomy');

  const [initialForm, setInitialForm] = useState(null);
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
  const [filters, setFilters] = useState({ nickname: '', type: '', status: '', source: '' });
  const [requests, setRequests] = useState([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  // Ledger reversal asks its reason in a forum modal, never a native prompt.
  const [reverseTarget, setReverseTarget] = useState(null); // { row, reason }
  const [reverseBusy, setReverseBusy] = useState(false);
  const [iconUploading, setIconUploading] = useState(false);

  const uploadCurrencyIcon = async (file) => {
    if (!file || iconUploading) return;
    setIconUploading(true);
    try {
      const asset = await uploadAsset(file);
      if (asset?.url) setForm((f) => ({ ...f, icon_image: asset.url }));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    } finally {
      setIconUploading(false);
    }
  };

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetchEconomySettings();
      const initial = economySettingsFormFrom(res?.settings || {});
      setInitialForm(initial);
      setForm(initial);
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadLedger = useCallback(async (page = ledgerPage, overrides = null) => {
    if (!canViewLedger) return;
    setLedgerLoading(true);
    setLedgerError('');
    try {
      const res = await fetchLedger({ page, limit: 50, ...(overrides || filters) });
      setLedgerItems(res?.items || []);
      setLedgerTotalPages(Math.max(1, res?.totalPages || 1));
    } catch (err) {
      setLedgerError(err?.message || t('admin.economy_settings.ledger_load_error'));
      setLedgerItems([]);
    } finally {
      setLedgerLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewLedger, filters]);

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
      showToast(t('economy.request_decided'), 'success');
      loadRequests();
    } catch (err) {
      showToast(err?.message || t('economy.request_decide_error'), 'danger');
    }
  };

  useEffect(() => {
    if (subTab === 'currency' && canManage) loadSettings();
    if (subTab === 'requests') loadRequests();
    if (subTab === 'ledger') loadLedger(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, canManage]);

  const patch = initialForm && form ? economySettingsPayload(initialForm, form) : {};
  const canSave = !saving && !iconUploading && Object.keys(patch).length > 0;
  const saveSettings = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const res = await updateEconomySettings(patch);
      const saved = economySettingsFormFrom(res.settings);
      setInitialForm(saved);
      setForm(saved);
      showToast(t('admin.economy_settings.toast_saved'), 'success');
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

  const submitReverse = async () => {
    const reason = reverseTarget?.reason?.trim();
    if (!reverseTarget?.row || !reason || reverseBusy) return;
    setReverseBusy(true);
    try {
      await reverseLedgerRow({ ledgerId: reverseTarget.row.id, reason });
      showToast(t('economy.ledger_reversed'), 'success');
      setReverseTarget(null);
      loadLedger(ledgerPage);
    } catch (err) {
      showToast(err?.message || t('economy.ledger_reverse_error'), 'danger');
    } finally {
      setReverseBusy(false);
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

  const offInfo = economyToggle.enabled ? null : t('admin.gamification.economy_disabled_tooltip');

  const num = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const txt = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const bool = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.checked }));

  if (subTab === 'requests') {
    return renderRequests();
  }

  if (subTab === 'ledger' && canViewLedger) {
    return renderLedger();
  }

  if (!canManage) {
    return (
      <>
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} titleInfo={offInfo} description={t('admin.gamification.desc_currency')} />
        <p className="ui-notice ui-notice--warning">{t('economy.disabled_note')}</p>
      </>
    );
  }

  if (!form) {
    return (
      <>
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} titleInfo={offInfo} description={t('admin.gamification.desc_currency')} />
        <p className="ui-muted">{t('common.loading')}</p>
      </>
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
      <>
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} titleInfo={offInfo} description={t('admin.gamification.desc_currency')} />
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            <form className="ui-form" inert={saving} onSubmit={(e) => { e.preventDefault(); saveSettings(); }}>
              {/* Language spoilers, Russian first and open (owner, 2026-12-29). */}
              <details className="admin-lang-spoiler" open>
                <summary className="admin-lang-spoiler__summary">{t('admin.categories.lang_ru')}</summary>
                <div className="admin-lang-spoiler__body ui-stack ui-stack--md">
                  {textRow('eco-name-ru-one', 'admin.economy_settings.currency_name_ru_one', 'name_ru_one')}
                  {textRow('eco-name-ru-few', 'admin.economy_settings.currency_name_ru_few', 'name_ru_few')}
                  {textRow('eco-name-ru-many', 'admin.economy_settings.currency_name_ru_many', 'name_ru_many')}
                </div>
              </details>
              <details className="admin-lang-spoiler">
                <summary className="admin-lang-spoiler__summary">{t('admin.categories.lang_en')}</summary>
                <div className="admin-lang-spoiler__body ui-stack ui-stack--md">
                  {textRow('eco-name-en-one', 'admin.economy_settings.currency_name_en_one', 'name_en_one')}
                  {textRow('eco-name-en-other', 'admin.economy_settings.currency_name_en_other', 'name_en_other')}
                </div>
              </details>
              {/* Simplified icon (owner, 2026-12-30): text OR uploaded
                  image, before/after the number, live preview. */}
              <div className="ui-form__group">
                <span className="ui-form__label">{t('admin.economy_settings.currency_icon')}</span>
                <div className="ui-actions">
                  <label className="ui-radio" htmlFor="eco-icon-mode-text">
                    <input type="radio" id="eco-icon-mode-text" className="ui-radio__input" name="eco-icon-mode" checked={form.icon_mode === 'text'} onChange={() => setForm({ ...form, icon_mode: 'text' })} />
                    {t('admin.economy_settings.currency_icon_text')}
                  </label>
                  <label className="ui-radio" htmlFor="eco-icon-mode-image">
                    <input type="radio" id="eco-icon-mode-image" className="ui-radio__input" name="eco-icon-mode" checked={form.icon_mode === 'image'} onChange={() => setForm({ ...form, icon_mode: 'image' })} />
                    {t('admin.economy_settings.currency_icon_image')}
                  </label>
                </div>
                {form.icon_mode === 'text' ? (
                  <input id="eco-icon-text" className="ui-form__control" value={form.icon_text ?? ''} maxLength={8} onChange={txt('icon_text')} aria-label={t('admin.economy_settings.currency_icon_text')} />
                ) : (
                  <div className="ui-actions">
                    {form.icon_image && <img className="economy-admin__currency-icon-preview" src={resolveAvatarUrl(form.icon_image)} alt="" />}
                    <label className="ui-btn ui-btn--secondary ui-btn--sm" htmlFor="eco-icon-file">
                      {iconUploading ? t('common.loading') : t('admin.economy_settings.award_image_upload')}
                    </label>
                    <input id="eco-icon-file" type="file" accept="image/*" hidden disabled={iconUploading} onChange={(e) => { uploadCurrencyIcon(e.target.files?.[0]); e.target.value = ''; }} />
                    {form.icon_image && (
                      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setForm({ ...form, icon_image: '' })}>
                        {t('admin.economy_settings.award_image_clear')}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="ui-form__group">
                <span className="ui-form__label">{t('admin.economy_settings.currency_icon_position')}</span>
                <div className="ui-actions">
                  <label className="ui-radio" htmlFor="eco-icon-pos-before">
                    <input type="radio" id="eco-icon-pos-before" className="ui-radio__input" name="eco-icon-position" checked={form.icon_position !== 'after'} onChange={() => setForm({ ...form, icon_position: 'before' })} />
                    {t('admin.economy_settings.currency_icon_before')}
                  </label>
                  <label className="ui-radio" htmlFor="eco-icon-pos-after">
                    <input type="radio" id="eco-icon-pos-after" className="ui-radio__input" name="eco-icon-position" checked={form.icon_position === 'after'} onChange={() => setForm({ ...form, icon_position: 'after' })} />
                    {t('admin.economy_settings.currency_icon_after')}
                  </label>
                </div>
              </div>
              <div className="ui-form__group">
                <span className="ui-form__label">{t('admin.economy_settings.award_preview')}</span>
                <div className="economy-admin__currency-preview">
                  <CurrencyAmount
                    amount={1250}
                    lang={lang}
                    currency={{
                      icon_mode: form.icon_mode,
                      icon_position: form.icon_position,
                      icon_text: form.icon_text,
                      icon_image: form.icon_image ? resolveAvatarUrl(form.icon_image) : '',
                      names: {
                        ru_one: form.name_ru_one, ru_few: form.name_ru_few, ru_many: form.name_ru_many,
                        en_one: form.name_en_one, en_other: form.name_en_other,
                      },
                    }}
                  />
                </div>
              </div>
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
              {switchRow('eco-sub-shop', 'admin.economy_settings.sub_shop', 'admin.gamification.shop_sub_toggle_help', form.enable_shop, bool('enable_shop'))}
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary" disabled={!canSave}>
                  {saving ? t('admin.economy_settings.saving') : t('admin.economy_settings.save_btn')}
                </button>
              </div>
            </form>
            {renderBulk()}
          </div>
        </div>
      </>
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
    const typeOptions = ['welcome', 'grant', 'reversal', 'rule_grant', 'rule_clawback',
      'shop_purchase', 'shop_sellback', 'shop_refund', 'transfer_offer', 'transfer',
      'payment_request', 'accrual_request', 'donation', 'raffle_ticket', 'raffle_prize', 'redeem'];
    const statusOptions = ['pending', 'completed', 'rejected', 'cancelled', 'expired', 'reversed'];
    const sourceOptions = ['admin', 'transfer', 'shop', 'rule', 'award', 'gift', 'trade', 'achievement'];
    const optLabel = (group, value) => t(`admin.economy_settings.ledger_${group}_${value}`);
    const selectFilter = (key, labelKey, values, group) => (
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor={`eco-ledger-filter-${key}`}>{t(labelKey)}</label>
        <CustomSelect
          id={`eco-ledger-filter-${key}`}
          value={filters[key]}
          ariaLabel={t(labelKey)}
          onChange={(next) => {
            const nextFilters = { ...filters, [key]: next };
            setFilters(nextFilters);
            setLedgerPage(1);
            loadLedger(1, nextFilters);
          }}
          options={[
            { value: '', label: t('admin.economy_settings.ledger_filter_all') },
            ...values.map((v) => ({ value: v, label: optLabel(group, v) })),
          ]}
        />
      </div>
    );
    return (
      <>
        <AdminTabHeader
          icon={ScrollText}
          title={t('admin.economy.subtab_ledger')}
          titleInfo={offInfo}
          description={t('admin.gamification.desc_ledger')}
          actions={(
            <button type="button" className="ui-btn ui-btn--secondary" onClick={exportCsv}>
              <Download size={16} aria-hidden="true" /> {t('admin.economy_settings.ledger_export_csv')}
            </button>
          )}
        />
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); setLedgerPage(1); loadLedger(1); }}>
              <div className="economy-admin__filters">
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="eco-ledger-filter-nickname">{t('admin.economy_settings.ledger_filter_nickname')}</label>
                  <input
                    id="eco-ledger-filter-nickname"
                    className="ui-form__control"
                    value={filters.nickname}
                    placeholder={t('admin.economy_settings.ledger_filter_nickname_hint')}
                    onChange={(e) => setFilters({ ...filters, nickname: e.target.value })}
                  />
                </div>
                {selectFilter('type', 'admin.economy_settings.ledger_filter_type', typeOptions, 'type')}
                {selectFilter('status', 'admin.economy_settings.ledger_filter_status', statusOptions, 'status')}
                {selectFilter('source', 'admin.economy_settings.ledger_filter_source', sourceOptions, 'source')}
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={ledgerLoading}>
                  {t('admin.economy_settings.ledger_filter_apply')}
                </button>
              </div>
            </form>
            <AdminListHead
              title={t('admin.economy_settings.ledger_list_title')}
              actions={(
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  onClick={() => loadLedger(ledgerPage)}
                  disabled={ledgerLoading}
                >
                  <RefreshCw size={14} aria-hidden="true" /> {t('admin.visits.refresh')}
                </button>
              )}
            />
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
                      <td>{optLabel('type', row.type)}</td>
                      <td>{optLabel('status', row.status)}</td>
                      <td>{row.amount}</td>
                      <td>{row.balance_after}</td>
                      <td>{optLabel('source', row.source)}</td>
                      <td>{row.reason || ''}</td>
                      <td>
                        {row.status === 'completed' && (
                          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setReverseTarget({ row, reason: '' })}>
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
            <ForumPagination currentPage={ledgerPage} totalPages={ledgerTotalPages} onPageChange={(pg) => { setLedgerPage(pg); loadLedger(pg); }} />
          </div>
        </div>
        <ForumModal
          show={Boolean(reverseTarget)}
          onHide={() => { if (!reverseBusy) setReverseTarget(null); }}
          backdrop="static"
          title={t('admin.economy_settings.ledger_reverse_btn')}
          footer={(
            <>
              <button type="button" className="ui-btn ui-btn--outline-secondary" disabled={reverseBusy} onClick={() => setReverseTarget(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="ui-btn ui-btn--danger-solid"
                disabled={!reverseTarget?.reason?.trim() || reverseBusy}
                onClick={submitReverse}
              >
                {t('admin.economy_settings.ledger_reverse_btn')}
              </button>
            </>
          )}
        >
          {reverseTarget && (
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitReverse(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="eco-ledger-reverse-reason">{t('admin.economy_settings.ledger_col_reason')}</label>
                <textarea
                  id="eco-ledger-reverse-reason"
                  className="ui-form__textarea"
                  rows={3}
                  value={reverseTarget.reason}
                  onChange={(e) => setReverseTarget((prev) => ({ ...prev, reason: e.target.value }))}
                />
              </div>
            </form>
          )}
        </ForumModal>
      </>
    );
  }

  function renderRequests() {
    return (
      <>
        <AdminTabHeader icon={Inbox} title={t('admin.economy.subtab_requests')} titleInfo={offInfo} description={t('admin.gamification.desc_requests')} />
        <div className="ui-card">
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
      </>
    );
  }
};

export default EconomySection;
