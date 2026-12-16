import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ChevronDown, CloudUpload, ExternalLink, KeyRound, PlugZap, Plus, Trash2, Upload,
} from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import {
  createCloudDestination,
  deleteCloudDestination,
  fetchCloudDestinations,
  startCloudOAuth,
  testCloudDestination,
  updateCloudDestination,
  updateCloudEncryption,
  uploadLatestToCloud,
} from '../../api/backups';
import ErrorCard from '../common/ErrorCard';
import ConfirmModal from '../common/ConfirmModal';
import ForumSpinner from '../common/ForumSpinner';
import SpoilerCard from '../common/SpoilerCard';
import { formatBackupDate, formatBackupSize } from '../../utils/backupFormat';
import './BackupCloudTab.css';

// Offsite cloud destinations (PLAN_Admin_Backups.md phase 6).
// List of destination cards with a compact last-upload status line;
// opening one replaces the list with a detail card (.designs-detail
// pattern, never a modal). Secrets travel masked only; empty secret
// fields keep the stored value.

const PROVIDERS = ['r2', 's3', 'b2', 'wasabi', 'google_drive', 'yandex_disk'];
const S3_PROVIDERS = new Set(['r2', 's3', 'b2', 'wasabi']);
const OAUTH_PROVIDERS = new Set(['google_drive', 'yandex_disk']);

