import { passesMaintenance } from '../../api/gate';
import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthProvider';

/**
 * ProtectedRoute — Role-Based Access Control wrapper.
 *
 * Props:
 *  requireActive   {boolean} – if true, pending/banned users are bounced (default: true)
 *  requireAdmin    {boolean} – if true, requires a visible panel section (default: false)
 *  requireRootAdmin{boolean} – if true, only root/chief-admin may enter (default: false)
 *  requirePosting  {boolean} – if true, spectators are bounced (cannot post/create, default: false)
 *  requireDm       {boolean} – if true, requires USE_DIRECT_MESSAGES permission (default: false)
 *  requirePermission {string|string[]|null} – permission key (or array where any grants access)
 */
const ProtectedRoute = ({ children, requireActive = true, requireAdmin = false, requireRootAdmin = false, requirePosting = false, requireDm = false, requirePermission = null, allowGuest = false }) => {
  const { user: firebaseUser, profile, settings, loading, hasPermission, permissionsReady, PERMISSIONS, canEnterAdmin, meRole, isRootAdmin, gate } = useAuth();
  const location = useLocation();

  if (loading || !settings) {
    return null; // AuthProvider handles the global preloader
  }

  // Shadow logout for banned users: treat them as guests immediately in terms of routing.
  // This avoids the jump to /banned before AuthProvider triggers the real logout().
  //
  // Read from `status`, not from role_id. The account state was split out of the
  // role (internal/auth/status.go), and the legacy app encoded a ban as
  // role_id "banned" — so keying this off the role meant a banned account was
  // still routed as a full member on the client even though the server had
  // already stripped every permission from it.
  const isBanned = profile?.status === 'banned';
  const user = isBanned ? null : firebaseUser;

  // ── Gate priority (Sprint 3 step 3) ────────────────────────────────────
  // The client mirrors the server predicate (gate.go) so page routing and
  // API admission agree; first match wins, top to bottom:
  //   1. banned            → /banned
  //   2. maintenance+non-admin → /maintenance
  //   3. pending (wall ON)  → /pending (wall OFF: spectator, see below)
  //   4. guest + wall ON    → /login
  // Gate 1 keeps its historical position BELOW the shadow logout on
  // purpose (check-gated-pages pins the order): the shadow turns a banned
  // member into a guest for routing, and the banned branch is what keeps
  // a wall-ON banned member from bouncing / → /login instead of /banned.
  // The maintenance flags come from the /gate bootstrap when it has
  // landed (gateMode !== null proves the decision was made on real
  // flags, not on the whitelistMode:false initials); before that, this
  // component already returned null above via the settings hold-off.
  const maintenanceAllowed = passesMaintenance(meRole || profile?.role);
  const maintenanceOn = gate?.maintenanceMode ?? settings.maintenanceMode;
  // The wall flag comes from the bootstrap too — behind the wall the full
  // snapshot never arrives, so settings.whitelistMode keeps its initial
  // `false` and a guest-side read of it let the guest straight onto the
  // forum shell (Sprint 3 migrated maintenanceOn to the bootstrap and
  // missed this one). Null gate = bootstrap not landed yet: fall back to
  // settings exactly as maintenanceOn does.
  const whitelistOn = gate?.whitelistMode ?? settings.whitelistMode;

  // Gate 2 — maintenance (owner ruling 2026-12-10, matrix in PROJECT_SPEC).
  // A signed-in non-admin behind the wall is sent to /maintenance by
  // routing; without the wall the sign-out itself is AuthProvider's job
  // (the maintenance eviction signs them out with the modal flag), so
  // routing does not bounce them here. Guests: with the wall off they keep
  // spectating the public part (allowGuest below, maintenance included);
  // with the wall on they sit on gate pages (/login, /maintenance) and
  // never reach forum routes.
  if (user && maintenanceOn && !maintenanceAllowed && whitelistOn) {
    if (location.pathname !== '/maintenance') {
      return <Navigate to="/maintenance" replace />;
    }
  }
  // Gate-status pages with the wall OFF (owner ruling 2026-12-10): nobody
  // belongs on /maintenance, /pending or /banned while the white wall is
  // down — guests and pending-as-spectators browse the public forum, a
  // banned member is shadow-logged-out to a guest, and a signed-in
  // non-admin under maintenance is evicted by AuthProvider. So ANY hit on
  // these paths (direct link, bookmark, stale tab) goes straight home
  // instead of stranding the visitor on a ghost page — the guest branch
  // below used to return /maintenance as-is via allowGuest. The /login
  // and /register pages already collapse home with the wall off inside
  // their own components; /auth/* stays guard-free (mail tokens).
  if (!whitelistOn && (location.pathname === '/maintenance' || location.pathname === '/pending' || location.pathname === '/banned')) {
    return <Navigate to="/" replace />;
  }
  // Not logged in at all → /login (unless allowGuest is true and whitelistMode is OFF)
  if (!user) {
    // More permissive check: if whitelistMode is missing or explicitly false, allow guests
    const isWhitelistOff = !whitelistOn;
    // On /maintenance itself a guest stays only behind the wall (the page
    // is their landing there; without the wall the wall-off gate-page
    // redirect above has already sent them home to the public forum).
    // Without this spare a guest
    // fell into the isWhitelistOff branch, bounced to "/", and the old
    // maintenance branch above bounced straight back —
    // / <-> /maintenance at full CPU (browser-throttled navigation).
    if (maintenanceOn && whitelistOn && location.pathname === '/maintenance') {
      return children;
    }
    if (allowGuest && isWhitelistOff && !requireAdmin) {
      return children;
    }

    // If whitelist is OFF, we can send them to the home page directly instead of /login
    // This avoids a "LoginPage -> HomePage" double redirect flicker.
    if (isWhitelistOff) {
      return <Navigate to="/" replace />;
    }

    // Whitelist (White Wall for Guests) is ON → the login page is the wall.
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Banned status handling - only relevant if they are on /banned already or if they are "shadow logged out"
  if (isBanned) {
    // If whitelist is OFF, we always land them on the home page as a guest.
    // This satisfies the requirement to "keep them on the home page" during termination.
    if (!whitelistOn && location.pathname !== '/') {
      return <Navigate to="/" replace />;
    }
    // If whitelist is ON, we might still want to show them the /banned page if they navigate there
    if (whitelistOn && location.pathname !== '/banned') {
       return <Navigate to="/banned" replace />;
    }
  }

  // Pending status handling
  // When whitelistMode is OFF, pending users browse like spectators (read-only).
  // They are only blocked from routes that require posting or admin access.
  if (profile?.status === 'pending') {
    const isWhitelistOff = !whitelistOn;
    const treatedAsSpectator = isWhitelistOff && !requireAdmin && !requirePosting;
    // The DM area is the one exception to the white wall. A message addressed
    // to this member is not forum content — it is their own correspondence, and
    // the owner ruled that a pending member answers inside a dialogue somebody
    // opened with them. The DM route itself still checks the DM permission
    // below, and the server refuses a pending account that tries to OPEN one.
    const isDmRoute = requireDm;
    if (requireActive && !treatedAsSpectator && !isDmRoute && location.pathname !== '/pending') {
      return <Navigate to="/pending" replace />;
    }
  } else if (location.pathname === '/pending') {
    return <Navigate to="/" replace />;
  }

  if (requireAdmin && !permissionsReady) return null;
  if (requireAdmin && !canEnterAdmin) {
    return <Navigate to="/" replace />;
  }

  // Root-admin-only route: kick everyone except root/chief-admin back home
  if (requireRootAdmin && !isRootAdmin) {
    return <Navigate to="/" replace />;
  }

  // Posting-required route: spectators cannot post, create topics, etc.
  if (requirePosting && profile?.role === 'spectator') {
    return <Navigate to="/" replace />;
  }

  // DM-required route: requires USE_DIRECT_MESSAGES permission
  if (requireDm && !hasPermission(PERMISSIONS.USE_DIRECT_MESSAGES)) {
    return <Navigate to="/" replace />;
  }

  // Permission-gated route: single key or array of keys (any matching key grants access)
  if (requirePermission) {
    // Wait for the /me permission projection before judging. On a cold
    // deep link the projection has not landed yet and hasPermission
    // falls back to the public role registry — which carries NO
    // permissions for custom roles (deliberately: /roles publishes
    // badge fields only). Judging then bounced a legitimate holder
    // (e.g. a custom-role holder) home
    // before the answer arrived; rendering null here instead holds
    // the route under the provider preloader until it does. An
    // ANSWERED empty projection still denies below — only the
    // unanswered window waits.
    if (!permissionsReady) {
      return null;
    }
    const allowed = Array.isArray(requirePermission)
      ? requirePermission.some((perm) => hasPermission(perm))
      : hasPermission(requirePermission);
    if (!allowed) {
      return <Navigate to="/" replace />;
    }
  }

  return children;
};

export default ProtectedRoute;
