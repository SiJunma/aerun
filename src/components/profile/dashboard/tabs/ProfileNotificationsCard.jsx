import React, { useState } from 'react';
import { Bell, Mail, Volume2, Save } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { usePushNotifications } from '../../../../hooks/usePushNotifications';
import { playNotificationSound } from '../../../../utils/notificationSound';
import { formatDeviceLabel } from '../../../../utils/userAgent';
import ForumSpinner from '../../../common/ForumSpinner';
import { NOTIFICATIONS_TAB_KEYS } from '../../hooks/useProfileForm';

/**
 * ProfileNotificationsCard — owner-only in-app notifications, email alerts,
 * sound volume + test, and Web Push device subscriptions.
 */
const ProfileNotificationsCard = ({ formState }) => {
  const { t } = useI18n();
  const { hasPermission, PERMISSIONS } = useAuth();
  const {
    accountFormData,
    updateField,
    savingAccount,
    isDirtyForKeys,
    saveNotificationsTab,
  } = formState;

  const {
    supported: pushSupported,
    subscribing: pushSubscribing,
    subscribedThisDevice: pushSubscribedThisDevice,
    devices: pushDevices,
    currentEndpoint: pushCurrentEndpoint,
    subscribe: pushSubscribe,
    unsubscribe: pushUnsubscribe,
    sendTestPush: pushSendTest,
    testing: pushTesting,
    error: pushError,
  } = usePushNotifications();

  const [pushTestResult, setPushTestResult] = useState(null);
  const isDirty = isDirtyForKeys(NOTIFICATIONS_TAB_KEYS);

  const canSeeRegNotif = hasPermission(PERMISSIONS.APPROVE_USERS)
    || hasPermission(PERMISSIONS.BAN_USERS)
    || hasPermission(PERMISSIONS.DELETE_USERS);

  const handleSubmit = (e) => {
    e.preventDefault();
    saveNotificationsTab();
  };

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.nav.notifications')}</h2>
        {isDirty && <span className="profile-dirty-badge">{t('profile.unsaved_changes')}</span>}
      </header>
      <div className="ui-card__body">
        <form className="ui-form" onSubmit={handleSubmit}>
          <div className="profile-section-heading">
            <Bell size={16} aria-hidden="true" />
            <span>{t('profile.notifications_section')}</span>
          </div>
          <p className="ui-form__hint">{t('profile.notif_section_desc')}</p>

          <div className="ui-stack ui-stack--switch">
            {[
              ['notif_topic_reply', 'notif-topic-reply-switch', 'profile.notif_topic_reply'],
              ['notif_post_quoted', 'notif-post-quoted-switch', 'profile.notif_post_quoted'],
              ['notif_reputation', 'notif-reputation-switch', 'profile.notif_reputation'],
              ['notif_post_reaction', 'notif-post-reaction-switch', 'profile.notif_post_reaction'],
              ...(canSeeRegNotif
                ? [['notif_new_registration', 'notif-new-registration-switch', 'profile.notif_new_registration']]
                : []),
            ].map(([field, id, labelKey]) => (
              <label key={field} className="ui-switch" htmlFor={id}>
                <input
                  id={id}
                  type="checkbox"
                  className="ui-switch__input"
                  checked={accountFormData[field]}
                  onChange={(e) => updateField(field, e.target.checked)}
                />
                <span>{t(labelKey)}</span>
              </label>
            ))}
          </div>

          <hr className="profile-divider" />
          <div className="profile-section-heading">
            <Mail size={16} aria-hidden="true" />
            <span>{t('profile.email_notif_title')}</span>
          </div>
          <p className="ui-form__hint">{t('profile.email_notif_desc')}</p>

          <div className="ui-stack ui-stack--switch">
            <label className="ui-switch" htmlFor="email-notif-dms-switch">
              <input
                id="email-notif-dms-switch"
                type="checkbox"
                className="ui-switch__input"
                checked={accountFormData.email_notif_dms}
                onChange={(e) => updateField('email_notif_dms', e.target.checked)}
              />
              <span>{t('profile.email_notif_dms')}</span>
            </label>
            <label className="ui-switch" htmlFor="email-notif-replies-switch">
              <input
                id="email-notif-replies-switch"
                type="checkbox"
                className="ui-switch__input"
                checked={accountFormData.email_notif_topic_replies}
                onChange={(e) => updateField('email_notif_topic_replies', e.target.checked)}
              />
              <span>{t('profile.email_notif_topic_replies')}</span>
            </label>
            <label className="ui-switch" htmlFor="email-notif-announcements-switch">
              <input
                id="email-notif-announcements-switch"
                type="checkbox"
                className="ui-switch__input"
                checked={accountFormData.email_notif_announcements}
                onChange={(e) => updateField('email_notif_announcements', e.target.checked)}
              />
              <span>{t('profile.email_notif_announcements')}</span>
            </label>
          </div>

          <hr className="profile-divider" />
          <div className="profile-section-heading">
            <Volume2 size={16} aria-hidden="true" />
            <span>{t('profile.sound_section')}</span>
          </div>

          <label className="ui-switch" htmlFor="sound-enabled-switch">
            <input
              id="sound-enabled-switch"
              type="checkbox"
              className="ui-switch__input"
              checked={accountFormData.soundEnabled}
              onChange={(e) => updateField('soundEnabled', e.target.checked)}
            />
            <span>{t('profile.sound_enabled')}</span>
          </label>

          {accountFormData.soundEnabled && (
            <div className="profile-sound-slider">
              <div className="profile-split">
                <label htmlFor="sound-volume-range" className="ui-form__label">
                  {t('profile.sound_volume')}
                </label>
                <span className="ui-muted">{accountFormData.soundVolume}%</span>
              </div>
              <input
                id="sound-volume-range"
                type="range"
                className="profile-range"
                min={1}
                max={100}
                step={1}
                value={accountFormData.soundVolume}
                onChange={(e) => updateField('soundVolume', Number(e.target.value))}
              />
              <div className="profile-split ui-muted">
                <span>1%</span>
                <span>100%</span>
              </div>
            </div>
          )}

          <div>
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              onClick={() => playNotificationSound(accountFormData.soundEnabled ? accountFormData.soundVolume : 40)}
            >
              <Volume2 size={14} />
              <span>{t('profile.sound_test')}</span>
            </button>
          </div>

          <hr className="profile-divider" />
          <div className="profile-section-heading">
            <Bell size={16} aria-hidden="true" />
            <span>{t('profile.push_notifications_title')}</span>
          </div>
          <p className="ui-form__hint">{t('profile.push_notifications_desc')}</p>

          <div className="ui-stack ui-stack--switch">
            <label className="ui-switch" htmlFor="push-notifications-enabled-switch">
              <input
                id="push-notifications-enabled-switch"
                type="checkbox"
                className="ui-switch__input"
                checked={accountFormData.push_notifications_enabled}
                onChange={(e) => updateField('push_notifications_enabled', e.target.checked)}
              />
              <span>{t('profile.push_notifications_enabled')}</span>
            </label>
            <label className="ui-switch" htmlFor="push-notifications-unfocused-switch">
              <input
                id="push-notifications-unfocused-switch"
                type="checkbox"
                className="ui-switch__input"
                checked={accountFormData.push_notifications_unfocused}
                onChange={(e) => updateField('push_notifications_unfocused', e.target.checked)}
              />
              <span>{t('profile.push_notifications_unfocused')}</span>
            </label>
            <span className="ui-form__hint">{t('profile.push_notifications_unfocused_help')}</span>
          </div>

          <div className="profile-push-devices">
            <div className="ui-form__label">{t('profile.push_devices_title')}</div>
            {pushDevices.length > 0 ? (
              <div className="profile-device-list">
                {pushDevices.map((device) => (
                  <div key={device.id} className="profile-device-row">
                    <div className="profile-device-row__name">
                      <span>{formatDeviceLabel(device.user_agent) || t('profile.push_unknown_device')}</span>
                      {device.endpoint === pushCurrentEndpoint && (
                        <span className="profile-badge profile-badge--primary">
                          {t('profile.push_this_device')}
                        </span>
                      )}
                    </div>
                    <span className="profile-badge profile-badge--success">
                      {t('profile.push_device_active')}
                    </span>
                    <button
                      type="button"
                      className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm"
                      onClick={() => pushUnsubscribe(device.id)}
                    >
                      {t('common.remove')}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="ui-muted">{t('profile.push_no_devices')}</p>
            )}
          </div>

          {!pushSupported && <p className="ui-form__hint">{t('profile.push_not_supported')}</p>}
          {pushError && <div className="ui-notice ui-notice--danger">{pushError}</div>}

          <div className="ui-actions">
            {!pushSubscribedThisDevice && (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                disabled={pushSubscribing || !pushSupported}
                onClick={pushSubscribe}
              >
                {t('profile.push_subscribe_btn')}
              </button>
            )}
            {pushDevices.length > 0 && (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                disabled={pushTesting}
                onClick={async () => {
                  const res = await pushSendTest(t('profile.push_test_title'), t('profile.push_test_body'));
                  setPushTestResult(res);
                }}
              >
                {t('profile.push_test_btn')}
              </button>
            )}
          </div>

          {pushTestResult && (
            pushTestResult.results && pushTestResult.results.length > 0 ? (
              <ul className="profile-push-results">
                {pushTestResult.results.map((r) => {
                  const device = pushDevices.find((d) => d.id === r.id);
                  const label = device
                    ? (formatDeviceLabel(device.user_agent) || t('profile.push_unknown_device'))
                    : t('profile.push_unknown_device');
                  return (
                    <li key={r.id} className={r.sent ? 'is-sent' : 'is-failed'}>
                      {label} —{' '}
                      {r.sent
                        ? t('profile.push_test_device_sent')
                        : (r.code === 'dead'
                          ? t('profile.push_test_device_dead')
                          : t('profile.push_test_device_failed', { error: r.error || t('profile.push_err_unknown_subscribe') }))}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="ui-notice ui-notice--danger">
                {t('profile.push_test_failed', { error: pushTestResult.error || t('profile.push_err_unknown_subscribe') })}
              </div>
            )
          )}

          <hr className="profile-divider" />
          <div className="ui-actions">
            <button type="submit" className="ui-btn ui-btn--primary" disabled={savingAccount}>
              {savingAccount ? (
                <>
                  <ForumSpinner size="sm" />
                  <span>{t('common.loading')}</span>
                </>
              ) : (
                <>
                  <Save size={16} />
                  <span>{t('common.save')}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
};

export default ProfileNotificationsCard;