const blankForm = (d) => ({
  provider: d?.provider || 'r2',
  enabled: !!d?.enabled,
  label: d?.label || '',
  endpoint: d?.endpoint || '',
  bucket: d?.bucket || '',
  prefix: d?.prefix || '',
  region: d?.region || '',
  access_key_id: '',
  clear_access_key_id: false,
  secret_access_key: '',
  clear_secret_access_key: false,
  client_id: d?.client_id || '',
  client_secret: '',
  clear_client_secret: false,
  refresh_token: '',
  clear_refresh_token: false,
  folder_id: d?.folder_id || '',
  folder_path: d?.folder_path || '',
});
export default function BackupCloudTab() {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const [destinations, setDestinations] = useState([]);
  const [encryption, setEncryption] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [passphrase, setPassphrase] = useState('');
  const [passBusy, setPassBusy] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailDest, setDetailDest] = useState(null);
  const [form, setForm] = useState(() => blankForm(null));
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmState, setConfirmState] = useState({ show: false, title: '', message: '', onConfirm: null });
  // "Add cloud" provider menu (opened from the header button).
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef(null);
  // Restore-from-cloud instruction card: starts collapsed — the long
  // help text is read on demand, not on every visit to the cloud tab.
  const [restoreHelpOpen, setRestoreHelpOpen] = useState(false);

  useEffect(() => {
    if (!addMenuOpen) return undefined;
    const onPointerDown = (event) => {
      if (addMenuRef.current && !addMenuRef.current.contains(event.target)) {
        setAddMenuOpen(false);
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setAddMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  const applyPayload = useCallback((data) => {
    if (!data) return;
    if (Array.isArray(data.destinations)) setDestinations(data.destinations);
    if (data.encryption) setEncryption(data.encryption);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await fetchCloudDestinations();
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
    refresh().finally(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; };
  }, [refresh]);

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const providerName = (p) => t(`admin.backups.cloud_provider_${p}`);
  const isS3 = S3_PROVIDERS.has(form.provider);
  const isOAuth = OAUTH_PROVIDERS.has(form.provider);

  const openNew = (provider) => {
    setForm(blankForm({ provider }));
    setDetailDest(null);
    setDetail({ id: null, isNew: true });
  };

  const openExisting = (d) => {
    setForm(blankForm(d));
    setDetailDest(d);
    setDetail({ id: d.id, isNew: false });
  };

  const closeDetail = () => {
    setDetail(null);
    setDetailDest(null);
    setForm(blankForm(null));
  };

  const buildPayload = () => ({
    provider: form.provider,
    enabled: !!form.enabled,
    label: form.label,
    endpoint: form.endpoint,
    bucket: form.bucket,
    prefix: form.prefix,
    region: form.region,
    // Empty ID fields mean "keep the stored one" (same rule as the
    // secret fields below) — sending "" used to wipe the stored
    // Access Key ID on every save.
    access_key_id: form.access_key_id || undefined,
    clear_access_key_id: !!form.clear_access_key_id,
    secret_access_key: form.secret_access_key || undefined,
    clear_secret_access_key: !!form.clear_secret_access_key,
    client_id: form.client_id || undefined,
    client_secret: form.client_secret || undefined,
    clear_client_secret: !!form.clear_client_secret,
    refresh_token: form.refresh_token || undefined,
    clear_refresh_token: !!form.clear_refresh_token,
    folder_id: form.folder_id,
    folder_path: form.folder_path,
  });

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    setBusy(true);
    try {
      const data = detail?.id
        ? await updateCloudDestination(detail.id, buildPayload())
        : await createCloudDestination(buildPayload());
      applyPayload(data);
      if (data.destination) {
        setDetailDest(data.destination);
        setDetail({ id: data.destination.id, isNew: false });
        setForm(blankForm(data.destination));
      }
      showToast(t('admin.backups.cloud_toast_saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.backups.cloud_toast_failed'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleTestStored = async () => {
    if (!detail?.id) return;
    setTesting(true);
    try {
      await testCloudDestination(detail.id);
      showToast(t('admin.backups.cloud_test_ok'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.backups.cloud_test_failed'), 'danger');
    } finally {
      setTesting(false);
    }
  };

  const handleUploadNow = async () => {
    if (!detail?.id) return;
    setBusy(true);
    try {
      const data = await uploadLatestToCloud(detail.id);
      applyPayload(data);
      if (detailDest) {
        const fresh = (data.destinations || []).find((x) => x.id === detailDest.id);
        if (fresh) setDetailDest(fresh);
      }
      showToast(t('admin.backups.cloud_upload_ok'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.backups.cloud_upload_failed'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleOAuthStart = async () => {
    if (!detail?.id) return;
    setBusy(true);
    try {
      const data = await startCloudOAuth(detail.id);
      if (data?.authorize_url) {
        window.open(data.authorize_url, '_blank', 'noopener');
      }
      showToast(t('admin.backups.cloud_toast_oauth_started'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.backups.cloud_toast_failed'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const askDelete = (d) => {
    setConfirmState({
      show: true,
      title: t('admin.backups.cloud_delete_title'),
      message: t('admin.backups.cloud_delete_message', { label: d.label || providerName(d.provider) }),
      onConfirm: async () => {
        setBusy(true);
        try {
          const data = await deleteCloudDestination(d.id);
          applyPayload(data);
          closeDetail();
          showToast(t('admin.backups.cloud_toast_deleted'), 'success');
        } catch (err) {
          showToast(err?.message || t('admin.backups.cloud_toast_failed'), 'danger');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const savePassphraseNow = async () => {
    setPassBusy(true);
    try {
      const data = await updateCloudEncryption({ passphrase });
      if (data?.encryption) setEncryption(data.encryption);
      setPassphrase('');
      showToast(t('admin.backups.cloud_toast_encryption_saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.backups.cloud_toast_failed'), 'danger');
    } finally {
      setPassBusy(false);
    }
  };

  const clearPassphraseNow = async () => {
    setPassBusy(true);
    try {
      const data = await updateCloudEncryption({ clear: true });
      if (data?.encryption) setEncryption(data.encryption);
      showToast(t('admin.backups.cloud_toast_encryption_saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.backups.cloud_toast_failed'), 'danger');
    } finally {
      setPassBusy(false);
    }
  };

  // Rotating or clearing the passphrase strands every archive already
  // in the cloud under the old key (they stay restorable only with
  // it) — that consequence must be confirmed explicitly, not discovered.
  const askSavePassphrase = () => {
    if (passphrase.length < 12) return;
    setConfirmState({
      show: true,
      title: t('admin.backups.cloud_passphrase_rotate_title'),
      message: encryption?.encryption_configured
        ? t('admin.backups.cloud_passphrase_rotate_message')
        : t('admin.backups.cloud_passphrase_set_message'),
      onConfirm: savePassphraseNow,
    });
  };

  const askClearPassphrase = () => {
    const anyEnabled = destinations.some((d) => d.enabled);
    setConfirmState({
      show: true,
      title: t('admin.backups.cloud_passphrase_clear_title'),
      message: t(anyEnabled
        ? 'admin.backups.cloud_passphrase_clear_message_enabled'
        : 'admin.backups.cloud_passphrase_clear_message'),
      onConfirm: clearPassphraseNow,
    });
  };

  const statusLine = (d) => {
    if (d.last_status === 'ok') {
      return (
        <span className="ui-badge ui-badge--inline ui-badge--success backup-cloud-status">
          {t('admin.backups.cloud_status_ok')}
          {d.last_backup_name ? ` · ${d.last_backup_name}` : ''}
          {d.last_success_at ? ` · ${t('admin.backups.cloud_last_ok')} ${formatBackupDate(d.last_success_at, lang)}` : ''}
          {d.last_size_bytes ? ` · ${formatBackupSize(d.last_size_bytes)}` : ''}
        </span>
      );
    }
    if (d.last_status === 'error') {
      return (
        <span className="ui-badge ui-badge--inline ui-badge--danger-soft backup-cloud-status">
          {t('admin.backups.cloud_status_error')}
          {d.last_error ? ` · ${d.last_error}` : ''}
          {d.last_attempt_at ? ` · ${t('admin.backups.cloud_last_attempt')} ${formatBackupDate(d.last_attempt_at, lang)}` : ''}
        </span>
      );
    }
    if (d.last_status === 'pending') {
      return (
        <span className="ui-badge ui-badge--inline ui-badge--warning-soft backup-cloud-status">
          {t('admin.backups.cloud_status_pending')}
          {d.last_error ? ` · ${d.last_error}` : ''}
          {d.last_attempt_at ? ` · ${t('admin.backups.cloud_last_attempt')} ${formatBackupDate(d.last_attempt_at, lang)}` : ''}
        </span>
      );
    }
    return (
      <span className="ui-muted backup-cloud-status">
        {t('admin.backups.cloud_status_never')}
        {d.last_attempt_at ? ` · ${t('admin.backups.cloud_last_attempt')} ${formatBackupDate(d.last_attempt_at, lang)}` : ''}
      </span>
    );
  };

  function renderList() {
    return (
      <>
        <section className="ui-card">
          <div className="ui-card__header">
            <h3 className="ui-subtitle">{t('admin.backups.cloud_encryption_title')}</h3>
          </div>
          <div className="ui-card__body ui-form">
            <div className="ui-form__hint">{t('admin.backups.cloud_encryption_help')}</div>
            {encryption?.encryption_configured ? (
              <div className="ui-form__hint">
                {t('admin.backups.cloud_encryption_configured', { key: encryption.key_id || '—' })}
              </div>
            ) : (
              <div className="ui-notice ui-notice--warning" role="alert">
                {t('admin.backups.cloud_encryption_missing')}
              </div>
            )}
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="backup-cloud-passphrase">
                {t('admin.backups.cloud_passphrase')}
              </label>
              <input
                id="backup-cloud-passphrase"
                type="password"
                className="ui-form__control"
                value={passphrase}
                autoComplete="new-password"
                disabled={passBusy}
                onChange={(e) => setPassphrase(e.target.value)}
              />
            </div>
            <div className="ui-actions">
              <button type="button" className="ui-btn ui-btn--primary" onClick={askSavePassphrase} disabled={passBusy || passphrase.length < 12}>
                <KeyRound size={16} aria-hidden="true" />
                <span>{t('admin.backups.cloud_encryption_set')}</span>
              </button>
              {encryption?.encryption_configured && (
                <button type="button" className="ui-btn ui-btn--danger-solid" onClick={askClearPassphrase} disabled={passBusy}>
                  <span>{t('admin.backups.cloud_encryption_clear')}</span>
                </button>
              )}
            </div>
            <div className="ui-form__hint">{t('admin.backups.cloud_encryption_db_note')}</div>
          </div>
        </section>

        <section className="ui-card">
          <div className="ui-card__header backup-cloud-list__header">
            <h3 className="ui-subtitle">{t('admin.backups.subtab_cloud')}</h3>
            <div className="backup-cloud-add" ref={addMenuRef}>
              <button
                type="button"
                className="ui-btn ui-btn--primary"
                aria-haspopup="menu"
                aria-expanded={addMenuOpen}
                onClick={() => setAddMenuOpen((open) => !open)}
              >
                <Plus size={16} aria-hidden="true" />
                <span>{t('admin.backups.cloud_add')}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {addMenuOpen && (
                <div className="ui-card backup-cloud-add__menu" role="menu">
                  {PROVIDERS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className="ui-btn ui-btn--link backup-cloud-add__item"
                      role="menuitem"
                      onClick={() => {
                        setAddMenuOpen(false);
                        openNew(p);
                      }}
                    >
                      <span>{providerName(p)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="ui-card__body backup-cloud-list">
            {loading ? (
              <ForumSpinner variant="block" labelKey="common.loading" />
            ) : destinations.length === 0 ? (
              <div className="ui-muted backups-empty">{t('admin.backups.cloud_empty')}</div>
            ) : (
              destinations.map((d) => (
                <article className="ui-card backup-cloud-card" key={d.id}>
                  <div className="backup-cloud-card__main">
                    <button type="button" className="ui-btn ui-btn--link backup-cloud-card__title" onClick={() => openExisting(d)}>
                      <CloudUpload size={18} aria-hidden="true" />
                      <span>{d.label || providerName(d.provider)}</span>
                    </button>
                    <span className="ui-muted">
                      {providerName(d.provider)}
                      {d.bucket ? ` · ${d.bucket}` : ''}
                      {d.folder_path ? ` · ${d.folder_path}` : ''}
                      {' · '}
                      {d.enabled ? (
                        <span className="ui-badge ui-badge--inline ui-badge--success">{t('admin.backups.cloud_enabled_badge')}</span>
                      ) : (
                        <span className="ui-badge ui-badge--inline ui-badge--secondary">{t('admin.backups.cloud_disabled_badge')}</span>
                      )}
                    </span>
                    {statusLine(d)}
                  </div>
                  <div className="ui-actions">
                    {d.console_url && (
                      <a className="ui-btn ui-btn--outlined ui-btn--sm" href={d.console_url} target="_blank" rel="noopener noreferrer">
                        <ExternalLink size={16} aria-hidden="true" />
                        <span>{t('admin.backups.cloud_open_storage')}</span>
                      </a>
                    )}
                    <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => openExisting(d)}>
                      <span>{t('admin.backups.cloud_section_settings')}</span>
                    </button>
                  </div>
                </article>
              ))
            )}
          </div>
        </section>

        <SpoilerCard
          id="cloud-restore"
          title={t('admin.backups.cloud_restore_title')}
          open={restoreHelpOpen}
          onToggle={() => setRestoreHelpOpen((open) => !open)}
        >
          <p className="ui-form__hint backup-cloud-restore-intro">
            {t('admin.backups.cloud_restore_help')}
          </p>
          <ol className="backup-cloud-restore-steps">
            <li>{t('admin.backups.cloud_restore_step_1')}</li>
            <li>{t('admin.backups.cloud_restore_step_2')}</li>
            <li>{t('admin.backups.cloud_restore_step_3')}</li>
            <li>{t('admin.backups.cloud_restore_step_4')}</li>
            <li>{t('admin.backups.cloud_restore_step_5')}</li>
          </ol>
          <p className="ui-form__hint backup-cloud-restore-note">
            {t('admin.backups.cloud_restore_note')}
          </p>
        </SpoilerCard>
      </>
    );
  }

  function renderDetail() {
    const title = detailDest?.label || providerName(form.provider);
    const consoleUrl = detailDest?.console_url || '';
    return (
      <div className="backup-cloud-detail">
        <div className="backup-cloud-detail__header">
          <button type="button" className="ui-btn ui-btn--outlined" onClick={closeDetail}>
            <ArrowLeft size={18} aria-hidden="true" />
            <span>{t('admin.backups.cloud_back_to_list')}</span>
          </button>
          <h4 className="ui-subtitle backup-cloud-detail__title">
            <CloudUpload size={20} aria-hidden="true" />
            <span>{title}</span>
          </h4>
          {detailDest && statusLine(detailDest)}
        </div>

        <section className="ui-card">
          <div className="ui-card__header">
            <h3 className="ui-subtitle">{t('admin.backups.cloud_section_instructions')}</h3>
          </div>
          <div className="ui-card__body">
            <p className="ui-muted backup-cloud-instructions">
              {t(`admin.backups.cloud_instructions_${form.provider}`)}
            </p>
            {isOAuth && detailDest && (
              <p className="ui-form__hint">
                {t('admin.backups.cloud_oauth_redirect_help')}{' '}
                <code className="backup-cloud-redirect">
                  {`${window.location.origin}/auth/backup-cloud-oauth`}
                </code>
              </p>
            )}
          </div>
        </section>

        <form className="ui-card" onSubmit={handleSave}>
          <div className="ui-card__header">
            <h3 className="ui-subtitle">{t('admin.backups.cloud_section_settings')}</h3>
          </div>
          <div className="ui-card__body ui-form">
            <label className="ui-switch" htmlFor="backup-cloud-enabled">
              <input
                id="backup-cloud-enabled"
                type="checkbox"
                className="ui-switch__input"
                checked={!!form.enabled}
                disabled={busy}
                onChange={(e) => setField('enabled', e.target.checked)}
              />
              <span>{t('admin.backups.cloud_enabled')}</span>
            </label>
            <div className="ui-form__hint">{t('admin.backups.cloud_enabled_help')}</div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="backup-cloud-label">
                {t('admin.backups.cloud_label')}
              </label>
              <input
                id="backup-cloud-label"
                type="text"
                className="ui-form__control"
                value={form.label}
                disabled={busy}
                onChange={(e) => setField('label', e.target.value)}
              />
              <div className="ui-form__hint">{t('admin.backups.cloud_label_help')}</div>
            </div>
            {renderProviderFields()}
            <div className="ui-form__hint">{t('admin.backups.cloud_test_note')}</div>
            <div className="backup-cloud-detail__actions">
              <span className="backup-cloud-detail__try">
                {detail?.id && (
                  <>
                    <button type="button" className="ui-btn ui-btn--outlined" onClick={handleTestStored} disabled={busy || testing}>
                      <PlugZap size={16} aria-hidden="true" />
                      <span>{testing ? t('admin.backups.saving') : t('admin.backups.cloud_test')}</span>
                    </button>
                    <button type="button" className="ui-btn ui-btn--outlined" onClick={handleUploadNow} disabled={busy}>
                      <Upload size={16} aria-hidden="true" />
                      <span>{t('admin.backups.cloud_upload_now')}</span>
                    </button>
                    {isOAuth && (
                      <button type="button" className="ui-btn ui-btn--outlined" onClick={handleOAuthStart} disabled={busy}>
                        <KeyRound size={16} aria-hidden="true" />
                        <span>{t('admin.backups.cloud_oauth_connect')}</span>
                      </button>
                    )}
                    {consoleUrl && (
                      <a className="ui-btn ui-btn--outlined" href={consoleUrl} target="_blank" rel="noopener noreferrer">
                        <ExternalLink size={16} aria-hidden="true" />
                        <span>{t('admin.backups.cloud_open_storage')}</span>
                      </a>
                    )}
                  </>
                )}
              </span>
              {detail?.id && detailDest && (
                <button type="button" className="ui-btn ui-btn--danger-solid" onClick={() => askDelete(detailDest)} disabled={busy}>
                  <Trash2 size={16} aria-hidden="true" />
                  <span>{t('admin.backups.cloud_delete')}</span>
                </button>
              )}
              <button type="submit" className="ui-btn ui-btn--primary" disabled={busy}>
                {busy ? t('admin.backups.cloud_saving') : t('admin.backups.cloud_save')}
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  function renderS3Fields() {
    return (
      <>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-endpoint">
            {t('admin.backups.cloud_endpoint')}
          </label>
          <input id="backup-cloud-endpoint" type="text" className="ui-form__control" value={form.endpoint} disabled={busy} onChange={(e) => setField('endpoint', e.target.value)} />
          <div className="ui-form__hint">{t('admin.backups.cloud_endpoint_help')}</div>
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-bucket">
            {t('admin.backups.cloud_bucket')}
          </label>
          <input id="backup-cloud-bucket" type="text" className="ui-form__control" value={form.bucket} disabled={busy} onChange={(e) => setField('bucket', e.target.value)} />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-prefix">
            {t('admin.backups.cloud_prefix')}
          </label>
          <input id="backup-cloud-prefix" type="text" className="ui-form__control" value={form.prefix} disabled={busy} onChange={(e) => setField('prefix', e.target.value)} />
          <div className="ui-form__hint">{t('admin.backups.cloud_prefix_help')}</div>
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-region">
            {t('admin.backups.cloud_region')}
          </label>
          <input id="backup-cloud-region" type="text" className="ui-form__control" value={form.region} disabled={busy} onChange={(e) => setField('region', e.target.value)} />
          <div className="ui-form__hint">{t('admin.backups.cloud_region_help')}</div>
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-access-key">
            {t('admin.backups.cloud_access_key_id')}
          </label>
          <input id="backup-cloud-access-key" type="text" className="ui-form__control" value={form.access_key_id} placeholder={detailDest?.access_key_id_masked || ''} disabled={busy} onChange={(e) => setField('access_key_id', e.target.value)} />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-secret-key">
            {t('admin.backups.cloud_secret_access_key')}
          </label>
          <input id="backup-cloud-secret-key" type="password" autoComplete="off" className="ui-form__control" value={form.secret_access_key} placeholder={detailDest?.has_secret_access_key ? detailDest.secret_access_key_masked : ''} disabled={busy || form.clear_secret_access_key} onChange={(e) => setField('secret_access_key', e.target.value)} />
          <div className="ui-form__hint">{t('admin.backups.cloud_secret_keep')}</div>
          {detailDest?.has_secret_access_key && (
            <label className="ui-switch" htmlFor="backup-cloud-clear-secret">
              <input id="backup-cloud-clear-secret" type="checkbox" className="ui-switch__input" checked={!!form.clear_secret_access_key} disabled={busy} onChange={(e) => setField('clear_secret_access_key', e.target.checked)} />
              <span>{t('admin.backups.cloud_secret_clear')}</span>
            </label>
          )}
        </div>
      </>
    );
  }

  function renderOAuthFields() {
    return (
      <>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-client-id">
            {t('admin.backups.cloud_client_id')}
          </label>
          <input id="backup-cloud-client-id" type="text" className="ui-form__control" value={form.client_id} disabled={busy} onChange={(e) => setField('client_id', e.target.value)} />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-client-secret">
            {t('admin.backups.cloud_client_secret')}
          </label>
          <input id="backup-cloud-client-secret" type="password" autoComplete="off" className="ui-form__control" value={form.client_secret} placeholder={detailDest?.has_client_secret ? '****' : ''} disabled={busy || form.clear_client_secret} onChange={(e) => setField('client_secret', e.target.value)} />
          <div className="ui-form__hint">{t('admin.backups.cloud_secret_keep')}</div>
          {detailDest?.has_client_secret && (
            <label className="ui-switch" htmlFor="backup-cloud-clear-client">
              <input id="backup-cloud-clear-client" type="checkbox" className="ui-switch__input" checked={!!form.clear_client_secret} disabled={busy} onChange={(e) => setField('clear_client_secret', e.target.checked)} />
              <span>{t('admin.backups.cloud_secret_clear')}</span>
            </label>
          )}
        </div>
        {form.provider === 'google_drive' && (
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="backup-cloud-folder-id">
              {t('admin.backups.cloud_folder_id')}
            </label>
            <input id="backup-cloud-folder-id" type="text" className="ui-form__control" value={form.folder_id} disabled={busy} onChange={(e) => setField('folder_id', e.target.value)} />
            <div className="ui-form__hint">{t('admin.backups.cloud_folder_id_help')}</div>
          </div>
        )}
        {form.provider === 'yandex_disk' && (
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="backup-cloud-folder-path">
              {t('admin.backups.cloud_folder_path')}
            </label>
            <input id="backup-cloud-folder-path" type="text" className="ui-form__control" value={form.folder_path} disabled={busy} onChange={(e) => setField('folder_path', e.target.value)} />
            <div className="ui-form__hint">{t('admin.backups.cloud_folder_path_help')}</div>
          </div>
        )}
        <div className="ui-form__hint">
          {detailDest?.has_refresh_token
            ? t('admin.backups.cloud_oauth_connected')
            : t('admin.backups.cloud_oauth_not_connected')}
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="backup-cloud-refresh-token">
            {t('admin.backups.cloud_refresh_token_manual')}
          </label>
          <input id="backup-cloud-refresh-token" type="password" autoComplete="off" className="ui-form__control" value={form.refresh_token} placeholder={detailDest?.has_refresh_token ? '****' : ''} disabled={busy || form.clear_refresh_token} onChange={(e) => setField('refresh_token', e.target.value)} />
          <div className="ui-form__hint">{t('admin.backups.cloud_refresh_token_manual_help')}</div>
          {detailDest?.has_refresh_token && (
            <label className="ui-switch" htmlFor="backup-cloud-clear-refresh">
              <input id="backup-cloud-clear-refresh" type="checkbox" className="ui-switch__input" checked={!!form.clear_refresh_token} disabled={busy} onChange={(e) => setField('clear_refresh_token', e.target.checked)} />
              <span>{t('admin.backups.cloud_refresh_token_clear')}</span>
            </label>
          )}
        </div>
      </>
    );
  }

  function renderProviderFields() {
    if (isS3) return renderS3Fields();
    if (isOAuth) return renderOAuthFields();
    return null;
  }

  return (
    <div className="backup-cloud-tab">
      <div className="backups-header">
        <div>
          <h2 className="ui-title backups-header__title">{t('admin.backups.cloud_title')}</h2>
          <p className="ui-muted backups-header__desc">{t('admin.backups.cloud_desc')}</p>
        </div>
      </div>
      {loading ? (
        <ForumSpinner variant="block" labelKey="common.loading" />
      ) : error ? (
        <ErrorCard error={error} onRetry={refresh} />
      ) : detail ? renderDetail() : renderList()}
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

