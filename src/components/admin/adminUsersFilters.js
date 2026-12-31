// Shared sort/filter state for member lists (admin users tab +
// award grant picker, owner 2026-12-31). The value object is the
// wire shape fetchAdminUsers forwards, with `sortKey` standing in
// for the sort/order pair.

export const EMPTY_ADMIN_USERS_FILTERS = {
  sortKey: 'created_at-desc',
  role: '',
  status: '',
  verified: '',
  created_from: '',
  created_to: '',
  last_seen_from: '',
  last_seen_to: '',
  min_posts: '',
  max_posts: '',
  min_topics: '',
  max_topics: '',
  min_reputation: '',
  max_reputation: '',
};

export const adminUsersFilterParams = (filters) => {
  const { sortKey, ...rest } = filters || {};
  const [sort, order] = String(sortKey || 'created_at-desc').split('-');
  return { sort, order: order || 'desc', ...rest };
};

