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
