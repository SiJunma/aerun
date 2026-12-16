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

const WRITE_LOCK_TOAST = {
  en: 'A backup is being created right now. Please wait a moment and try again.',
  ru: 'Сейчас создаётся бэкап. Подождите немного и повторите действие.',
};

let toastShower = null;

// registerBackupToast lets the app wire the real toast implementation
// in without creating a circular import (ToastProvider is mounted in
// main.jsx above every API consumer). Called once from AdminPage / the
// backups tab on mount; until then the refusal still rejects normally
// and the caller surfaces it.
export const registerBackupToast = (showToast) => {
  toastShower = typeof showToast === 'function' ? showToast : null;
};

const currentLang = () => {
  try {
    return localStorage.getItem('aerun-lang') || 'en';
  } catch {
    return 'en';
  }
};

// isBackupInProgressError recognises the write-lock refusal on the
// ApiError shape sendApi produces (data.kind / data flags).
export const isBackupInProgressError = (err) =>
  !!err && (err.data?.backup_in_progress === true || err.status === 503);

// showWriteLockToastIfNeeded shows the plan's write-lock toast for a
// refusal and reports whether it matched, so callers can skip their
// own error surface for that case. Returns true when the error was a
// write-lock refusal.
export const showWriteLockToastIfNeeded = (err) => {
  if (!isBackupInProgressError(err)) return false;
  if (toastShower) {
    toastShower(WRITE_LOCK_TOAST[currentLang()] || WRITE_LOCK_TOAST.en, 'warning');
  }
  return true;
};

// fetchBackups reads the whole section state in one round trip:
// { backups, summary, settings }.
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
export const createBackup = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups', { method: 'POST', body: {} });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// runBackupNow is the retry/manual trigger (POST /admin/backups/run-now).
export const runBackupNow = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups/run-now', { method: 'POST', body: {} });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// deleteBackup removes one catalog file.
export const deleteBackup = async (name) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/${encodeURIComponent(name)}`, { method: 'DELETE' });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// updateBackupSettings saves retention + the auto-backup schedule.
export const updateBackupSettings = async (settings) => {
  try {
    return await sendApi('/api/aerun/admin/backups/settings', {
      method: 'PATCH',
      body: settings,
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
export const requestRestore = async (name, { confirmNoManifest = false, confirmForeign = false } = {}) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/${encodeURIComponent(name)}/restore`, {
      method: 'POST',
      body: { confirm_no_manifest: confirmNoManifest, confirm_foreign: confirmForeign },
    });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// clearRestoreStatus dismisses a finished outcome banner.
export const clearRestoreStatus = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups/restore-status/clear', {
      method: 'POST',
      body: {},
    });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// ── Offsite cloud destinations (phase 6) ──────────────────────────────
// Root-only on the server; payloads carry masked secrets only.

export const fetchCloudDestinations = async () => {
  try {
    return await sendApi('/api/aerun/admin/backups/cloud');
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

export const createCloudDestination = async (payload) => {
  try {
    return await sendApi('/api/aerun/admin/backups/cloud', { method: 'POST', body: payload });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

export const updateCloudDestination = async (id, payload) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

export const deleteCloudDestination = async (id) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

export const testCloudDestination = async (id) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}/test`, { method: 'POST', body: {} });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

export const uploadLatestToCloud = async (id) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}/upload-latest`, { method: 'POST', body: {} });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

export const startCloudOAuth = async (id) => {
  try {
    return await sendApi(`/api/aerun/admin/backups/cloud/${encodeURIComponent(id)}/oauth/start`, { method: 'POST', body: {} });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// exchangeCloudOAuth completes the provider OAuth flow: the frontend
// callback page (/auth/backup-cloud-oauth) forwards the provider's
// code+state here with the root session attached by sendApi.
export const exchangeCloudOAuth = async ({ provider, code, state }) => {
  try {
    return await sendApi('/api/aerun/admin/backups/cloud/oauth/exchange', {
      method: 'POST',
      body: { provider, code, state },
    });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

export const updateCloudEncryption = async (payload) => {
  try {
    return await sendApi('/api/aerun/admin/backups/cloud/encryption', { method: 'PATCH', body: payload });
  } catch (err) {
    showWriteLockToastIfNeeded(err);
    throw err;
  }
};

// downloadBackupUrl is the direct stream URL for a catalog file. The
// caller opens it in a new tab / via an anchor download; the server
// streams the canonical name.
export const downloadBackupUrl = (name) =>
  `${pbUrl}/api/aerun/admin/backups/${encodeURIComponent(name)}/download`;

// uploadBackup posts one .tgz with optional overwrite consent and an
// XHR-free progress callback (fetch has no upload progress; the caller
// shows an indeterminate state -- the archive is small and the server
// stages it before verifying).
export const uploadBackup = async (file, { overwrite = false } = {}) => {
  const form = new FormData();
  form.append('file', file, file.name);
  if (overwrite) form.append('overwrite', 'true');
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
