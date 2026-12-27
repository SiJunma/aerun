import React, { useRef } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { useTheme } from '../../contexts/ThemeProvider';
import { identityAvatar } from '../../utils/identity';
import { useDesign } from '../../contexts/DesignProvider';
import { Bell, User, LogOut, MessageCircle, Palette, Check, FilePen, Menu, House, Eye } from 'lucide-react';
import { fetchModerationQueue } from '../../api/forum';
import { subscribeToForumMutations } from '../../api/cross-tab';
import { subscribeToDmUnread } from '../../api/dms';
import { subscribeToDefaultDesigns, subscribeToDesigns } from '../../api/designs';
import { builtinThemeLabel, visibleBuiltinThemeKeys } from '../../utils/defaultDesignPicker';
import { isThemeChoiceAllowed } from '../../utils/designForce';
import { playNotificationSound } from '../../utils/notificationSound';
import AuthModal from '../modals/AuthModal';
import { MAINTENANCE_BANNER_SHOW_EVENT } from './Layout';
import { useForumTitle } from '../../hooks/useForumTitle';
import { useForumLogo } from '../../hooks/useForumLogo';
import { useSandboxOptOut } from '../../contexts/SandboxOptOutContext';
import CurrencyAmount from '../common/CurrencyAmount';
import { fetchMyEconomy } from '../../api/economy';
import { Coins } from 'lucide-react';

