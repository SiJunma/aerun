import React, { useState, useEffect, useEffectEvent, useMemo, useCallback, useRef } from 'react';
import { TooltipTrigger } from '../components/common/Tooltip';
import { Search, User, Calendar, Clock, RefreshCw, LayoutGrid, List, MessageCircle, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useI18n } from '../contexts/I18nProvider';
import { useAuth } from '../contexts/AuthProvider';
import { PERMISSIONS, CHIEF_ADMIN_ID, ADMIN_ROLE_ID } from '../constants/permissions';
import { fetchMembers, toMembersRow, withLegacyDates } from '../api/auth-resources';
import { subscribeToRtdbStatuses } from '../api/rtdb-presence';
import ForumBreadcrumbs from '../components/common/ForumBreadcrumbs';
import ForumRoleBadge from '../components/common/ForumRoleBadge';
import ForumPagination from '../components/common/ForumPagination';
import { CustomSelect } from '../components/common/CustomSelect';
import Timestamp from '../components/common/Timestamp';
import { toMillis as sharedToMillis } from '../utils/dates';
import ErrorCard from '../components/common/ErrorCard';
import ForumEmptyState from '../components/common/ForumEmptyState';
import MembersRowSkeleton from '../components/common/MembersRowSkeleton';
import MemberItem from '../components/members/MemberItem';
import MembersToolbar from '../components/members/MembersToolbar';
import MembersList from '../components/members/MembersList';

// The legacy pseudo-role labels are no longer used for sorting: the server
// orders by the stored role id, since the rendered label lives in the roles
// registry, which the public route must not join.
const LEGACY_PSEUDO_ROLE_LABELS = {
  banned: 'Banned',
  pending: 'Pending',
  deleted: 'Deleted'
};
void LEGACY_PSEUDO_ROLE_LABELS;

// Server-side ordering keys — the allow-list GET /api/aerun/users accepts.
// The role key orders by the stored role id: the rendered label lives in the
// roles registry, which the public route must not join.
const MEMBER_SORT_OPTIONS = {
  nickname: (dir) => ({ sort: 'nickname', order: dir }),
  role: (dir) => ({ sort: 'role', order: dir }),
  last_seen: (dir) => ({ sort: 'last_seen', order: dir }),
  post_count: (dir) => ({ sort: 'post_count', order: dir }),
  reputation: (dir) => ({ sort: 'reputation', order: dir }),
  created_at: (dir) => ({ sort: 'created_at', order: dir }),
};

import { usePageTitle } from '../contexts/TitleProvider';
import { useToast } from '../contexts/ToastProvider';

