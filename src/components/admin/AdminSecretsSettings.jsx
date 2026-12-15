import React, { useState, useEffect, useCallback } from 'react';
import { KeyRound, RefreshCw } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { fetchAdminSecrets, updateAdminSecrets, downloadGeoIPDatabase } from '../../api/admin';
import ErrorCard from '../common/ErrorCard';
import ForumSpinner from '../common/ForumSpinner';
import { CustomSelect } from '../common/CustomSelect';
import SpoilerCard from '../common/SpoilerCard';

export default function AdminSecretsSettings() {
  const { t } = useI18n();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [downloadingGeoIP, setDownloadingGeoIP] = useState(false);
  // Which spoiler cards are open (id -> bool). All start closed, like
  // Default Settings: the admin sees every section at once and opens only
  // the one they need.
  const [openCards, setOpenCards] = useState({});
  const toggleCard = useCallback((id) => {
    setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const [snapshot, setSnapshot] = useState(null);
  const [maxmindKey, setMaxmindKey] = useState('');
  const [smtpEnabled, setSmtpEnabled] = useState(false);
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('');
  const [smtpUsername, setSmtpUsername] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpAuthMethod, setSmtpAuthMethod] = useState('PLAIN');
  const [smtpTls, setSmtpTls] = useState(true);
  const [mailSenderAddress, setMailSenderAddress] = useState('');
  const [mailSenderName, setMailSenderName] = useState('');
  const [ipHashSalt, setIpHashSalt] = useState('');

  const applySnapshot = useCallback((s) => {
    if (!s) return;
    setSnapshot(s);
    setMaxmindKey('');
    setSmtpEnabled(Boolean(s.smtp_enabled));
    setSmtpHost(s.smtp_host || '');
    setSmtpPort(s.smtp_port ? String(s.smtp_port) : '');
    setSmtpUsername(s.smtp_username || '');
    setSmtpPassword('');
    setSmtpAuthMethod(s.smtp_auth_method || 'PLAIN');
    setSmtpTls(s.smtp_tls ?? true);
    setMailSenderAddress(s.mail_sender_address || '');
    setMailSenderName(s.mail_sender_name || '');
    setIpHashSalt('');
  }, []);

  const loadSecrets = useCallback(async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const data = await fetchAdminSecrets();
      applySnapshot(data?.secrets);
    } catch (err) {
      setFetchError(err);
    } finally {
      setLoading(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    loadSecrets();
  }, [loadSecrets]);

  // Per-section save: only this card's payload is sent, and only the
  // snapshot refreshes — staged secret inputs in OTHER cards stay as
  // typed. (The old whole-form save reset every secret input at once,
  // which would have wiped a key typed in another card.)
  const saveSecrets = async (payload, clear) => {
    setSaving(true);
    try {
      const res = await updateAdminSecrets(payload);
      if (res?.secrets) setSnapshot(res.secrets);
      clear?.();
      showToast(t('admin.settings.secrets_saved', 'Secrets & integration settings saved!'), 'success');
    } catch (err) {
      showToast(err.message || t('admin.settings.error', 'Error saving settings'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handleClearField = (clearPayload, clear) => saveSecrets(clearPayload, clear);

  const handleDownloadGeoIP = async () => {
    setDownloadingGeoIP(true);
    try {
      const res = await downloadGeoIPDatabase();
      setSnapshot((prev) => ({
        ...(prev || {}),
        geoip_db_exists: Boolean(res?.geoip_db_exists),
        geoip_updated_at: res?.geoip_updated_at || prev?.geoip_updated_at || '',
      }));
      showToast(t('admin.settings.geoip_download_success', 'GeoLite2-City database updated and activated!'), 'success');
    } catch (err) {
      showToast(err.message || t('admin.settings.geoip_download_error', 'Failed to update GeoIP database'), 'danger');
    } finally {
      setDownloadingGeoIP(false);
    }
  };

  const mailDisabledByEnv = snapshot?.mail_mode === 'disabled';

  return (
    <div className="ui-card ui-card--spacing">
      <div className="ui-card__header admin-settings__head">
        <div className="admin-settings__head-title">
          <KeyRound size={18} className="admin-settings__head-icon" />
          <h5 className="admin-settings__head-title-text">{t('admin.settings.secrets_section', 'Secrets & Integrations')}</h5>
        </div>
      </div>

      <div className="ui-card__body">
        <p className="admin-settings__intro">
          {t('admin.settings.secrets_help', 'API keys and credentials are stored securely in the database (admin-only). They are never exposed in public settings or env files.')}
        </p>

        {loading ? (
          <ForumSpinner variant="block" labelKey="common.loading" />
        ) : fetchError ? (
          <ErrorCard error={fetchError} onRetry={loadSecrets} />
        ) : (
          <div className="ui-stack ui-stack--cards">
            {/* 1. MaxMind GeoIP */}
            <SpoilerCard
              id="maxmind"
              title={t('admin.settings.maxmind_title', 'GeoIP (MaxMind GeoLite2-City)')}
              open={!!openCards.maxmind}
              onToggle={() => toggleCard('maxmind')}
              onSave={() => saveSecrets(
                { maxmind_license_key: maxmindKey.trim() },
                () => setMaxmindKey('')
              )}
              saving={saving}
              saveDisabled={!maxmindKey.trim()}
              headerExtra={(
                <span className={snapshot?.has_maxmind_license_key ? 'admin-settings__badge admin-settings__badge--success' : 'admin-settings__badge admin-settings__badge--secondary'}>
                  {snapshot?.has_maxmind_license_key
                    ? `${t('admin.settings.secrets_configured', 'Configured')}: ${snapshot.maxmind_license_key_masked}`
                    : t('admin.settings.secrets_not_set', 'Not set')}
                </span>
              )}
            >
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="secrets-maxmind-key">{t('admin.settings.maxmind_key_label', 'MaxMind License Key')}</label>
                <input
                  id="secrets-maxmind-key"
                  className="ui-form__control"
                  type="password"
                  autoComplete="new-password"
                  placeholder={snapshot?.has_maxmind_license_key ? t('admin.settings.secrets_keep_placeholder', 'Leave blank to keep current value') : ''}
                  value={maxmindKey}
                  onChange={(e) => setMaxmindKey(e.target.value)}
                />
                <div className="admin-settings__help">
                  {t('admin.settings.maxmind_key_help', 'Used exclusively on the server to download and update GeoLite2-City.mmdb. To get a key: sign up for GeoLite in your MaxMind account, then open Manage License Keys, generate a new key, and copy it immediately — it is shown only once.')}
                </div>
              </div>

              {snapshot?.has_maxmind_license_key && (
                <div>
                  <button
                    type="button"
                    className="ui-btn ui-btn--outline-secondary ui-btn--sm"
                    disabled={saving}
                    onClick={() => handleClearField({ clear_maxmind_license_key: true })}
                  >
                    {t('admin.settings.secrets_clear_btn', 'Clear')}
                  </button>
                </div>
              )}

              <div className="admin-settings__geoip-row">
                <div className="admin-settings__geoip-status">
                  {snapshot?.geoip_db_exists ? (
                    <span className="admin-settings__geoip-ok">
                      {t('admin.settings.geoip_db_ready', 'GeoIP database installed')}
                      {snapshot?.geoip_updated_at
                        ? ` (${t('admin.settings.geoip_updated_at', 'Last updated')}: ${new Date(snapshot.geoip_updated_at).toLocaleString()})`
                        : ''}
                    </span>
                  ) : (
                    <span>{t('admin.settings.geoip_db_missing', 'GeoIP database not installed yet (locations show XX / Unknown)')}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="ui-btn ui-btn--outline-primary ui-btn--sm"
                  disabled={downloadingGeoIP || !snapshot?.has_maxmind_license_key}
                  onClick={handleDownloadGeoIP}
                >
                  <RefreshCw size={15} />
                  {downloadingGeoIP
                    ? t('admin.settings.geoip_downloading', 'Updating...')
                    : t('admin.settings.geoip_download_btn', 'Update GeoIP DB')}
                </button>
              </div>
            </SpoilerCard>


            {/* Google OAuth2 moved to the Providers tab (Sprint 7) — one home for sign-in providers. */}

            {/* 3. SMTP Relay */}
            <SpoilerCard
              id="smtp"
              title={t('admin.settings.smtp_title', 'SMTP Mail Relay')}
              open={!!openCards.smtp}
              onToggle={() => toggleCard('smtp')}
              onSave={() => saveSecrets(
                {
                  smtp_enabled: smtpEnabled,
                  smtp_host: smtpHost.trim(),
                  smtp_port: smtpPort ? parseInt(smtpPort, 10) || 0 : 0,
                  smtp_username: smtpUsername.trim(),
                  smtp_auth_method: smtpAuthMethod || 'PLAIN',
                  smtp_tls: smtpTls,
                  mail_sender_address: mailSenderAddress.trim(),
                  mail_sender_name: mailSenderName.trim(),
                  ...(smtpPassword ? { smtp_password: smtpPassword } : {}),
                },
                () => setSmtpPassword('')
              )}
              saving={saving}
              saveDisabled={mailDisabledByEnv}
              headerExtra={(
                <span className={mailDisabledByEnv ? 'admin-settings__badge admin-settings__badge--warning' : 'admin-settings__badge admin-settings__badge--info'}>
                  {t('admin.settings.smtp_mode_label', 'Mail Mode')}: {snapshot?.mail_mode || 'dashboard'}
                </span>
              )}
            >
              {mailDisabledByEnv && (
                <div className="ui-notice ui-notice--warning admin-settings__notice">
                  {t('admin.settings.smtp_disabled_hint', 'Outgoing mail is disabled by server environment (AERUN_MAIL_MODE=disabled).')}
                </div>
              )}

              <label className={`ui-switch admin-settings__switch${mailDisabledByEnv ? ' ui-switch--disabled' : ''}`} htmlFor="smtp-enabled-switch">
                <input
                  type="checkbox"
                  id="smtp-enabled-switch"
                  className="ui-switch__input"
                  checked={smtpEnabled}
                  disabled={mailDisabledByEnv}
                  onChange={(e) => setSmtpEnabled(e.target.checked)}
                />
                {t('admin.settings.smtp_enabled', 'Enable SMTP delivery')}
              </label>

              <div className="admin-settings__smtp-grid">
                <div className="admin-settings__smtp-grid--wide">
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="secrets-smtp-host">{t('admin.settings.smtp_host', 'SMTP Host')}</label>
                    <input
                  id="secrets-smtp-host"
                      className="ui-form__control"
                      type="text"
                      disabled={mailDisabledByEnv}
                      value={smtpHost}
                      onChange={(e) => setSmtpHost(e.target.value)}
                    />
                  </div>
                </div>
                <div className="admin-settings__smtp-grid--narrow">
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="secrets-smtp-port">{t('admin.settings.smtp_port', 'SMTP Port')}</label>
                    <input
                  id="secrets-smtp-port"
                      className="ui-form__control"
                      type="number"
                      min="0"
                      max="65535"
                      disabled={mailDisabledByEnv}
                      value={smtpPort}
                      onChange={(e) => setSmtpPort(e.target.value)}
                    />
                  </div>
                </div>
                <div className="admin-settings__smtp-grid--half">
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="secrets-smtp-username">{t('admin.settings.smtp_username', 'SMTP Username')}</label>
                    <input
                  id="secrets-smtp-username"
                      className="ui-form__control"
                      type="text"
                      disabled={mailDisabledByEnv}
                      value={smtpUsername}
                      onChange={(e) => setSmtpUsername(e.target.value)}
                    />
                  </div>
                </div>
                <div className="admin-settings__smtp-grid--half">
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="secrets-smtp-password">
                      {t('admin.settings.smtp_password', 'SMTP Password')}
                      {snapshot?.has_smtp_password ? ` (${snapshot.smtp_password_masked})` : ''}
                    </label>
                    <input
                  id="secrets-smtp-password"
                      className="ui-form__control"
                      type="password"
                      autoComplete="new-password"
                      disabled={mailDisabledByEnv}
                      placeholder={snapshot?.has_smtp_password ? t('admin.settings.secrets_keep_placeholder', 'Leave blank to keep current value') : ''}
                      value={smtpPassword}
                      onChange={(e) => setSmtpPassword(e.target.value)}
                    />
                  </div>
                </div>
                <div className="admin-settings__smtp-grid--narrow">
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="secrets-smtp-auth-method">{t('admin.settings.smtp_auth_method', 'Auth Method')}</label>
                    <CustomSelect
                      id="secrets-smtp-auth-method"
                      disabled={mailDisabledByEnv}
                      value={smtpAuthMethod}
                      onChange={(next) => setSmtpAuthMethod(next)}
                      ariaLabel={t('admin.settings.smtp_auth_method', 'Auth Method')}
                      options={[
                        { value: 'PLAIN', label: 'PLAIN' },
                        { value: 'LOGIN', label: 'LOGIN' },
                      ]}
                    />
                  </div>
                </div>
                <div className="admin-settings__smtp-grid--narrow">
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="secrets-mail-sender-address">{t('admin.settings.mail_sender_address', 'Sender Email Address')}</label>
                    <input
                  id="secrets-mail-sender-address"
                      className="ui-form__control"
                      type="email"
                      disabled={mailDisabledByEnv}
                      value={mailSenderAddress}
                      onChange={(e) => setMailSenderAddress(e.target.value)}
                    />
                  </div>
                </div>
                <div className="admin-settings__smtp-grid--narrow">
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="secrets-mail-sender-name">{t('admin.settings.mail_sender_name', 'Sender Display Name')}</label>
                    <input
                  id="secrets-mail-sender-name"
                      className="ui-form__control"
                      type="text"
                      disabled={mailDisabledByEnv}
                      value={mailSenderName}
                      onChange={(e) => setMailSenderName(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <label className={`ui-switch${mailDisabledByEnv ? ' ui-switch--disabled' : ''}`} htmlFor="smtp-tls-switch">
                <input
                  type="checkbox"
                  id="smtp-tls-switch"
                  className="ui-switch__input"
                  disabled={mailDisabledByEnv}
                  checked={smtpTls}
                  onChange={(e) => setSmtpTls(e.target.checked)}
                />
                {t('admin.settings.smtp_tls', 'Use TLS')}
              </label>
            </SpoilerCard>

            {/* 4. Telemetry IP Hash Salt */}
            <SpoilerCard
              id="ip-hash-salt"
              title={t('admin.settings.ip_hash_salt_title', 'Telemetry IP Hash Salt')}
              open={!!openCards['ip-hash-salt']}
              onToggle={() => toggleCard('ip-hash-salt')}
              onSave={() => saveSecrets(
                { ip_hash_salt: ipHashSalt.trim() },
                () => setIpHashSalt('')
              )}
              saving={saving}
              saveDisabled={!ipHashSalt.trim()}
              headerExtra={(
                <span className={snapshot?.has_ip_hash_salt ? 'admin-settings__badge admin-settings__badge--success' : 'admin-settings__badge admin-settings__badge--secondary'}>
                  {snapshot?.has_ip_hash_salt
                    ? `${t('admin.settings.secrets_configured', 'Configured')}: ${snapshot.ip_hash_salt_masked}`
                    : t('admin.settings.secrets_not_set', 'Not set')}
                </span>
              )}
            >
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="secrets-ip-hash-salt">{t('admin.settings.ip_hash_salt_label', 'Custom IP Hash Salt (optional)')}</label>
                <input
                  id="secrets-ip-hash-salt"
                  className="ui-form__control"
                  type="password"
                  autoComplete="new-password"
                  placeholder={snapshot?.has_ip_hash_salt ? t('admin.settings.secrets_keep_placeholder', 'Leave blank to keep current value') : ''}
                  value={ipHashSalt}
                  onChange={(e) => setIpHashSalt(e.target.value)}
                />
                <div className="admin-settings__help">
                  {t('admin.settings.ip_hash_salt_help', 'Optional HMAC salt for IP anonymization hashes. Leave blank to keep existing.')}
                </div>
              </div>
            </SpoilerCard>
          </div>
        )}
      </div>
    </div>
  );
}
