/* eslint-disable react-refresh/only-export-components, react-hooks/set-state-in-effect */
// set-state-in-effect: the guard below is an external subscription whose
// unsubscribed reset (a sign-out blanking the badge) is expressed as a state
// reset. It is not derived state — the counts only arrive asynchronously from
// the RTDB subscription — so resetting during render would fight the pending
// callback. Same call as I18nProvider's language sync.
import React, { createContext, useContext, useState, useEffect } from 'react';
import { useAuth } from './AuthProvider';
import { useI18n } from './I18nProvider';
import { useDesign } from './DesignProvider';
import { subscribeToUnreadCounts } from '../api/dms';
import { resolveAvatarUrl } from '../api/avatars';

export const TitleContext = createContext();

export const usePageTitle = () => useContext(TitleContext);

const DEFAULT_FAVICON_URL = '/favicon.jpg';

const getFaviconType = (url) => {
  const clean = (url || '').split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.ico')) return 'image/x-icon';
  if (clean.endsWith('.svg') || (url || '').toLowerCase().startsWith('data:image/svg+xml')) {
    return 'image/svg+xml';
  }
  return 'image/jpeg';
};

const applyFavicon = (baseFaviconUrl, count, isCancelled) => {
  let link = document.querySelector("link[rel*='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'shortcut icon';
    document.head.appendChild(link);
  }

  const baseType = getFaviconType(baseFaviconUrl);
  link.type = baseType;

  if (count > 0 && baseType !== 'image/svg+xml') {
    const renderWithBadge = (src, onErrorFallback) => {
      const img = new Image();
      try {
        const parsed = new URL(src, window.location.origin);
        if (parsed.origin !== window.location.origin) {
          img.crossOrigin = 'anonymous';
        }
      } catch {
        // Keep default same-origin loading
      }
      img.onload = () => {
        if (isCancelled()) return;
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 32;
          canvas.height = 32;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, 32, 32);

          // Draw badge circle
          ctx.beginPath();
          ctx.arc(22, 10, 9, 0, 2 * Math.PI);
          ctx.fillStyle = '#ff3b30';
          ctx.fill();

          // Draw text
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 12px Arial';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(count > 9 ? '9+' : count.toString(), 22, 11);

          const dataUrl = canvas.toDataURL('image/png');
          link.type = 'image/png';
          link.href = dataUrl;
        } catch {
          if (onErrorFallback) onErrorFallback();
        }
      };
      img.onerror = () => {
        if (isCancelled()) return;
        if (onErrorFallback) onErrorFallback();
      };
      img.src = src;
    };

    renderWithBadge(baseFaviconUrl, () => {
      if (baseFaviconUrl !== DEFAULT_FAVICON_URL) {
        renderWithBadge(DEFAULT_FAVICON_URL, () => {
          link.type = 'image/jpeg';
          link.href = DEFAULT_FAVICON_URL;
        });
      } else {
        link.type = 'image/jpeg';
        link.href = DEFAULT_FAVICON_URL;
      }
    });
  } else {
    link.href = baseFaviconUrl;
  }
};

