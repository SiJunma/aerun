// @ts-check

/**
 * @param {import('../contracts/designs').AssignmentInput} raw
 * @returns {import('../contracts/designs').DesignAssignment}
 */
export function projectDesignAssignment(raw) {
  return {
    // Designer assignment (S9): `assigned_user_ids` rides only a
    // manage_designs holder's authorised response; an assigned account
    // learns "mine" from `assigned_to_me` — the public payload never
    // carries another account's uid.
    assignedUserIds: Array.isArray(raw.assigned_user_ids)
      ? raw.assigned_user_ids.filter((id) => typeof id === 'string' && id)
      : (Array.isArray(raw.assignedUserIds) ? raw.assignedUserIds : []),
    // Display twin of the assignment (same manage_designs gate): the
    // editor chips render nickname/avatar straight from the card
    // response — no per-account fetch on open.
    assignedUsers: Array.isArray(raw.assigned_users)
      ? raw.assigned_users
        .filter((u) => u && typeof u.id === 'string' && u.id)
        .map((u) => ({
          id: u.id,
          nickname: typeof u.nickname === 'string' && u.nickname ? u.nickname : u.id,
          avatar_url: typeof u.avatar_url === 'string' ? u.avatar_url : '',
        }))
      : (Array.isArray(raw.assignedUsers) ? raw.assignedUsers : []),
    assignedToMe: Boolean(raw.assigned_to_me ?? raw.assignedToMe),
  };
}

// A cached copy written before the server enriched the assignment
// (assigned_users) carries assignedUserIds with no display entries, and
// the editor chips fall back to showing the raw uid. Such a copy is
// stale by shape, not by age: the server always answers assigned_users
// in the same order and length as assigned_user_ids (a missing account
// keeps a placeholder entry), so any mismatch means refetch once and
// overwrite — the next open is a plain cache hit again.
/** @param {import('../contracts/designs').DesignAssignment | import('../contracts/designs').PreEnrichmentCache} cached */
export function cachedAssignmentStale(cached) {
  const ids = cached?.assignedUserIds;
  if (!Array.isArray(ids) || ids.length === 0) return false;
  const users = cached.assignedUsers;
  return !Array.isArray(users)
    || users.length !== ids.length
    || users.some((u, i) => u?.id !== ids[i]);
}

/**
 * @param {import('../contracts/designs').DesignAssignment | import('../contracts/designs').PreEnrichmentCache} card
 * @returns {import('../contracts/designs').AssignmentForm}
 */
export function assignmentForm(card) {
  return {
    assignedUserIds: card.assignedUserIds || [],
    // Chips come enriched from the card payload (assigned_users); the
    // id-as-nickname map is only a fallback for a payload without it.
    assignedUsers: Array.isArray(card.assignedUsers)
      && card.assignedUsers.length === (card.assignedUserIds || []).length
      && card.assignedUsers.length > 0
      ? card.assignedUsers
      : (card.assignedUserIds || []).map((id) => (
        { id, nickname: id, avatar_url: '' }
      )),
  };
}
