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
import { CustomSelect } from '../../common/CustomSelect';
import { pbUrl, pb } from '../../../api/pocketbase';
import AdminTabHeader from '../AdminTabHeader';
import {
  SystemToggleCard,
  economySettingsFormFrom,
  economySettingsPayload,
  useSystemToggle,
} from './shared';

/**
 * EconomySection — the Economy section of the Gamification group:
 * currency settings, accrual requests and the journal as its third
 * level. The economy master toggle lives in the section header (its
 * single home); the section stays visible with the toggle OFF so the
 * system can be configured before enabling. Currency is manage-only;
 * requests and the journal open to the grant right as well — there is
 * no view-only journal permission any more.
 */
const EconomySection = ({ subTab = 'currency' }) => {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { hasPermission, PERMISSIONS } = useAuth();
  const canManage = hasPermission(PERMISSIONS.MANAGE_ECONOMY);
  const canGrant = hasPermission(PERMISSIONS.ECONOMY_GRANT);
  const canViewLedger = canManage || canGrant;
  const economyToggle = useSystemToggle('enableEconomy');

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

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetchEconomySettings();
      setForm(economySettingsFormFrom(res?.settings || {}));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadLedger = useCallback(async (page = ledgerPage) => {
    if (!canViewLedger) return;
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
      showToast(t('economy.grant_success'), 'success');
      loadRequests();
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    }
  };

  useEffect(() => {
    if (subTab === 'currency' && canManage) loadSettings();
    if (subTab === 'requests') loadRequests();
    if (subTab === 'ledger') loadLedger(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, canManage]);

  const saveSettings = async () => {
    if (!form || saving) return;
    setSaving(true);
    try {
      await updateEconomySettings(economySettingsPayload(form));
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

  // The master toggle is configuration, so only the manage right sees
  // it; a grant-only holder lands on requests/journal without it.
  const toggleCard = canManage ? (
    <SystemToggleCard
      id="gamification-economy-toggle"
      label={t('admin.gamification.economy_toggle')}
      help={t('admin.gamification.economy_toggle_help')}
      checked={economyToggle.enabled}
      busy={economyToggle.busy}
      onToggle={economyToggle.onToggle}
      notice={!economyToggle.enabled ? t('admin.gamification.economy_disabled_note') : null}
    />
  ) : null;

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
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} />
        <p className="ui-notice ui-notice--warning">{t('economy.disabled_note')}</p>
      </>
    );
  }

  if (!form) {
    return (
      <>
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} />
        {toggleCard}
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
        <AdminTabHeader icon={Banknote} title={t('admin.economy.subtab_currency')} />
        {toggleCard}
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
              {switchRow('eco-sub-shop', 'admin.economy_settings.sub_shop', 'admin.gamification.shop_sub_toggle_help', form.enable_shop, bool('enable_shop'))}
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
    return (
      <>
        <AdminTabHeader
          icon={ScrollText}
          title={t('admin.economy.subtab_ledger')}
          actions={(
            <button type="button" className="ui-btn ui-btn--secondary" onClick={exportCsv}>
              <Download size={16} aria-hidden="true" /> {t('admin.economy_settings.ledger_export_csv')}
            </button>
          )}
        />
        {toggleCard}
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
      </>
    );
  }

  function renderRequests() {
    return (
      <>
        <AdminTabHeader icon={Inbox} title={t('admin.economy.subtab_requests')} />
        {toggleCard}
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
      </>
    );
  }
};

export default EconomySection;