const MembersPage = () => {
  const { t, lang } = useI18n();
  const { profile, updateSettings, settings, roles, hasPermission } = useAuth();
  const { setPageTitle } = usePageTitle();
  const { showToast } = useToast();
  const [users, setUsers] = useState([]);
  const [rtdbStatuses, setRtdbStatuses] = useState({});
  // The board is server-paginated: the server narrows (search) and orders
  // (sort/order) BEFORE the page is cut, and answers with the envelope
  // {items, totalItems, totalPages}. One request renders one page — this page
  // no longer asks for every page at once just to render the whole board.
  const [page, setPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [roleFilter, setRoleFilter] = useState('');
  const [roleCounts, setRoleCounts] = useState({});
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState('last_seen');
  const [sortOrder, setSortOrder] = useState('desc');
  const [isRefreshing, setIsRefreshing] = useState(false);
  // Bumped by the refresh button; the loader effect re-reads the current page.
  const [refreshNonce, setRefreshNonce] = useState(0);
  // RES-03: load-failure state. The old catch zeroed the board, so a
  // network failure and an actually-empty board were the same render.
  const [membersError, setMembersError] = useState(null);
  const [membersLoading, setMembersLoading] = useState(true);
  const sortKey = MEMBER_SORT_OPTIONS[sortField] ? `${sortField}-${sortOrder}` : 'last_seen-desc';
  const sortParams = useMemo(() => {
    const option = MEMBER_SORT_OPTIONS[sortField] || MEMBER_SORT_OPTIONS.last_seen;
    return option(sortOrder);
  }, [sortField, sortOrder]);

  const handleRefresh = () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    // The toast confirms the ACTION, not the outcome. The board is
    // server-paginated and the walk is bounded by the server's own
    // totalPages, so there is no single number here that means "how
    // current is this" — reporting a count would imply a certainty the
    // page does not have.
    //
    // The load is fire-and-forget, so the spinner is released on a short
    // timer: a spinner that never stops is worse than one that ends a
    // moment early.
    setRefreshNonce(n => n + 1);
    setTimeout(() => {
      setIsRefreshing(false);
      showToast(t('forum.members_refreshed'), 'success');
    }, 600);
  };

  useEffect(() => {
    setPageTitle(t('nav.members', 'Участники'));
  }, [setPageTitle, t, lang]);
  
  // The layout switch. One DOM, two presentations: `data-view` on the page
  // root restyles the same nodes (dense rows ↔ card grid), so this state is
  // only a presentation preference. It persists in the SAME profile setting
  // the old stacked/table switch used ('stacked' ↔ cards, 'table' ↔ list),
  // so a saved preference survives the redesign unchanged.
  const [viewMode, setViewMode] = useState(profile?.settings?.member_view_style === 'stacked' ? 'cards' : 'list');

  // Keep local state in sync if profile changes (e.g., from another tab)
  useEffect(() => {
    if (profile?.settings?.member_view_style) {
      setTimeout(() => setViewMode(profile.settings.member_view_style === 'stacked' ? 'cards' : 'list'), 0);
    }
  }, [profile?.settings?.member_view_style]);

  const handleViewMode = async (mode) => {
    setViewMode(mode);
    if (updateSettings) {
      await updateSettings({ member_view_style: mode === 'cards' ? 'stacked' : 'table' });
    }
  };

  // The search field holds the LIVE input; the COMMITTED value only changes
  // 400 ms after the last keystroke, so typing "anna" costs one server read,
  // not four, and every commit returns the board to page 1.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // One request renders one page. `fetchMembers` narrows and orders on the
  // server, so the envelope's totals are the NARROWED set's.
  //
  // The fetch lives in an effect event, not in the effect body and not in a
  // plain callback: setting `membersLoading` synchronously inside the effect
  // — even through a callback — triggers cascading renders. The event reads
  // the latest page/search/sort from its closure, so the effect below only
  // lists the keys that should re-trigger the fetch. The token replaces the
  // old `alive` flag — a newer fetch invalidates an older one, so a slow
  // page-1 response can't overwrite a fresh page-2 board.
  const fetchTokenRef = useRef(0);
  const loadMembers = useEffectEvent(() => {
    const token = ++fetchTokenRef.current;
    setMembersLoading(true);
    fetchMembers({ page, search, role: roleFilter, sort: sortParams.sort, order: sortParams.order })
      .then(res => {
        if (fetchTokenRef.current !== token) return;
        setMembersError(null);
        const items = (res?.items || []).map(u => withLegacyDates(toMembersRow(u)));
        const tp = Math.max(1, res?.totalPages ?? 1);
        setUsers(items);
        setTotalItems(res?.totalItems ?? 0);
        setTotalPages(tp);
        setRoleCounts(res?.roleCounts || {});
        // A page that emptied out under us — rows deleted on the last page,
        // a search that narrowed — steps back to the last real one instead
        // of showing an empty table forever.
        if (items.length === 0 && page > tp) setPage(tp);
      })
      .catch((err) => {
        if (fetchTokenRef.current === token) {
          // RES-03: save the error instead of zeroing the board. The
          // old catch set users/totalItems/totalPages to empty values,
          // so a network failure rendered exactly like "0 participants"
          // — the silent half of the bug. The ErrorCard branch below
          // carries the error and the retry nonce instead.
          setMembersError(err);
          console.error('[MembersPage] fetchMembers failed:', err);
        }
      })
      .finally(() => {
        if (fetchTokenRef.current === token) setMembersLoading(false);
      });
  });

  useEffect(() => {
    loadMembers();
  }, [page, search, roleFilter, sortParams, refreshNonce]);

  useEffect(() => {
    const unsubStatuses = subscribeToRtdbStatuses(setRtdbStatuses);
    return () => {
      unsubStatuses();
    };
  }, []);

  const formatDate = (timestamp) => {
    if (!timestamp) return '...';
    try {
      const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
      return <Timestamp date={date} />;
    } catch {
      return '...';
    }
  };

  // toMillis normalises anything date-shaped into epoch ms, or 0 when there is
  // no usable value. `last_seen` arrives as an ISO string from the staff DTO
  // and as epoch ms from the live presence cache, so both spellings have to be
  // accepted in one place rather than at each call site.
  //
  // It is the shared `toMillis`, not a third local copy: the local version fed
  // `Date.parse` PocketBase's space-instead-of-"T" form raw, and an engine that
  // reads that as local time shifts the instant by the whole UTC offset — which
  // is how a member who is online right now gets a LAST SEEN reading in the
  // future.
  const toMillis = (value) => sharedToMillis(value);

  // getUserLastSeen resolves the LAST SEEN column through three sources, most
  // precise first.
  //
  // This chain is what makes the column non-empty. It previously had exactly
  // one working source — the live presence cache — and that cache is a
  // deliberately disposable in-process map that drops a member 75 seconds after
  // their last heartbeat (and is empty entirely after a server restart). So the
  // column was blank for every member who was not connected at that instant,
  // which is nearly all of them, and the "..." was not a transient state but
  // the permanent resting state of the column.
  //
  //   1. Live presence. Exact to the last beat, but only while connected.
  //   2. users.last_seen. The durable last-visit clock the backend persists
  //      (migration 1767300000, written by the heartbeat and by registration).
  //      This is the real answer for an offline member.
  //   3. created_at. Registration is itself real activity, so this is a true
  //      lower bound rather than a placeholder — the one case where the column
  // can legitimately show the account's age and nothing more.
  //
  // `updated_at` is deliberately NOT in the chain: it is a record edit time and
  // moves on every import and settings write, so it would confidently display
  // the date of the last import as if it were the date the person was last
  // seen. That is why the backend grew a real column instead.
  const getUserLastSeen = useCallback((u) => {
    const live = rtdbStatuses[u.id] || rtdbStatuses[u.uid];
    if (live) {
      const lastActive = toMillis(live.last_activity) || toMillis(live.last_seen);
      if (lastActive > 0) return lastActive;
    }
    return toMillis(u.last_seen) || toMillis(u.created_at ?? u.created) || 0;
  }, [rtdbStatuses]);

  const formatLastSeen = (timestamp) => {
    if (!timestamp) return '...';
    try {
      const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
      return <Timestamp date={date} />;
    } catch {
      return '...';
    }
  };

  // The rows are already filtered and ordered by the server: `users` holds
  // exactly one page of the narrowed, ordered set. No client-side sort or
  // filter remains — it was the reason this page fetched the whole board.
  const tableUsers = users;


  // Role pills: the strip is built from the REGISTRY order (so the pills are
  // stable and labelled by the same visuals the badges use), showing a pill
  // only for a role the server counted. The counts come from `roleCounts` —
  // per-role totals over the search-narrowed set — never from the visible
  // page, which would lie the moment the board spans more than one page.
  //
  // The chief admin (`root`) gets NO pill of its own: everywhere else in the
  // project it already renders as an ordinary administrator (getRoleVisuals
  // folds root → admin; the admin panel badge is the same chip), so the
  // strip folds its count into the admin pill and filters through it — the
  // server's ?role=admin covers both stored ids.
  const rolePills = useMemo(() => {
    const counts = roleCounts || {};
    const total = Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
    const chiefCount = Number(counts[CHIEF_ADMIN_ID]) || 0;
    const pills = roles
      .filter((role) => role.id !== CHIEF_ADMIN_ID)
      .filter((role) => {
        if (role.id === ADMIN_ROLE_ID) return (Number(counts[ADMIN_ROLE_ID]) || 0) + chiefCount > 0;
        return counts[role.id] != null;
      })
      .map((role) => ({
        id: role.id,
        label: role.name,
        count: (Number(counts[role.id]) || 0) + (role.id === ADMIN_ROLE_ID ? chiefCount : 0),
      }));
    return { total, pills };
  }, [roles, roleCounts]);

  const handleRoleFilter = (roleId) => {
    setRoleFilter(roleId);
    setPage(1);
  };

  const handleResetFilters = () => {
    setSearchInput('');
    setSearch('');
    setRoleFilter('');
    setPage(1);
  };

  // Presence: the same live map the LAST SEEN column resolves through. A
  // member in it is connected RIGHT NOW — that is the mockup's green dot and
  // "Online now" chip; everyone else shows their durable last-seen time.
  const isOnlineNow = (u) => Boolean(rtdbStatuses[u.id] || rtdbStatuses[u.uid]);

  // The profile's DM gate (ProfileHeaderActions): only an admitted viewer may
  // message, never about themselves, never to a banned/deleted account. The
  // board excludes deleted accounts server-side, so the deleted case cannot
  // occur here; banned can.
  const canMessage = (u) => (
    hasPermission(PERMISSIONS.USE_DIRECT_MESSAGES)
    && profile?.status !== 'pending'
    && u.status !== 'banned'
    && profile?.id !== u.id
  );

  // Plain numbers, no thousand separators (owner, 2026-12-29).
  const formatNumber = (value) => String(Number(value) || 0);

  // RES-03: a load failure renders the error card, not an empty board.
  // The old catch zeroed users/totalItems/totalPages, so "no members"
  // and "the request failed" were the same render. The guard keeps the
  // card off a board that already has rows from an earlier page — a
  // pagination error during search must not blank the board the member
  // is already reading; only a first-load failure is the card's job.
  if (membersError && !membersLoading && users.length === 0) {
    return (
      <main id="members-page" className="members-page" data-view={viewMode}>
        <ErrorCard
          title={t('forum.failed_load_members')}
          error={membersError}
          onRetry={() => {
            setMembersError(null);
            setRefreshNonce((n) => n + 1);
          }}
        />
      </main>
    );
  }


  const isEmptyBoard = !membersLoading && tableUsers.length === 0;
  const hasActiveFilter = Boolean(search || roleFilter);


  return (
    <main id="members-page" className="members-page" data-view={viewMode}>
      <nav id="topic-breadcrumbs-top" aria-label={t('nav.members')}>
        <ForumBreadcrumbs
          items={[{ label: t('nav.members'), active: true }]}
        />
      </nav>

      <header id="members-header" className="members-header">
        <h1 className="members-title">
          <User size={28} className="members-title__icon" aria-hidden="true" />
          <span>{t('nav.members')}</span>
          <span className="ui-tabs__badge members-title__count">{totalItems}</span>
        </h1>
        <p className="ui-muted members-subtitle">{t('forum.members_title')}</p>
      </header>

      <MembersToolbar
        searchInput={searchInput}
        onSearchInputChange={setSearchInput}
        sortKey={sortKey}
        onSortChange={(next) => {
          const [field, order] = next.split('-');
          setSortField(field);
          setSortOrder(order);
          setPage(1);
        }}
        isRefreshing={isRefreshing}
        onRefresh={handleRefresh}
        viewMode={viewMode}
        onViewModeChange={handleViewMode}
        roleFilter={roleFilter}
        rolePills={rolePills}
        onRoleFilterChange={handleRoleFilter}
      />

      <MembersList
        loading={membersLoading}
        showSkeletons={membersLoading && users.length === 0}
        users={tableUsers}
        isEmptyBoard={isEmptyBoard}
        hasActiveFilter={hasActiveFilter}
        showGamePosts={settings?.enableGameTopics}
        showReputation={settings?.enableReputation}
        renderMember={(u) => (
          <MemberItem
            key={u.id}
            user={u}
            online={isOnlineNow(u)}
            lastSeenMs={getUserLastSeen(u)}
            showGamePosts={Boolean(settings?.enableGameTopics)}
            showReputation={Boolean(settings?.enableReputation)}
            canMessage={canMessage(u)}
            formatDate={formatDate}
            formatLastSeen={formatLastSeen}
            formatNumber={formatNumber}
          />
        )}
        onResetFilters={handleResetFilters}
      />

      <nav id="members-pagination-bottom" className="members-pagination" aria-label="Pagination">
        <span className="ui-muted members-pagination__total">
          {t('forum.members_total', { count: totalItems })}
        </span>
        <ForumPagination
          currentPage={page}
          totalPages={totalPages}
          onPageChange={setPage}
        />
      </nav>
    </main>
  );
};

export default MembersPage;