const Navigation = () => {
  const { user, profile, settings, logout, unreadTopicsCount, canEnterAdmin, hasPermission, PERMISSIONS, hasAssignedDesigns, _activeDmConvId, dmUnread: unreadCounts } = useAuth();
  const { t, lang } = useI18n();
  const { changeGuestTheme } = useTheme();
  const forumTitle = useForumTitle();
  const forumLogo = useForumLogo();
  const [logoFailed, setLogoFailed] = React.useState(false);
  React.useEffect(() => { setLogoFailed(false); }, [forumLogo]);
  const { activeDesign, resolvedDesign } = useDesign();
  const sandboxOptOut = useSandboxOptOut();
  const navigate = useNavigate();
  const [dmUnread, setDmUnread] = React.useState(0);
  const [expanded, setExpanded] = React.useState(false);
  const [showAuthModal, setShowAuthModal] = React.useState(false);
  const [authModalMode, setAuthModalMode] = React.useState('login');
  // Waiting-premoderation count for staff (§3): the same server number the
  // admin tab badge shows, carried on the Admin nav link (no separate
  // navbar icon — the counter says "something waits in the admin panel",
  // and the sidebar badge there says where). Premoderation needs no
  // instant answer, so the count is read on mount and then only every
  // 20 minutes; a decision made in this or a sibling tab still refreshes
  // it at once through the mutation broadcast, and a tab that slept
  // through a tick re-reads on return once the last read is stale.
  const [premoderationCount, setPremoderationCount] = React.useState(0);
  const canModerate = !!(user && hasPermission(PERMISSIONS.MODERATE_CONTENT));
  const premoderationEnabled = Boolean(settings?.enablePostPremoderation);
  React.useEffect(() => {
    if (!canModerate || !premoderationEnabled || sandboxOptOut) {
      setPremoderationCount(0);
      return undefined;
    }
    const POLL_MS = 20 * 60 * 1000;
    let alive = true;
    let lastLoadAt = 0;
    const load = () => {
      lastLoadAt = Date.now();
      fetchModerationQueue({ countOnly: true })
        .then((res) => { if (alive) setPremoderationCount(res.count || 0); })
        .catch(() => {});
    };
    load();
    const unsub = subscribeToForumMutations((msg) => {
      if (msg.kind === 'premoderation-changed' || msg.kind === 'post-approved') load();
    });
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, POLL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastLoadAt >= POLL_MS) load();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      alive = false;
      unsub();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [canModerate, premoderationEnabled, sandboxOptOut, user?.uid]);

  // Local dropdown state (replaces the Bootstrap NavDropdown): three
  // independent menus — the signed-in user menu and the two guest theme
  // pickers (desktop persistent + mobile collapse). Each closes on selection,
  // on Escape and on a pointer-down outside its own wrapper. Opening the
  // user menu still collapses the mobile navbar, as NavDropdown's onToggle did.
  const [userMenuOpen, setUserMenuOpen] = React.useState(false);
  const [guestThemeOpen, setGuestThemeOpen] = React.useState(false);
  const [guestThemeMobileOpen, setGuestThemeMobileOpen] = React.useState(false);
  const userMenuRef = useRef(null);
  const guestThemeRef = useRef(null);
  const guestThemeMobileRef = useRef(null);

  const closeAllDropdowns = () => {
    setUserMenuOpen(false);
    setGuestThemeOpen(false);
    setGuestThemeMobileOpen(false);
  };

  React.useEffect(() => {
    const onPointerDown = (event) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target)) {
        setUserMenuOpen(false);
      }
      if (guestThemeRef.current && !guestThemeRef.current.contains(event.target)) {
        setGuestThemeOpen(false);
      }
      if (guestThemeMobileRef.current && !guestThemeMobileRef.current.contains(event.target)) {
        setGuestThemeMobileOpen(false);
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') closeAllDropdowns();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Guest theme picker: the names come from the default-design cards
  // (subscribeToDefaultDesigns — one fetch, module cache), exactly like the
  // member picker in ProfilePage; the dictionary labels are the fallback
  // while the cards are loading, and hidden cards never appear once loaded.
  const [defaultDesigns, setDefaultDesigns] = React.useState([]);
  React.useEffect(() => {
    // Theme Sandbox (S5): the guest theme picker reads the live design
    // lists — inside the canvas it stays on dictionary fallbacks instead
    // of issuing reads against the sandbox viewer's session.
    if (sandboxOptOut) return undefined;
    const unsub = subscribeToDefaultDesigns(setDefaultDesigns);
    return () => unsub();
  }, [sandboxOptOut]);

  // Custom designs for the guest picker — the same summary list the member
  // picker in the profile reads. GET /api/aerun/designs is a public read
  // (requireAdmitted only), so a guest CAN see the cards; the picker just
  // never asked. Without this subscription an active, listed custom design
  // could never be chosen by a guest (and a guest already ON one after
  // sign-out adoption got no checkmark anywhere in the menu).
  const [customDesigns, setCustomDesigns] = React.useState([]);
  React.useEffect(() => {
    if (sandboxOptOut) return undefined;
    const unsub = subscribeToDesigns(setCustomDesigns);
    return () => unsub();
  }, [sandboxOptOut]);

  // The checkmark follows the card actually applied, not the `theme` state:
  // while the single-record GET for a fresh guest choice is in flight the
  // page still shows the old card, so a checkmark on `theme` would lie
  // about the page. No card resolved yet (boot / in flight) → no checkmark.
  const appliedThemeKey = activeDesign?.isDefaultDesign ? activeDesign.key : null;
  const appliedCustomId = activeDesign && !activeDesign.isDefaultDesign ? activeDesign.id : null;

  // Theme-choice master toggle: while choice is off there is no guest
  // picker at all — the guest simply sees the admin-set default design.
  const themeChoiceAllowed = isThemeChoiceAllowed(settings);

  // One renderer for both dropdown variants (persistent desktop, collapse
  // mobile) so the two cannot drift apart again. Selecting a card stores
  // its KEY as the guest theme — the same value the login migration sends
  // to the server. Custom designs follow the built-ins under the same
  // group label the member picker uses, filtered exactly like it (active +
  // listed), plus the one applied-design exception below.
  const visibleCustomDesigns = customDesigns.filter((d) => d.isActive && d.showInList);
  // The design actually applied always appears, even after it leaves the
  // selection list (an adopted session theme, an unlisted forum default):
  // without its row the checkmark has nowhere to land and the guest
  // cannot see which theme they are on. It is labelled as unlisted and
  // offered to nobody it is not already applied to.
  const guestBuiltinKeys = visibleBuiltinThemeKeys(defaultDesigns);
  if (appliedThemeKey && !guestBuiltinKeys.includes(appliedThemeKey)) {
    guestBuiltinKeys.push(appliedThemeKey);
  }
  const appliedCustomUnlisted = appliedCustomId
    && !visibleCustomDesigns.some((d) => d.id === appliedCustomId)
    ? activeDesign
    : null;
  const guestCustomDesigns = appliedCustomUnlisted
    ? [...visibleCustomDesigns, appliedCustomUnlisted]
    : visibleCustomDesigns;
  const renderGuestThemeItems = () => (
    <>
      {guestBuiltinKeys.map((key) => (
        <button
          key={key}
          type="button"
          onClick={() => { changeGuestTheme(key); setExpanded(false); closeAllDropdowns(); }}
          className={`ui-dropdown__item ${appliedThemeKey === key ? 'is-selected' : ''}`}
        >
          <span className="ui-dropdown__check">{appliedThemeKey === key ? <Check size={16} /> : null}</span>
          {visibleBuiltinThemeKeys(defaultDesigns).includes(key)
            ? builtinThemeLabel(defaultDesigns, t, key)
            : `${builtinThemeLabel(defaultDesigns, t, key)} (${t('profile.theme_not_listed')})`}
        </button>
      ))}
      {guestCustomDesigns.length > 0 && (
        <>
          <div className="ui-dropdown__divider" role="separator" />
          <div className="ui-dropdown__group-label" role="presentation">{t('profile.custom_designs')}</div>
          {guestCustomDesigns.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => { changeGuestTheme(d.id); setExpanded(false); closeAllDropdowns(); }}
              className={`ui-dropdown__item ${appliedCustomId === d.id ? 'is-selected' : ''}`}
            >
              <span className="ui-dropdown__check">{appliedCustomId === d.id ? <Check size={16} /> : null}</span>
              {d === appliedCustomUnlisted
                ? `${d.name} (${t('profile.theme_not_listed')})`
                : d.name}
            </button>
          ))}
        </>
      )}
    </>
  );


  // The Admin link carries ONE counter for everything waiting on an admin,
  // however many kinds of admin notifications exist later: each source
  // adds its count here, and the admin sidebar badges break the total
  // down by section. Never a navbar icon per notification kind.
  const adminPendingCount = premoderationCount;

  // The unread-notification badge is the SERVER's count, not a list counted here.
  //
  // This used to subscribe to `subscribeToUserNotifications` and render
  // `notifs.filter(n => !n.read).length` — so the bell cost every member a
  // `GET /me/notifications?limit=100` on every page of the forum, a hundred whole
  // notification records fetched to derive one integer, and a number that could not
  // exceed the page size however many unread rows actually existed.
  //
  // `unreadCounts` is AuthProvider's `/me/unread-counts` subscription, which
  // already carries `unread_notifications` on the request it was making anyway, so
  // this reads state that costs nothing extra. The bell is a number; the LIST is
  // now fetched only where rows are rendered — the Notifications page and
  // TopicPage's quote highlighting.
  //
  // Derived, not stored: nothing ever assigns this, and a `useState` fed by an
  // effect would re-render the whole navbar a second time on every poll for a
  // number the render can read directly.
  const userUnread = unreadCounts?.notifications || 0;

  // Subscribe to DM unread count via RTDB (0 Firestore reads)
  const [dmUnreadData, setDmUnreadData] = React.useState({ total: 0, conversations: {} });
  React.useEffect(() => {
    // A PENDING member is excluded here by the permission check alone: the
    // unread-count response carries their private conversations, and a member
    // who may not see them must not be told they exist. The check reads the
    // STATUS (the permission list is already status-narrowed by the server) —
    // the old `role === 'pending'` test could never fire, because a pending
    // account's role is a real role and its pending-ness is a status.
    // Theme Sandbox (S5): the DM unread poll is a live read against the
    // viewer's real session — inside the canvas it stays off (mock
    // dmUnread from the fixture auth still renders the badges).
    if (sandboxOptOut || !user?.uid || !hasPermission(PERMISSIONS.USE_DIRECT_MESSAGES)) {
      setDmUnread(0);
      setDmUnreadData({ total: 0, conversations: {} });
      return;
    }
    const unsub = subscribeToDmUnread(user.uid, (data) => {
      setDmUnreadData(data || { total: 0, conversations: {} });
    });
    return () => unsub();
  }, [user?.uid, hasPermission, PERMISSIONS.USE_DIRECT_MESSAGES, sandboxOptOut]);

  // Exclude the currently open DM conversation from the badge
  React.useEffect(() => {
    const { total = 0 } = dmUnreadData;
    setDmUnread(total);
  }, [dmUnreadData]);

  const totalUnread = userUnread;
  const totalBadge = totalUnread + dmUnread;

  // Own economy balance for the navbar toggle (§3). One read per mount,
  // re-read on profile refresh signals would be nicer, but the navbar
  // remounts with the layout on navigation; a stale balance until the
  // next navigation is the same freshness class as the DM badge between
  // polls. Inside the sandbox the fixture auth carries no wallet, so the
  // chip renders the fixture currency amount from settings instead and
  // no live request leaves the canvas.
  const [economyBalance, setEconomyBalance] = React.useState(undefined);
  React.useEffect(() => {
    if (sandboxOptOut || !user?.uid || !settings?.enableEconomy || !settings?.economyCurrency?.show_in_navbar) {
      setEconomyBalance(undefined);
      return undefined;
    }
    let alive = true;
    fetchMyEconomy()
      .then((res) => { if (alive && res?.enabled !== false) setEconomyBalance(res?.balance); })
      .catch(() => { if (alive) setEconomyBalance(undefined); });
    return () => { alive = false; };
  }, [sandboxOptOut, user?.uid, settings?.enableEconomy, settings?.economyCurrency?.show_in_navbar]);

  // ── Play sound when new notification or DM arrives ───────────────
  const prevTotalBadgeRef = useRef(null);
  const isHydratedRef = useRef(false);

  // Reset hydration grace window on initial load or user change
  React.useEffect(() => {
    isHydratedRef.current = false;
    prevTotalBadgeRef.current = null;
    const timer = setTimeout(() => {
      isHydratedRef.current = true;
    }, 2000); // 2s grace window to absorb initial snapshot loads
    return () => clearTimeout(timer);
  }, [user?.uid]);

  React.useEffect(() => {
    // Skip sound on initial page load / initial state hydration grace period
    if (!isHydratedRef.current || prevTotalBadgeRef.current === null) {
      prevTotalBadgeRef.current = totalBadge;
      return;
    }
    const prev = prevTotalBadgeRef.current;
    const isSoundEnabled = profile?.settings?.sound?.enabled !== false;
    if (totalBadge > prev && isSoundEnabled) {
      playNotificationSound(profile?.settings?.sound?.volume ?? 40);
    }
    prevTotalBadgeRef.current = totalBadge;
  }, [totalBadge, profile?.settings?.sound?.enabled, profile?.settings?.sound?.volume]);

  const handleLogout = async () => {
    await logout();
    if (settings?.whitelistMode) {
      navigate('/login');
    } else {
      navigate('/');
    }
  };

  return (
    <header id="forum-header" className="forum-header">
      <div className="forum-nav__inner">
        <div id="forum-title">
          <div className="forum-nav__toggle-wrap">
            <button
              type="button"
              aria-controls="basic-navbar-nav"
              aria-expanded={expanded}
              aria-label="Toggle navigation"
              className="ui-btn forum-nav__toggler"
              onClick={() => setExpanded(!expanded)}
            >
              <Menu size={24} className="forum-nav__toggler-icon" />
            </button>
            {unreadTopicsCount > 0 && (
              <span className="forum-nav__unread-dot" />
            )}
          </div>
          {/* Home link where the brand text used to be. The forum NAME
              stays out of the top bar (a long title squeezed the nav links
              and user actions off narrow screens; the name lives in the
              breadcrumbs and the home <h1>), but jumping home from anywhere
              — a topic, a profile — is one click here. An uploaded navbar
              logo replaces the house icon; it is capped at 135x40 in
              layout.css, and a broken image falls back to the icon. The
              #forum-title wrapper stays — it is part of the theme DOM
              contract (SPEC_forum-index-theme-dom.md) and still carries
              the mobile toggler. */}
          <TooltipTrigger content={t('nav.home')}>
            <Link
              to="/"
              onClick={() => setExpanded(false)}
              className="forum-home-link"
              aria-label={t('nav.home')}
            >
              {forumLogo && !logoFailed ? (
                <img
                  src={forumLogo}
                  alt={forumTitle}
                  className="forum-home-logo"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <House size={22} className="forum-home-icon" aria-hidden="true" />
              )}
            </Link>
          </TooltipTrigger>
        </div>

        {/* Persistent actions (Right side on mobile & desktop) */}
        <div id="forum-user-links" className="forum-user-links">
          {settings?.maintenanceMode && (
            /* The chip is the banner's way back: clicking it re-shows the
               dismissed banner (Layout owns the flag + storage). */
            <TooltipTrigger content={t('navbar.maintenance_show_banner')}><button
 type="button"
 className="forum-maintenance-badge forum-maintenance-badge--button"
 onClick={() => window.dispatchEvent(new Event(MAINTENANCE_BANNER_SHOW_EVENT))}
 aria-label={t('navbar.maintenance_show_banner')}>
              <span className="maintenance-pulse-dot"></span>
              {t('navbar.maintenance')}
            </button></TooltipTrigger>
          )}

          {/* Notifications bell */}
          {user && profile?.status !== 'banned' && profile?.status !== 'pending' && profile?.role !== 'spectator' && (
            <TooltipTrigger content={t('navbar.notifications')}>
              <Link
                to="/notifications"
                onClick={() => setExpanded(false)}
                className="ui-icon-link"
                aria-label={t('navbar.notifications')}
              >
                <Bell size={20} />
                {totalUnread > 0 && (
                  <span className="ui-badge">
                    {totalUnread > 99 ? '99+' : totalUnread}
                  </span>
                )}
              </Link>
            </TooltipTrigger>
          )}

          {/* Own balance (§3, navbar toggle): rendered only while the
              feature is on AND the admin enabled the navbar surface.
              The wallet read goes through the shared poll so every page
              showing the navbar costs one economy read, not one per
              surface; inside the sandbox the fixture value renders and
              no live request leaves the canvas. */}
          {user && settings?.enableEconomy && settings?.economyCurrency?.show_in_navbar && (
            <TooltipTrigger content={t('navbar.balance')}>
              <Link
                to={`/profile/${user.uid}?tab=economy`}
                onClick={() => setExpanded(false)}
                className="forum-nav__balance ui-icon-link"
                aria-label={t('navbar.balance')}
                data-economy-nav-balance=""
              >
                <Coins size={16} aria-hidden="true" />
                <CurrencyAmount amount={economyBalance} currency={settings.economyCurrency} lang={lang} />
              </Link>
            </TooltipTrigger>
          )}

          {/* DM inbox button */}
          {hasPermission(PERMISSIONS.USE_DIRECT_MESSAGES) && (
            <TooltipTrigger content={t('navbar.messages')}>
              <Link
                to="/messages"
                onClick={() => setExpanded(false)}
                className="ui-icon-link"
                aria-label={t('navbar.messages')}
              >
                <MessageCircle size={20} />
                {dmUnread > 0 && (
                  <span
                    className="ui-badge ui-badge--dot"
                    aria-label={t('dm.aria_unread')}
                  />
                )}
              </Link>
            </TooltipTrigger>
          )}

          {user ? (
            <div ref={userMenuRef} className={`ui-dropdown ${userMenuOpen ? 'is-open' : ''}`}>
              <button
                type="button"
                id="user-nav-dropdown"
                className="ui-dropdown__toggle"
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
                onClick={() => {
                  const next = !userMenuOpen;
                  setUserMenuOpen(next);
                  if (next) setExpanded(false);
                }}
              >
                {/* Same avatar wrapper as the last-post column
                    (ForumAuthorAvatar): custom designs frame the wrap,
                    not the bare img. */}
                <span className="author-avatar author-avatar__wrap forum-nav__avatar-wrap">
                  <img
                    src={identityAvatar({
                      name: profile?.nickname || user.displayName || '',
                      avatar: profile?.avatar_url,
                      customPlaceholder: resolvedDesign?.placeholderNoAvatar,
                      size: 32,
                    })}
                    className="ui-avatar forum-nav__avatar"
                    alt="Avatar"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = identityAvatar({
                        name: profile?.nickname || user.displayName || '',
                        avatar: '',
                        customPlaceholder: resolvedDesign?.placeholderNoAvatar,
                        size: 32,
                      });
                    }}
                  />
                </span>
                <span className="forum-nav__user-name">{profile?.nickname || user.displayName || 'User'}</span>
              </button>
              <div className="ui-dropdown__menu" role="menu">
                <Link
                  to={`/profile/${user.uid}`}
                  onClick={() => { setExpanded(false); closeAllDropdowns(); }}
                  className="ui-dropdown__item"
                  role="menuitem"
                >
                  <User size={16} />
                  {t('nav.profile')}
                </Link>
                {/* Drafts live under the account menu, not in the top-level nav.
                    They are the signed-in member's own unsent text — a personal
                    inbox, not a section of the forum — and a top-level link to
                    somebody's private working notes is the wrong thing to put
                    next to Members and Admin. */}
                <Link
                  to="/drafts"
                  onClick={() => { setExpanded(false); closeAllDropdowns(); }}
                  className="ui-dropdown__item"
                  role="menuitem"
                >
                  <FilePen size={16} />
                  {t('nav.drafts')}
                </Link>
                {/* Display: the profile tab that holds language/theme
                    plus the personal filters (blacklist, hidden topics
                    and categories) while that system is on. */}
                <Link
                  to={`/profile/${user.uid}?mode=edit&tab=preferences`}
                  onClick={() => { setExpanded(false); closeAllDropdowns(); }}
                  className="ui-dropdown__item"
                  role="menuitem"
                >
                  <Eye size={16} />
                  {t('nav.display')}
                </Link>
                <div className="ui-dropdown__divider" role="separator" />
                <button
                  type="button"
                  onClick={() => { handleLogout(); setExpanded(false); closeAllDropdowns(); }}
                  className="ui-dropdown__item"
                  role="menuitem"
                >
                  <LogOut size={16} />
                  {t('common.logout')}
                </button>
              </div>
            </div>
          ) : (
            <div className="forum-nav__guest-actions">
              {themeChoiceAllowed && (
              <div ref={guestThemeRef} className={`ui-dropdown forum-nav__theme-dropdown--persistent no-caret ${guestThemeOpen ? 'is-open' : ''}`}>
                <button
                  type="button"
                  id="guest-theme-dropdown-persistent"
                  className="ui-dropdown__toggle no-caret"
                  aria-haspopup="menu"
                  aria-expanded={guestThemeOpen}
                  aria-label={t('navbar.theme')}
                  onClick={() => setGuestThemeOpen(!guestThemeOpen)}
                >
                  {/* No ui-icon-link here: that class is display:flex, and on
                      an <svg> it turns the glyph's path/circles into flex
                      items — the svg swells, the path overflows it and is
                      clipped, and the palette renders invisible despite a
                      correct computed color. The trigger BUTTON carries the
                      header color (layout.css, by id); the glyph inherits
                      it via currentColor, like the mobile trigger below. */}
                  <Palette size={18} />
                </button>
                <div className="ui-dropdown__menu" role="menu">
                  {renderGuestThemeItems()}
                </div>
              </div>
              )}

              {settings?.whitelistMode ? (
                <Link
                  to="/login"
                  onClick={() => setExpanded(false)}
                  className="forum-nav__guest-login"
                >
                  {t('nav.login')}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAuthModalMode('login');
                    setShowAuthModal(true);
                    setExpanded(false);
                  }}
                  className="ui-btn forum-nav__guest-login"
                >
                  {t('nav.login')}
                </button>
              )}
              {settings?.registrationEnabled !== false && (
                <button
                  type="button"
                  className="ui-btn ui-btn--primary ui-btn--sm forum-nav__register-btn"
                  onClick={() => {
                    if (!settings?.whitelistMode) {
                      setAuthModalMode('register');
                      setShowAuthModal(true);
                    } else {
                      navigate('/register');
                    }
                    setExpanded(false);
                  }}
                >
                  {t('nav.register')}
                </button>
              )}
            </div>
          )}
        </div>

        <div id="basic-navbar-nav" className={`forum-nav__collapse forum-nav__collapse--left ${expanded ? 'is-open' : ''}`}>
          <nav id="forum-nav" className="forum-nav">
            <Link to="/new-replies" data-nav="active-topics" onClick={() => setExpanded(false)} className="ui-nav-item">
              {t('nav.active_topics')}
              {unreadTopicsCount > 0 && ` (${unreadTopicsCount})`}
            </Link>
            {user && (
              <Link to="/subscriptions" data-nav="subscriptions" onClick={() => setExpanded(false)} className="ui-nav-item">
                {t('nav.subscriptions', 'Подписки')}
              </Link>
            )}
            <Link to="/members" data-nav="members" onClick={() => setExpanded(false)} className="ui-nav-item">
              {t('nav.members')}
            </Link>
            <Link to="/search" data-nav="search" onClick={() => setExpanded(false)} className="ui-nav-item">
              {t('nav.search', 'Поиск')}
            </Link>
            {settings?.enableEconomy && settings?.economyCurrency?.enable_shop && (
              <Link to="/shop" data-nav="shop" onClick={() => setExpanded(false)} className="ui-nav-item">
                {t('nav.shop')}
              </Link>
            )}
            {user && hasAssignedDesigns && (
              <Link to="/themes" data-nav="themes" onClick={() => setExpanded(false)} className="ui-nav-item">
                {t('themes.title')}
              </Link>
            )}
            {canEnterAdmin && (
              <Link
                to="/admin"
                data-nav="admin"
                onClick={() => setExpanded(false)}
                className="ui-nav-item"
                aria-label={`${t('nav.admin')}${adminPendingCount > 0 ? ` (${adminPendingCount} ${t('admin.pending_badge_label')})` : ''}`}
              >
                {t('nav.admin')}
                {adminPendingCount > 0 && (
                  <span className="ui-badge ui-badge--inline ui-badge--warning admin-badge" aria-hidden="true">
                    {adminPendingCount > 99 ? '99+' : adminPendingCount}
                  </span>
                )}
              </Link>
            )}
          </nav>

          {!user && themeChoiceAllowed && (
            <div className="forum-nav-mobile-guest">
              <div ref={guestThemeMobileRef} className={`ui-dropdown no-caret ${guestThemeMobileOpen ? 'is-open' : ''}`}>
                <button
                  type="button"
                  id="guest-theme-dropdown-collapse"
                  className="ui-dropdown__toggle ui-icon-link--ghost no-caret"
                  aria-haspopup="menu"
                  aria-expanded={guestThemeMobileOpen}
                  onClick={() => setGuestThemeMobileOpen(!guestThemeMobileOpen)}
                >
                  <Palette size={18} />
                  <span>{t('navbar.theme')}</span>
                </button>
                <div className="ui-dropdown__menu" role="menu">
                  {renderGuestThemeItems()}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <AuthModal
        show={showAuthModal}
        onHide={() => setShowAuthModal(false)}
        initialMode={authModalMode}
      />
    </header>
  );
};

export default Navigation;
