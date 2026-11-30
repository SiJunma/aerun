import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';
import { sendApi } from '../api/pocketbase';

const VAPID_PUBLIC_KEY_URL = '/api/aerun/me/push/vapid-public-key';
const SUBSCRIBE_URL = '/api/aerun/me/push/subscribe';
const UNSUBSCRIBE_URL = '/api/aerun/me/push/subscribe';
const SUBSCRIPTIONS_URL = '/api/aerun/me/push/subscriptions';
const TEST_PUSH_URL = '/api/aerun/me/push/test';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

// `navigator.serviceWorker.ready` never resolves when the worker fails to
// activate — without a timeout a tap on Subscribe hangs forever with no
// feedback (reported on mobile: button pressed, nothing happens). The
// rejection lands in the caller's catch and surfaces as a visible error.
// The message comes from the caller: this helper lives outside the hook
// and cannot use i18n itself.
async function serviceWorkerReady(timeoutMessage, timeoutMs = 10000) {
  let timer;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * usePushNotifications manages Web Push subscription for the current user.
 *
 * Returns:
 *   { supported, subscribing, subscribed, subscribedThisDevice, devices, currentEndpoint, subscribe, unsubscribe, sendTestPush, testing, error }
 *
 *   supported   — boolean, true if the browser supports Push API + PushManager
 *   subscribing — boolean, true while a subscribe/unsubscribe call is in flight
 *   subscribed  — boolean, true if at least one device is registered
 *   subscribedThisDevice — boolean, true if THIS browser is among the
 *     registered devices (drives the Subscribe button: it must hide once
 *     this device is subscribed, but stay for a device that never was,
 *     even when another device already is)
 *   devices     — array of { id, endpoint, user_agent, created, updated }
 *   currentEndpoint — endpoint of THIS browser's push subscription, if
 *     any (drives the "This device" chip in the devices table)
 *   subscribe() — requests permission and subscribes the current device
 *   unsubscribe() — removes a device subscription by id or endpoint
 *   sendTestPush(title, body) — debug: sends a test push to ALL of the
 *     caller's subscriptions, bypassing the offline-only gate, and returns
 *     { sent, failed, error } so the caller can show what happened
 *   testing     — boolean, true while a test push is in flight
 *   error       — last error message, if any
 */
export function usePushNotifications() {
  const { user } = useAuth();
  // Error strings must follow the UI language: they used to be hardcoded
  // Russian, so an English interface showed a Russian error.
  const { t } = useI18n();
  const [supported, setSupported] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [devices, setDevices] = useState([]);
  const [currentEndpoint, setCurrentEndpoint] = useState(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setSupported(
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
    );
  }, []);

  // The endpoint of THIS browser's push subscription, if any. `subscribed`
  // only says some device is registered; the Subscribe button must depend on
  // whether this device is one of them, or it would vanish on a phone that
  // never subscribed just because the desktop did — and it must vanish here
  // once this device is subscribed, or the button keeps firing subscribe
  // calls for a device that is already in the list.
  const refreshCurrentSubscription = useCallback(async () => {
    if (!supported) return;
    try {
      const registration = await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.getSubscription();
      setCurrentEndpoint(sub ? sub.endpoint : null);
    } catch {
      setCurrentEndpoint(null);
    }
  }, [supported]);

  useEffect(() => {
    refreshCurrentSubscription();
  }, [refreshCurrentSubscription]);

  const subscribedThisDevice =
    currentEndpoint != null && devices.some((d) => d.endpoint === currentEndpoint);

  const loadDevices = useCallback(async () => {
    if (!user || !supported) return;
    try {
      const data = await sendApi(SUBSCRIPTIONS_URL);
      setDevices(data.items || []);
      setSubscribed((data.items || []).length > 0);
    } catch (err) {
      console.warn('[usePushNotifications] loadDevices failed:', err);
    }
  }, [user, supported]);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  const subscribe = useCallback(async () => {
    if (!supported || !user) {
      setError(t('profile.push_err_unsupported'));
      return false;
    }

    setSubscribing(true);
    setError(null);

    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setError(t('profile.push_err_permission'));
        return false;
      }

      let publicKey;
      try {
        ({ publicKey } = await sendApi(VAPID_PUBLIC_KEY_URL));
      } catch (err) {
        console.warn('[usePushNotifications] VAPID key fetch failed:', err);
        setError(t('profile.push_err_vapid_fetch'));
        return false;
      }
      if (!publicKey) {
        setError(t('profile.push_err_vapid_missing'));
        return false;
      }

      const registration = await serviceWorkerReady(t('profile.push_err_sw_timeout'));
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });

      try {
        await sendApi(SUBSCRIBE_URL, {
          method: 'POST',
          body: {
            endpoint: subscription.endpoint,
            p256dhKey: btoa(
              String.fromCharCode(...new Uint8Array(subscription.getKey('p256dh')))
            ),
            authKey: btoa(
              String.fromCharCode(...new Uint8Array(subscription.getKey('auth')))
            ),
            userAgent: navigator.userAgent,
          },
        });
      } catch (err) {
        console.warn('[usePushNotifications] subscribe failed:', err);
        setError(t('profile.push_err_server_register'));
        return false;
      }

      await loadDevices();
      refreshCurrentSubscription();
      return true;
    } catch (err) {
      console.error('[usePushNotifications] subscribe failed:', err);
      setError(err.message || t('profile.push_err_unknown_subscribe'));
      return false;
    } finally {
      setSubscribing(false);
    }
  }, [user, supported, loadDevices, refreshCurrentSubscription, t]);

  const unsubscribe = useCallback(async (idOrEndpoint) => {
    if (!user) return false;

    setSubscribing(true);
    setError(null);

    try {
      try {
        if (idOrEndpoint && idOrEndpoint.startsWith('http')) {
          await sendApi(UNSUBSCRIBE_URL, {
            method: 'DELETE',
            body: { endpoint: idOrEndpoint },
          });
        } else {
          await sendApi(`${SUBSCRIPTIONS_URL}/${idOrEndpoint}`, {
            method: 'DELETE',
          });
        }
      } catch (err) {
        console.warn('[usePushNotifications] unsubscribe failed:', err);
        setError(t('profile.push_err_unsubscribe'));
        return false;
      }

      const registration = await serviceWorkerReady(t('profile.push_err_sw_timeout'));
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        if (idOrEndpoint && idOrEndpoint.startsWith('http')) {
          if (subscription.endpoint === idOrEndpoint) {
            await subscription.unsubscribe();
          }
        } else {
          await subscription.unsubscribe();
        }
      }

      await loadDevices();
      refreshCurrentSubscription();
      return true;
    } catch (err) {
      console.error('[usePushNotifications] unsubscribe failed:', err);
      setError(err.message || t('profile.push_err_unknown_unsubscribe'));
      return false;
    } finally {
      setSubscribing(false);
    }
  }, [user, loadDevices, refreshCurrentSubscription, t]);

  const sendTestPush = useCallback(async (title, body) => {
    if (!user) return { sent: 0, failed: 0, error: t('profile.push_err_unsupported') };
    setTesting(true);
    try {
      const data = await sendApi(TEST_PUSH_URL, {
        method: 'POST',
        body: { title, body },
      });
      return {
        sent: data.sent || 0,
        failed: data.failed || 0,
        error: data.last_error || null,
        results: Array.isArray(data.results) ? data.results : [],
      };
    } catch (err) {
      return { sent: 0, failed: 0, error: err.message || t('profile.push_err_unknown_subscribe'), results: [] };
    } finally {
      setTesting(false);
    }
  }, [user, t]);

  return {
    supported,
    subscribing,
    subscribed,
    subscribedThisDevice,
    devices,
    currentEndpoint,
    subscribe,
    unsubscribe,
    sendTestPush,
    testing,
    error,
  };
}

export default usePushNotifications;