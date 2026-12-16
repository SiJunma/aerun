import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Download, History, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import {
  clearRestoreStatus,
  createBackup,
  deleteBackup,
  fetchBackups,
  registerBackupToast,
  requestRestore,
  runBackupNow,
  updateBackupSettings,
  uploadBackup,
  isBackupInProgressError,
} from '../../api/backups';
import ErrorCard from '../common/ErrorCard';
import ConfirmModal from '../common/ConfirmModal';
import { CustomSelect } from '../common/CustomSelect';
import { formatBackupDate, formatBackupSize } from '../../utils/backupFormat';
import { pb } from '../../api/pocketbase';
import BackupCloudTab from './BackupCloudTab';
import './BackupsTab.css';

// Admin backups section (PLAN_Admin_Backups.md phase 3).
//
// One read lights the whole section: catalog rows, the header summary
// and the auto-backup settings all come back from a single GET, so the
// panel never renders half-fresh state. The server is the authority
// (root-only there); this component only renders what it was given
// and asks before destructive acts.
//
// Theming: shared .ui-* primitives carry every control (ui-card,
// ui-form, ui-btn, ui-switch, ui-notice, ui-badge--inline, ui-title,
// ui-muted) and the catalog is the shared admin-grid; the tab's CSS
// holds only the backups-context delta. No react-bootstrap, no
// Bootstrap utilities, no inline styles (the upload progress width is
// dynamic data, not paint).

// formatBackupSize / formatBackupDate live in utils/backupFormat.js
// (this file exports only its component).

const FREQUENCIES = ['daily', 'weekly', 'monthly', 'every_n_days'];
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

const blankForm = (s) => ({
  retention_count: s?.retention_count ?? 7,
  auto_enabled: !!s?.auto_enabled,
  auto_frequency: s?.auto_frequency || 'daily',
  auto_interval_days: s?.auto_interval_days ?? 7,
  auto_time: s?.auto_time || '03:00',
  auto_weekday: s?.auto_weekday ?? 1,
  auto_timezone: s?.auto_timezone || 'America/Toronto',
});

