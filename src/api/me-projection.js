// @ts-check

/**
 * @param {import('../contracts/me').MePollFields | null} me
 * @returns {import('../contracts/me').EffectivePermissionsView}
 */
export function projectEffectivePermissions(me) {
  return {
    permissions: Array.isArray(me?.permissions) ? me.permissions : [],
    role: me?.role || '',
    status: me?.status || '',
    // The navbar's Designs entry keys off this; dropping it here
    // silently hid the designer hub from every assigned account on
    // an open forum, where this poll is the only /me read.
    has_assigned_designs: me?.has_assigned_designs === true,
  };
}
