import React, { useEffect, useRef, lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import ProtectedRoute from './components/common/ProtectedRoute';
import ForumSpinner from './components/common/ForumSpinner';
import { PERMISSIONS } from './constants/permissions';
import Layout from './components/layout/Layout';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ConfirmVerificationPage from './pages/ConfirmVerificationPage';
import ConfirmPasswordResetPage from './pages/ConfirmPasswordResetPage';
import ConfirmEmailChangePage from './pages/ConfirmEmailChangePage';
import BackupCloudOAuthPage from './pages/BackupCloudOAuthPage';
import PendingPage from './pages/PendingPage';
import BannedPage from './pages/BannedPage';
import MaintenancePage from './pages/MaintenancePage';
import GateShell from './components/layout/GateShell';
import MainPage from './pages/MainPage';
import CategoryPage from './pages/CategoryPage';
import TopicFormPage from './pages/TopicFormPage';
import TopicPage from './pages/TopicPage';
import ProfilePage from './pages/ProfilePage';
import MembersPage from './pages/MembersPage';
import ActiveTopicsPage from './pages/ActiveTopicsPage';
import NewRepliesPage from './pages/NewRepliesPage';
import SubscriptionsPage from './pages/SubscriptionsPage';
const SandboxPage = lazy(() => import('./features/sandbox/SandboxPage'));
// Route-level code-splitting (Lighthouse 2026-12-30): heavy secondary
// areas load on demand instead of in the homepage bundle. Core reading
// routes (main/category/topic/profile/members) stay eager.
const AdminPage = lazy(() => import('./pages/AdminPage'));
const ThemesPage = lazy(() => import('./pages/ThemesPage'));
const ShopPage = lazy(() => import('./pages/ShopPage'));
const SearchPage = lazy(() => import('./pages/SearchPage'));
const MessagesPage = lazy(() => import('./pages/MessagesPage'));
const SkeletonDebugPage = lazy(() => import('./pages/SkeletonDebugPage'));
const DraftsPage = lazy(() => import('./pages/DraftsPage'));
const TopsPage = lazy(() => import('./pages/TopsPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
import { useAuth } from './contexts/AuthProvider';
import GlobalModals from './components/common/GlobalModals';
import ForumBackground from './components/layout/ForumBackground';
import UnsentReplyNotice from './components/common/UnsentReplyNotice';
import PwaManifestLink from './components/PwaManifestLink';
import RealtimeStatusBanner from './components/common/RealtimeStatusBanner';
import { sendTelemetryVisit, redactTelemetryEntryPath } from './utils/telemetrySession';

/**
 * ActivityTracker — records every route change as user activity and sends visit telemetry.
 * Mounted once inside the Router so it has access to useLocation.
 */
const ActivityTracker = () => {
  const location = useLocation();
  const { user, recordActivity, gateMode } = useAuth();
  const mountedRef = React.useRef(false);

  useEffect(() => {
    // No wall visits (plan, decision 3): behind the gate this tracker
    // sends nothing — no telemetry row, no activity beat.
    if (gateMode === true) return;
    sendTelemetryVisit({
      // Never record OAuth code/state: the backup-cloud callback query
      // is dropped whole, code/state params are stripped elsewhere.
      entryPath: redactTelemetryEntryPath(location.pathname + location.search),
      userId: user?.uid || '',
    });
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (recordActivity) recordActivity();
  }, [location.pathname, location.search, user?.uid, recordActivity, gateMode]);

  return null;
};

/**
 * ScrollToTop — resets scroll to top on every route change (simulating page
 * navigation).
 * Does not trigger on search param changes (like pagination).
 */
const ScrollToTop = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
};

/**
 * PreviewDesignKeeper — keeps `?preview_design=<id>` on the URL while the
 * admin walks the forum in preview mode. Plain <Link>s and setSearchParams
 * calls build URLs without the param, so the first click out of the landing
 * page used to erase the tail — and with it the preview itself on the next
 * DesignProvider re-render or reload. The keeper re-appends the remembered
 * id on every in-app location change (replace, no history entry). A full
 * reload without the param ends the preview on purpose: the remembered id
 * lives only in memory, so deleting the tail and reloading is the way out.
 */
const PreviewDesignKeeper = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const previewIdRef = useRef(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const inUrl = params.get('preview_design');
    if (inUrl) {
      previewIdRef.current = inUrl;
      return;
    }
    const remembered = previewIdRef.current;
    if (!remembered) return;
    params.set('preview_design', remembered);
    navigate(
      { pathname: location.pathname, search: `?${params.toString()}`, hash: location.hash },
      { replace: true }
    );
  }, [location, navigate]);

  return null;
};