export const TitleProvider = ({ children }) => {
  const [pageTitle, setPageTitle] = useState('');
  const { user, profile, settings, hasPermission, PERMISSIONS, gateMode } = useAuth();
  const { lang } = useI18n();
  const { activeDesign, resolvedDesign } = useDesign();

  // Real-time unread notifications and DMs subscription for browser tab title badge.
  //
  // The raw snapshot is held in state and the two badge numbers are DERIVED from
  // it during render, instead of being mirrored into more state by effects. The
  // previous shape kept the same snapshot in a ref and recomputed dmCount in two
  // places — the subscription callback and an [activeDmConvId] effect — each
  // reading a `_activeDmConvId` field hand-synced onto the ref, which is a
  // stale-closure trap. One source of truth, read directly, removes both the
  // trap and the cascading renders the effects caused.
  const [dmUnreadData, setDmUnreadData] = useState({ total: 0, conversations: {} });
  const [userCount, setUserCount] = useState(0);

  // Counts only mean anything for a signed-in member who is neither pending nor
  // banned. The guard is applied where the numbers are read rather than by an
  // effect resetting state on the way out, so a sign-out blanks the badge on the
  // very next render with no extra render pass.
  const countsEligible = Boolean(user?.uid)
    && profile?.status !== 'pending'
    && profile?.status !== 'banned';

  // The DM term excludes the conversation currently open in the UI: those
  // messages are already on screen, so counting them in the tab badge would
  // double-report them. `conversations` is empty when the member is not
  // eligible, which naturally yields dmCount 0.
  const { total = 0 } = countsEligible ? dmUnreadData : {};

  // The DM term is a single flag in the tab title: whether
  // there are any unread messages at all (the navbar shows
  // the same point). The old per-conversation subtraction is
  // gone: an unread message in the conversation currently
  // open on screen is reported as +1 for the tab, which is
  // honest for a point badge — it says "you have messages", not
  // "how many".
  const hasDmUnread = total > 0 ? 1 : 0;

  // Combine counts into unreadCount (notifications + DMs) — what signals a badge
  // in the tab title AND on the favicon.
  //
  // `unreadTopicsCount` (new replies in topics the member already follows) is
  // deliberately NOT part of this sum. The favicon badge and the `(N)` in the tab
  // title read as "someone is trying to reach you" — a private message or a
  // notification — and a new reply in an ordinary topic is not that. Folding the
  // topic count in made the favicon flash a red `(1)` on a member who had no DM
  // and no notification, only one unread reply somewhere on the board, which
  // trains them to ignore the badge for the things that actually matter. The
  // topic count keeps its own, clearly-labelled home: the "Active Topics (N)"
  // navbar link and the /new-replies page, both fed straight from AuthProvider's
  // `unreadTopicsCount` and untouched here.
  //
  // There is no separate admin term any more. The admin feed was the SAME
  // request as the member's own — `/me/notifications` is already scoped to the
  // caller server-side — so it polled the endpoint a second time and then ADDED
  // the identical rows, doubling both the tab badge and the sound that plays on
  // a new notification.
  const unreadCount = (countsEligible ? userCount : 0) + hasDmUnread;

  // The tab title's notification term is the SERVER's count.
  //
  // It used to come from `subscribeToUserNotifications` — a
  // `GET /me/notifications?limit=100` whose hundred rows were counted in the
  // browser for one integer, on every page of the forum. `/me/unread-counts`
  // already returns `unread_notifications`, and this provider was already
  // subscribing to that resource for the DM term, so the two badges were reading
  // two endpoints to render one number that one of them already carried.
  useEffect(() => {
    // The account STATE decides this, not the role: `banned` and `deleted`
    // are statuses, and a role column holding them is the legacy layout this
    // project moved away from. A PENDING member is NOT excluded — they
    // receive private messages (owner ruling 2026-10-20), and the counter
    // they are shown is the same one their inbox shows.
    if (!user?.uid || profile?.status === 'banned' || profile?.status === 'deleted' || gateMode === true) {
      setUserCount(0);
      setDmUnreadData({ total: 0, conversations: {} });
      return;
    }

    let unsubDm = () => {};
    if (hasPermission && hasPermission(PERMISSIONS?.USE_DIRECT_MESSAGES)) {
      unsubDm = subscribeToUnreadCounts(user.uid, (data) => {
        const raw = data || { total: 0, conversations: {} };
        setDmUnreadData(raw);
        setUserCount(raw.notifications || 0);
      });
    } else {
      // No DM permission still leaves the notification badge real: the counters
      // response carries it, and gating the whole subscription on DMs would blank
      // the title number for a member who is allowed notifications but not DMs.
      unsubDm = subscribeToUnreadCounts(user.uid, (data) => {
        setUserCount((data || {}).notifications || 0);
      });
    }

    return () => {
      unsubDm();
    };
  }, [user?.uid, profile?.status, hasPermission, PERMISSIONS?.USE_DIRECT_MESSAGES, gateMode]);

  // Синхронизация системного бейджа (Badging API)
  useEffect(() => {
    const syncAppBadge = (count) => {
      if ('setAppBadge' in navigator) {
        if (count > 0) {
          navigator.setAppBadge(count).catch((err) => {
            console.debug('[Badging API] setAppBadge suppressed:', err);
          });
        } else {
          navigator.clearAppBadge().catch((err) => {
            console.debug('[Badging API] clearAppBadge suppressed:', err);
          });
        }
      }
    };

    syncAppBadge(unreadCount);
  }, [unreadCount]);

  useEffect(() => {
    // forumName is a plain string now; resolveField keeps the defensive
    // object fallback for a snapshot that still carries the old {en, ru} shape.
    const baseName = resolvedDesign?.forumTitle
      || (typeof settings?.forumName === 'object' && settings?.forumName !== null
        ? (settings.forumName[lang] || settings.forumName.ru || settings.forumName.en || 'Forum')
        : (settings?.forumName || 'Forum'));

    const titleParts = [];
    if (unreadCount > 0) {
      titleParts.push(`(${unreadCount})`);
    }
    if (pageTitle) {
      titleParts.push(pageTitle);
    }
    titleParts.push(baseName);

    document.title = titleParts.join(' | ');

    // Handle Favicon update — resolved through the active card with the
    // surface-1 fallback, then the /favicon.jpg ultimate default.
    let cancelled = false;
    const rawFavicon = resolvedDesign?.faviconUrl || settings?.faviconUrl || '';
    const baseFaviconUrl = resolveAvatarUrl(rawFavicon) || DEFAULT_FAVICON_URL;
    applyFavicon(baseFaviconUrl, unreadCount, () => cancelled);

    return () => {
      cancelled = true;
    };

  }, [pageTitle, unreadCount, settings?.forumName, settings?.faviconUrl, lang, activeDesign, resolvedDesign]);

  return (
    <TitleContext.Provider value={{ setPageTitle, unreadCount }}>
      {children}
    </TitleContext.Provider>
  );
};
