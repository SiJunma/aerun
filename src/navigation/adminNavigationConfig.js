// Compatibility exports for consumers of the old navigation module.
import { ADMIN_NAV_GROUPS, canOpenSection, filterNavByPermissions } from '../config/adminNavigation.js';

export { ADMIN_NAV_GROUPS };
export const canAccessNavItem = (item, hasPermission, isRoot = false) =>
  Boolean(item && typeof hasPermission === 'function' && canOpenSection(item, hasPermission, isRoot));

export const getFilteredNavGroups = (hasPermission, isRoot = false) =>
  filterNavByPermissions(ADMIN_NAV_GROUPS, hasPermission, isRoot);

export const findFirstAccessibleTab = (hasPermission, isRoot = false) =>
  getFilteredNavGroups(hasPermission, isRoot)[0]?.children[0]?.id ?? null;

export const findTabById = (tabId) =>
  ADMIN_NAV_GROUPS.flatMap((group) => group.children).find((item) => item.id === tabId) ?? null;