const App = () => {
  // Only the id, and only for the banner: the resource it watches is keyed by
  // account, and a null uid is the honest "signed out" answer the banner already
  // handles by rendering nothing.
  const { user } = useAuth();
  // Keyed by pathname so the page-enter fade replays on every route change.
  // No exit animation: navigation never waits for the leaving page.
  const { pathname } = useLocation();
  // The gate routes render inside GateShell (Sprint 3), never with the
  // forum background or the forum chrome below.
  const isGatePath = (
    pathname === '/login'
    || pathname === '/register'
    || pathname === '/pending'
    || pathname === '/banned'
    || pathname === '/maintenance'
    || pathname.startsWith('/auth/')
  );
  const isSandboxPath = pathname === '/sandbox' || pathname.startsWith('/sandbox/');
  const showForumBackground = !isGatePath;

  if (isSandboxPath) {
    return (
      <>
        <PwaManifestLink />
        <Suspense fallback={<ForumSpinner variant="block" size="lg" />}>
          <Routes>
            <Route
              path="/sandbox/:designRef"
              element={
                <ProtectedRoute>
                  <SandboxPage />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </>
    );
  }

  return (
    <>
      <ActivityTracker />
      <PwaManifestLink />
      <ScrollToTop />
      {!isGatePath && <PreviewDesignKeeper />}
      {/* The forum background lives HERE, outside the .page-enter wrapper,
          on purpose. It is a fixed <img> (see .forum-bg-img): any transform
          on an ancestor — and the page-enter animation IS a transform for
          300ms on every route change — turns it into a scrolling image
          relative to that ancestor. The wrapper is also keyed by pathname,
          so the background used to be destroyed and re-created (and its
          image re-fetched) on every navigation. Up here it mounts once and
          stays fixed and loaded across route changes. */}
      {showForumBackground && <ForumBackground />}
      {/* GlobalModals mounts on gate paths too: the sign-in interstitial
          arms its one-shot flags (maintenance/banned) precisely while the
          caller sits on /login or /maintenance, and the modal is how they
          finally read what happened. No flags = renders nothing, so the
          gate shell's no-flash rule is untouched. */}
      <GlobalModals />
      {/* The rescue for a reply the forum never sent. Mounted HERE, outside the
          router, because the case that needs it most is the one where the topic
          page no longer exists to show it on. Gate pages have no replies to
          rescue (and no unsent drafts of their own) — the notice stays off. */}
      {!isGatePath && <UnsentReplyNotice />}
      <div key={pathname} className="page-enter">
      <Suspense fallback={<ForumSpinner variant="block" size="lg" />}>
      <Routes>
        {/* Gate routes (Sprint 3): one separate shell, no forum chrome.
            /auth/* carries NO ProtectedRoute — a mail token must never
            meet a redirect (check-gated-pages pins this). */}
        <Route element={<GateShell />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/auth/confirm-verification/:token" element={<ConfirmVerificationPage />} />
          <Route path="/auth/confirm-password-reset/:token" element={<ConfirmPasswordResetPage />} />
          <Route path="/auth/confirm-email-change/:token" element={<ConfirmEmailChangePage />} />
          {/* Offsite backup OAuth landing (phase 6 P0-2): the provider
              redirects the browser here with ?code&state; the page
              forwards them to the authenticated exchange endpoint. No
              ProtectedRoute — a redirect there would swallow the code. */}
          <Route path="/auth/backup-cloud-oauth" element={<BackupCloudOAuthPage />} />
          <Route path="/pending" element={<ProtectedRoute requireActive={false}><PendingPage /></ProtectedRoute>} />
          <Route path="/banned" element={<ProtectedRoute requireActive={false}><BannedPage /></ProtectedRoute>} />
          <Route path="/maintenance" element={<ProtectedRoute requireActive={false} allowGuest><MaintenancePage /></ProtectedRoute>} />
        </Route>

        {/* Active-user Routes (players, spectators, mods, admins) */}
        <Route path="/" element={<ProtectedRoute allowGuest><Layout><MainPage /></Layout></ProtectedRoute>} />
        <Route path="/category/:id" element={<ProtectedRoute allowGuest><Layout><CategoryPage /></Layout></ProtectedRoute>} />
        <Route path="/topic/:id" element={<ProtectedRoute allowGuest><Layout><TopicPage /></Layout></ProtectedRoute>} />
        <Route path="/search" element={<ProtectedRoute allowGuest><Layout><SearchPage /></Layout></ProtectedRoute>} />
        <Route path="/members" element={<ProtectedRoute allowGuest><Layout><MembersPage /></Layout></ProtectedRoute>} />
        <Route path="/profile/:uid" element={<ProtectedRoute allowGuest><Layout><ProfilePage /></Layout></ProtectedRoute>} />
        <Route path="/notifications" element={<ProtectedRoute><Layout><NotificationsPage /></Layout></ProtectedRoute>} />
        <Route path="/messages" element={<ProtectedRoute requireDm><Layout><MessagesPage /></Layout></ProtectedRoute>} />
        <Route path="/messages/:uid" element={<ProtectedRoute requireDm><Layout><MessagesPage /></Layout></ProtectedRoute>} />
        <Route path="/active-topics" element={<ProtectedRoute allowGuest><Layout><ActiveTopicsPage /></Layout></ProtectedRoute>} />
        <Route path="/tops" element={<ProtectedRoute allowGuest><Layout><TopsPage /></Layout></ProtectedRoute>} />
        <Route path="/new-replies" element={<ProtectedRoute allowGuest><Layout><NewRepliesPage /></Layout></ProtectedRoute>} />
        <Route path="/subscriptions" element={<ProtectedRoute><Layout><SubscriptionsPage /></Layout></ProtectedRoute>} />
        {/* Designer hub (S10): any signed-in account; the hub lists only
            cards the server marked assigned_to_me (manage_designs holders
            use the admin instead). Inside Layout like every forum page —
            the hub is part of the forum, not the sandbox shell. */}
        <Route path="/themes" element={<ProtectedRoute><Layout><ThemesPage /></Layout></ProtectedRoute>} />
        <Route path="/drafts" element={<ProtectedRoute><Layout><DraftsPage /></Layout></ProtectedRoute>} />
        {/* The filters moved into the profile Display tab; the old
            standalone route stays as a redirect for bookmarks. */}
        <Route path="/blacklist" element={<ProtectedRoute><Navigate to="/profile/me?mode=edit&tab=blacklist" replace /></ProtectedRoute>} />
        {/* Economy shop (§6): readable by anyone while the shop
            sub-toggle is on; purchases require an account (the server
            refuses guests — §11). */}
        <Route path="/shop" element={<ProtectedRoute allowGuest><Layout><ShopPage /></Layout></ProtectedRoute>} />

        {/* Posting-required Routes (spectators blocked) */}
        <Route path="/category/:categoryId/new-topic" element={<ProtectedRoute requirePosting allowGuest><Layout><TopicFormPage /></Layout></ProtectedRoute>} />

        {/* Admin-only Routes */}
        <Route path="/admin" element={<ProtectedRoute requireAdmin><Layout><AdminPage /></Layout></ProtectedRoute>} />

        {/* Debug: скелетоны (только root-админ). Не в навигации, не индексируется. */}
        <Route
          path="/_debug/skeletons"
          element={
            <ProtectedRoute requireRootAdmin>
              <Layout>
                <SkeletonDebugPage />
              </Layout>
            </ProtectedRoute>
          }
        />

        {/* Catch all */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </div>

      {/* Mounted OUTSIDE the router, on purpose. A degraded transport is not a
          property of a page: a member reading a topic never opens Notifications,
          but the notification badge in the nav is still quietly ageing on the
          poll. Putting the banner inside a route would have made the warning
          visible only to the members already looking at the affected thing. */}
      {!isGatePath && <RealtimeStatusBanner uid={user?.uid} />}
    </>
  );
};

export default App;
