// @ts-check
/** @import * as B from '../contracts/backups' */
import { archiveForm } from './file-form.js';
import { showWriteLockToastIfNeeded } from './backup-toast.js';
export { registerBackupToast, isBackupInProgressError, showWriteLockToastIfNeeded } from './backup-toast.js';
import { sendApi, pbUrl } from './pocketbase';

// Admin backups API (PLAN_Admin_Backups.md phases 1-3).
//
// The server is the authority: every route is root-only there, and the
// panel hides the section from everyone else. These helpers only move
// the payloads. The write-lock refusal (503 + data.backup_in_progress)
// is translated into the plan's toast here, in one place, so every
// caller -- the backups tab itself and any other mutation surface --
// shows the same "backup in progress, retry in a moment" wording
// instead of a raw server error (plan §3.4).

// fetchBackups reads the whole section state in one round trip:
// { backups, summary, settings }.
/** @returns {Promise<B.List>} */
export const fetchBackups = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups');
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// createBackup starts one manual backup and resolves with the new
// catalog row plus the refreshed lists.
/** @returns {Promise<B.Created>} */
export const createBackup = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups', { method: 'POST', body: /** @satisfies {B.Empty} */ ({}) });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// runBackupNow is the retry/manual trigger (POST /admin/backups/run-now).
/** @returns {Promise<B.Run>} */
export const runBackupNow = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups/run-now', { method: 'POST', body: /** @satisfies {B.Empty} */ ({}) });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// deleteBackup removes one catalog file.
/** @param {string} name @returns {Promise<B.Removed>} */
export const deleteBackup = async (name) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/${encodeURIComponent(name)}`, /** @satisfies {B.Delete} */ ({ method: 'DELETE' }));
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// updateBackupSettings saves retention + the auto-backup schedule.
/** @param {B.Schedule} settings @returns {Promise<B.Catalog>} */
export const updateBackupSettings = async (settings) => {
  try {
    return await sendApi('/api/aerun/admin/backups/settings', {
      method: 'PATCH',
      body: /** @satisfies {B.Schedule} */ (settings),
    });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// requestRestore queues a restore task (phase 4). The server runs
// the full pre-flight and refuses newer/broken archives; a
// no-manifest archive answers 409 with
// restore_needs_no_manifest_confirm until the caller re-asks with
// confirmNoManifest, and a foreign archive (another install's
// manifest -- a prod backup carried onto a local instance) answers
// 409 with restore_needs_foreign_confirm until the caller re-asks
// with confirmForeign. The actual swap is performed by the external
// helper while the service is stopped.
/** @param {string} name @returns {Promise<B.Queued>} */
export const requestRestore = async (name, { confirmNoManifest = false, confirmForeign = false } = {}) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/${encodeURIComponent(name)}/restore`, {
      method: 'POST',
      body: /** @satisfies {B.Restore} */ ({ confirm_no_manifest: confirmNoManifest, confirm_foreign: confirmForeign }),
    });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// clearRestoreStatus dismisses a finished outcome banner.
/** @returns {Promise<B.Cleared>} */
export const clearRestoreStatus = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups/restore-status/clear', {
      method: 'POST',
      body: /** @satisfies {B.Empty} */ ({}),
    });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// ── Offsite cloud destinations (phase 6) ──────────────────────────────
// Root-only on the server; payloads carry masked secrets only.

/** @returns {Promise<B.CloudList>} */
export const fetchCloudDestinations = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups/cloud');
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

/** @param {B.CloudCreate} payload @returns {Promise<B.Saved>} */
export const createCloudDestination = async (payload) => {
  try {
    return await sendApi('/api/aerun/admin/backups/cloud', { method: 'POST', body: /** @satisfies {B.CloudCreate} */ (payload) });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

/** @param {string} id @param {B.CloudPatch} payload @returns {Promise<B.Saved>} */
export const updateCloudDestination = async (id, payload) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}`, { method: 'PATCH', body: /** @satisfies {B.CloudPatch} */ (payload) });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

/** @param {string} id @returns {Promise<B.Dropped>} */
export const deleteCloudDestination = async (id) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}`, /** @satisfies {B.Delete} */ ({ method: 'DELETE' }));
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

/** @param {string} id @returns {Promise<B.Tested>} */
export const testCloudDestination = async (id) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}/test`, { method: 'POST', body: /** @satisfies {B.Empty} */ ({}) });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

/** @param {string} id @returns {Promise<B.Sent>} */
export const uploadLatestToCloud = async (id) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}/upload-latest`, { method: 'POST', body: /** @satisfies {B.Empty} */ ({}) });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

/** @param {string} id @returns {Promise<B.Started>} */
export const startCloudOAuth = async (id) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}/oauth/start`, { method: 'POST', body: /** @satisfies {B.Empty} */ ({}) });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// exchangeCloudOAuth completes the provider OAuth flow: the frontend
// callback page (/auth/backup-cloud-oauth) forwards the provider's
// code+state here with the root session attached by sendApi.
/** @param {B.Exchange} fields @returns {Promise<B.Connected>} */
export const exchangeCloudOAuth = async ({ provider, code, state }) => {
  try {
    return await sendApi('/api/aerun/admin/backups/cloud/oauth/exchange', {
      method: 'POST',
      body: /** @satisfies {B.Exchange} */ ({ provider, code, state }),
    });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

/** @param {B.EncryptionBody} payload @returns {Promise<B.Encryption>} */
export const updateCloudEncryption = async (payload) => {
  try {
    return await sendApi('/api/aerun/admin/backups/cloud/encryption', { method: 'PATCH', body: /** @satisfies {B.EncryptionBody} */ (payload) });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// downloadBackupUrl is the direct stream URL for a catalog file. The
// caller opens it in a new tab / via an anchor download; the server
// streams the canonical name.
/** @param {string} name */
export const downloadBackupUrl = (name) =>
  `${pbUrl}/api/aerun/admin/backups/${encodeURIComponent(name)}/download`;

// uploadBackup posts one .tgz with optional overwrite consent and an
// XHR-free progress callback (fetch has no upload progress; the caller
// shows an indeterminate state -- the archive is small and the server
// stages it before verifying).
/** @param {File} file @returns {Promise<B.Uploaded>} */
export const uploadBackup = async (file, { overwrite = false } = {}) => {
  const form = archiveForm(['file', file, file.name], overwrite ? ['overwrite', 'true'] : undefined);
  try {
    return await sendApi('/api/aerun/admin/backups/upload', {
      method: 'POST',
      body: form,
    });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};