export default function BackupsTab({ subTab = null }) {
  const { t, lang } = useI18n();
  const { showToast } = useToast();

  const [backups, setBackups] = useState([]);
  const [summary, setSummary] = useState(null);
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState(() => blankForm(null));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [uploadState, setUploadState] = useState({ active: false, pct: 0, name: '' });
  const [confirmState, setConfirmState] = useState({ show: false, title: '', message: '', onConfirm: null });
  const fileInputRef = useRef(null);

  // The write-lock toast lives in api/backups.js; register the app's
  // toast implementation so every refusal shows it (plan §3.4).
  useEffect(() => {
    registerBackupToast(showToast);
  }, [showToast]);

  const applyPayload = useCallback((data) => {
    if (!data) return;
    if (Array.isArray(data.backups)) setBackups(data.backups);
    if (data.summary) setSummary(data.summary);
    if (data.settings) {
      setSettings(data.settings);
      setForm(blankForm(data.settings));
    }
    if ('restore_status' in data) {
      setRestoreStatus(data.restore_status || null);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await fetchBackups();
      applyPayload(data);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    refresh().finally(() => {
      if (alive) setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [refresh]);

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const surfaceError = (err, fallbackKey) => {
    if (isBackupInProgressError(err)) return;
    showToast(err?.message || t(fallbackKey), 'danger');
  };

  const handleCreate = async () => {
    setBusy(true);
    try {
      const data = await createBackup();
      applyPayload(data);
      showToast(t('admin.backups.toast_created'), 'success');
    } catch (err) {
      surfaceError(err, 'admin.backups.toast_create_failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRunNow = async () => {
    setBusy(true);
    try {
      const data = await runBackupNow();
      applyPayload(data);
      showToast(t('admin.backups.toast_created'), 'success');
    } catch (err) {
      surfaceError(err, 'admin.backups.toast_create_failed');
    } finally {
      setBusy(false);
    }
  };

  const [restoreStatus, setRestoreStatus] = useState(null);

  const askRestore = (entry) => {
    setConfirmState({
      show: true,
      title: t('admin.backups.restore_title'),
      message: t('admin.backups.restore_message', { name: entry.name }),
      onConfirm: async () => {
        setBusy(true);
        try {
          const data = await requestRestore(entry.name);
          applyPayload(data);
          if (data.restore_status) setRestoreStatus(data.restore_status);
          showToast(t('admin.backups.toast_restore_queued'), 'success');
        } catch (err) {
          if (err?.data?.restore_needs_no_manifest_confirm === true) {
            // No verified manifest: the second, explicit confirmation
            // the plan requires (§1.6/§4.1) before queueing.
            setConfirmState({
              show: true,
              title: t('admin.backups.restore_title'),
              message: t('admin.backups.restore_no_manifest_message', { name: entry.name }),
              onConfirm: async () => {
                setBusy(true);
                try {
                  const data = await requestRestore(entry.name, { confirmNoManifest: true });
                  applyPayload(data);
                  if (data.restore_status) setRestoreStatus(data.restore_status);
                  showToast(t('admin.backups.toast_restore_queued'), 'success');
                } catch (err2) {
                  surfaceError(err2, 'admin.backups.toast_restore_failed');
                } finally {
                  setBusy(false);
                }
              },
            });
            return;
          }
          surfaceError(err, 'admin.backups.toast_restore_failed');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const dismissRestoreStatus = async () => {
    try {
      await clearRestoreStatus();
    } catch {
      // Dismissing is cosmetic; the next refresh reconciles.
    }
    setRestoreStatus(null);
  };

  const askDelete = (entry) => {
    const lastOne = backups.length <= 1;
    setConfirmState({
      show: true,
      title: t('admin.backups.delete_title'),
      message: t(lastOne ? 'admin.backups.delete_last_message' : 'admin.backups.delete_message', { name: entry.name }),
      onConfirm: async () => {
        setBusy(true);
        try {
          const data = await deleteBackup(entry.name);
          applyPayload(data);
          showToast(t('admin.backups.toast_deleted'), 'success');
        } catch (err) {
          surfaceError(err, 'admin.backups.toast_delete_failed');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleDownload = (entry) => {
    // authStore already holds the token: fetch the blob and hand it
    // to an anchor so the saved file keeps the canonical name.
    const token = pb.authStore.token || '';
    const url = `${pb.baseURL}/api/aerun/admin/backups/${encodeURIComponent(entry.name)}/download`;
    fetch(url, { headers: token ? { Authorization: token } : {} })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        const objectUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = entry.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(objectUrl);
        showToast(t('admin.backups.toast_downloaded'), 'success');
      })
      .catch((err) => {
        showToast(err?.message || t('admin.backups.toast_download_failed'), 'danger');
      });
  };

  const handleUploadFile = async (file, overwrite) => {
    if (!file) return;
    setUploadState({ active: true, pct: 0, name: file.name });
    try {
      const data = await uploadBackup(file, { overwrite });
      applyPayload(data);
      showToast(t(data?.retention_pruned ? 'admin.backups.toast_uploaded_pruned' : 'admin.backups.toast_uploaded'), data?.retention_pruned ? 'warning' : 'success');
      setUploadState({ active: false, pct: 100, name: '' });
    } catch (err) {
      setUploadState({ active: false, pct: 0, name: '' });
      if (err?.data?.backup_exists === true && !overwrite) {
        // Same timestamp already in the catalog: ask, then resend
        // with consent (plan §1.5).
        setConfirmState({
          show: true,
          title: t('admin.backups.upload_exists_title'),
          message: t('admin.backups.upload_exists_message', { name: file.name }),
          onConfirm: () => handleUploadFile(file, true),
        });
        return;
      }
      surfaceError(err, 'admin.backups.toast_upload_failed');
    }
  };

  const onFileChosen = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    handleUploadFile(file, false);
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      const data = await updateBackupSettings({
        retention_count: Number(form.retention_count) || 7,
        auto_enabled: !!form.auto_enabled,
        auto_frequency: form.auto_frequency,
        auto_interval_days: Number(form.auto_interval_days) || 7,
        auto_time: form.auto_time,
        auto_weekday: Number(form.auto_weekday) || 0,
        auto_timezone: form.auto_timezone,
      });
      applyPayload(data);
      showToast(t('admin.backups.toast_settings_saved'), 'success');
    } catch (err) {
      surfaceError(err, 'admin.backups.toast_settings_failed');
    } finally {
      setSavingSettings(false);
    }
  };

  const frequencyOptions = FREQUENCIES.map((value) => ({
    value,
    label: t(`admin.backups.frequency_${value}`),
  }));
  const weekdayOptions = WEEKDAYS.map((value) => ({
    value: String(value),
    label: t(`admin.backups.weekday_${value}`),
  }));

  const compatBadge = (entry) => {
    switch (entry.compatibility) {
      case 'older':
        return <span className="ui-badge ui-badge--inline ui-badge--warning-soft">{t('admin.backups.badge_older')}</span>;
      case 'newer':
        return <span className="ui-badge ui-badge--inline ui-badge--danger-soft">{t('admin.backups.badge_newer')}</span>;
      case 'foreign':
        return <span className="ui-badge ui-badge--inline ui-badge--danger-soft">{t('admin.backups.badge_foreign')}</span>;
      case 'broken':
        return <span className="ui-badge ui-badge--inline ui-badge--danger-soft">{t('admin.backups.badge_broken')}</span>;
      case 'no_manifest':
        return <span className="ui-badge ui-badge--inline">{t('admin.backups.badge_no_manifest')}</span>;
      case 'unverifiable':
        return <span className="ui-badge ui-badge--inline ui-badge--warning-soft">{t('admin.backups.badge_unverifiable')}</span>;
      default:
        return null;
    }
  };

  const sourceLabel = (source) => t(`admin.backups.source_${source || 'manual'}`);

  const lastRunFailed = settings?.last_run_status === 'failed' && !!settings?.last_run_error;

  // Cloud is its own second-level section now (?tab=backups-cloud):
  // AdminPage hands it over as subTab='cloud' and this renders the
  // offsite destinations instead of the local catalog.
  if (subTab === 'cloud') {
    return <BackupCloudTab />;
  }

  return (
    <div className="backups-tab">
      <div className="backups-header">
        <div>
          <h2 className="ui-title backups-header__title">{t('admin.backups.title')}</h2>
          <p className="ui-muted backups-header__desc">{t('admin.backups.description')}</p>
        </div>
        <div className="ui-actions">
          <button type="button" className="ui-btn ui-btn--primary" onClick={handleCreate} disabled={busy || loading}>
            <Camera size={16} aria-hidden="true" />
            <span>{busy ? t('admin.backups.working') : t('admin.backups.create_btn')}</span>
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--outlined"
            onClick={() => fileInputRef.current && fileInputRef.current.click()}
            disabled={busy || loading}
          >
            <Upload size={16} aria-hidden="true" />
            <span>{t('admin.backups.upload_btn')}</span>
          </button>
          <input
            ref={fileInputRef}
            id="backup-upload-file"
            type="file"
            accept=".tgz,application/gzip"
            className="ui-sr-only"
            aria-label={t('admin.backups.upload_btn')}
            onChange={onFileChosen}
          />
          <label className="ui-sr-only" htmlFor="backup-upload-file">
            {t('admin.backups.upload_btn')}
          </label>
          <button type="button" className="ui-btn ui-btn--outlined" onClick={refresh} disabled={busy || loading}>
            <RefreshCw size={16} aria-hidden="true" />
            <span>{t('admin.backups.refresh_btn')}</span>
          </button>
        </div>
      </div>

      {uploadState.active && (
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            <div className="ui-form__hint">
              {t('admin.backups.uploading', { name: uploadState.name })}
            </div>
            <div className="backups-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadState.pct}>
              <div className="backups-progress__fill" style={{ width: `${uploadState.pct}%` }} />
            </div>
          </div>
        </div>
      )}

      {error && !loading && <ErrorCard error={error} onRetry={refresh} />}

      {lastRunFailed && (
        <div className="ui-notice ui-notice--danger" role="alert">
          <span>{t('admin.backups.last_run_failed', { error: settings.last_run_error })}</span>
          <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" onClick={handleRunNow} disabled={busy}>
            {t('admin.backups.retry_now')}
          </button>
        </div>
      )}

      {restoreStatus && (
        <div
          className={
            restoreStatus.state === 'succeeded'
              ? 'ui-notice ui-notice--success'
              : restoreStatus.state === 'running'
                ? 'ui-notice ui-notice--info'
                : 'ui-notice ui-notice--danger'
          }
          role="alert"
        >
          <span>
            {t(`admin.backups.restore_status_${restoreStatus.state || 'running'}`, { name: restoreStatus.name || '' })}
            {restoreStatus.reason ? ` ${restoreStatus.reason}` : ''}
          </span>
          <button type="button" className="ui-btn ui-btn--sm ui-btn--outlined" onClick={dismissRestoreStatus}>
            {t('admin.backups.dismiss')}
          </button>
        </div>
      )}

      {summary?.low_space_warning && (
        <div className="ui-notice ui-notice--warning" role="alert">
          {t('admin.backups.low_space_warning')}
        </div>
      )}

      <div className="backups-kpi-grid">
        <div className="ui-card backups-kpi-card">
          <div className="ui-muted backups-kpi-label">{t('admin.backups.kpi_count')}</div>
          <div className="backups-kpi-value">{summary?.count ?? backups.length}</div>
          <div className="ui-muted">{t('admin.backups.kpi_count_hint')}</div>
        </div>
        <div className="ui-card backups-kpi-card">
          <div className="ui-muted backups-kpi-label">{t('admin.backups.kpi_total')}</div>
          <div className="backups-kpi-value">{formatBackupSize(summary?.total_bytes)}</div>
          <div className="ui-muted">{t('admin.backups.kpi_total_hint')}</div>
        </div>
        <div className="ui-card backups-kpi-card">
          <div className="ui-muted backups-kpi-label">{t('admin.backups.kpi_free')}</div>
          <div className="backups-kpi-value">{formatBackupSize(summary?.free_bytes)}</div>
          <div className="ui-muted">
            {summary?.disk_total_bytes
              ? t('admin.backups.kpi_free_of', { total: formatBackupSize(summary.disk_total_bytes) })
              : t('admin.backups.kpi_free_hint')}
            {summary?.low_space_warning && (
              <span className="backups-kpi-warn"> · {t('admin.backups.low_space_short')}</span>
            )}
          </div>
        </div>
      </div>

      <section className="ui-card">
        <div className="ui-card__header">
          <h3 className="ui-subtitle">{t('admin.backups.section_auto')}</h3>
        </div>
        <div className="ui-card__body ui-form">
          <label className="ui-switch" htmlFor="backup-auto-enabled">
            <input
              id="backup-auto-enabled"
              type="checkbox"
              className="ui-switch__input"
              checked={!!form.auto_enabled}
              disabled={savingSettings || loading}
              onChange={(e) => setField('auto_enabled', e.target.checked)}
            />
            <span>{t('admin.backups.auto_enabled')}</span>
          </label>
          <div className="ui-form__hint">{t('admin.backups.auto_enabled_help')}</div>

          <div className="backups-settings-grid">
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="backup-frequency">
                {t('admin.backups.auto_frequency')}
              </label>
              <CustomSelect
                id="backup-frequency"
                value={form.auto_frequency}
                options={frequencyOptions}
                disabled={savingSettings || loading}
                onChange={(value) => setField('auto_frequency', value)}
              />
            </div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="backup-time">
                {t('admin.backups.auto_time')}
              </label>
              <input
                id="backup-time"
                type="time"
                className="ui-form__control"
                value={form.auto_time || '03:00'}
                disabled={savingSettings || loading}
                onChange={(e) => setField('auto_time', e.target.value)}
              />
            </div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="backup-timezone">
                {t('admin.backups.auto_timezone')}
              </label>
              <input
                id="backup-timezone"
                type="text"
                className="ui-form__control"
                value={form.auto_timezone || ''}
                disabled={savingSettings || loading}
                placeholder="America/Toronto"
                onChange={(e) => setField('auto_timezone', e.target.value)}
              />
              <div className="ui-form__hint">{t('admin.backups.auto_timezone_help')}</div>
            </div>
            {form.auto_frequency === 'weekly' && (
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="backup-weekday">
                  {t('admin.backups.auto_weekday')}
                </label>
                <CustomSelect
                  id="backup-weekday"
                  value={String(form.auto_weekday)}
                  options={weekdayOptions}
                  disabled={savingSettings || loading}
                  onChange={(value) => setField('auto_weekday', Number(value))}
                />
              </div>
            )}
            {form.auto_frequency === 'every_n_days' && (
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="backup-interval-days">
                  {t('admin.backups.auto_interval_days')}
                </label>
                <input
                  id="backup-interval-days"
                  type="number"
                  min={1}
                  max={365}
                  className="ui-form__control"
                  value={form.auto_interval_days}
                  disabled={savingSettings || loading}
                  onChange={(e) => setField('auto_interval_days', e.target.value)}
                />
              </div>
            )}
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="backup-retention">
                {t('admin.backups.retention')}
              </label>
              <input
                id="backup-retention"
                type="number"
                min={1}
                className="ui-form__control"
                value={form.retention_count}
                disabled={savingSettings || loading}
                onChange={(e) => setField('retention_count', e.target.value)}
              />
              <div className="ui-form__hint">{t('admin.backups.retention_help')}</div>
            </div>
          </div>

          <div className="ui-muted backups-last-run">
            <span>
              {t('admin.backups.next_run')}:{' '}
              <strong>{settings?.next_run_at ? formatBackupDate(settings.next_run_at, lang) : '—'}</strong>
            </span>
            <span>
              {t('admin.backups.last_run')}:{' '}
              <strong>{settings?.last_run_at ? formatBackupDate(settings.last_run_at, lang) : '—'}</strong>
            </span>
            {settings?.last_success_at && (
              <span>
                {t('admin.backups.last_success')}:{' '}
                <strong>{formatBackupDate(settings.last_success_at, lang)}</strong>
              </span>
            )}
          </div>

          <div className="ui-actions">
            <button type="button" className="ui-btn ui-btn--primary" onClick={handleSaveSettings} disabled={savingSettings || loading}>
              {savingSettings ? t('admin.backups.saving') : t('admin.backups.save_btn')}
            </button>
          </div>
        </div>
      </section>

      <section className="ui-card">
        <div className="ui-card__header">
          <h3 className="ui-subtitle">{t('admin.backups.section_list')}</h3>
        </div>
        <div className="ui-card__body">
          {loading ? (
            <p className="ui-muted">{t('admin.backups.loading')}</p>
          ) : backups.length === 0 ? (
            <div className="ui-muted backups-empty">{t('admin.backups.empty')}</div>
          ) : (
            <div className="admin-grid admin-grid--backups">
              <div className="admin-grid__head">
                <span className="admin-grid__cell">{t('admin.backups.col_created')}</span>
                <span className="admin-grid__cell">{t('admin.backups.col_size')}</span>
                <span className="admin-grid__cell">{t('admin.backups.col_source')}</span>
                <span className="admin-grid__cell">{t('admin.backups.col_migration')}</span>
                <span className="admin-grid__cell">{t('admin.backups.col_actions')}</span>
              </div>
              {backups.map((entry) => (
                <div className="admin-grid__row" key={entry.name}>
                  <span className="admin-grid__cell backups-cell--nowrap">{formatBackupDate(entry.created_at, lang)}</span>
                  <span className="admin-grid__cell backups-cell--nowrap">{formatBackupSize(entry.size_bytes)}</span>
                  <span className="admin-grid__cell">{sourceLabel(entry.source)}</span>
                  <span className="admin-grid__cell backups-cell--migration">
                    {entry.migration_head ? String(entry.migration_head) : '—'}{' '}
                    {compatBadge(entry)}
                  </span>
                  <span className="admin-grid__cell">
                    <span className="ui-actions">
                      <button
                        type="button"
                        className="ui-btn ui-btn--secondary ui-btn--sm"
                        onClick={() => handleDownload(entry)}
                        disabled={busy}
                      >
                        <Download size={16} aria-hidden="true" />
                        <span>{t('admin.backups.download_btn')}</span>
                      </button>
                      <button
                        type="button"
                        className="ui-btn ui-btn--outlined ui-btn--sm"
                        onClick={() => askRestore(entry)}
                        disabled={busy || entry.restore_allowed === false}
                      >
                        <History size={16} aria-hidden="true" />
                        <span>{t('admin.backups.restore_btn')}</span>
                      </button>
                      <button
                        type="button"
                        className="ui-btn ui-btn--danger ui-btn--sm"
                        onClick={() => askDelete(entry)}
                        disabled={busy}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                        <span>{t('admin.backups.delete_btn')}</span>
                      </button>
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <ConfirmModal
        show={confirmState.show}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={confirmState.onConfirm}
        onHide={() => setConfirmState((prev) => ({ ...prev, show: false }))}
      />
    </div>
  );
}




