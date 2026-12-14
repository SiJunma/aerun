import { sendVisitTelemetry } from '../api/analytics';

/**
 * Telemetry Session Manager
 *
 * Implements client-side visit sessionization with a 30-minute inactivity window:
 * - Session ID stored in sessionStorage (per tab / session)
 * - If last action was > 30 minutes ago, generates a fresh session ID
 * - Dispatches visit event on first app load, path transitions, and sign-in transitions
 */

const SESSION_KEY = 'aerun:session:id';
const LAST_ACTIVE_KEY = 'aerun:session:last_active';
const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

function generateUUID() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 's_' + Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
}

/**
 * Returns current active session ID or creates a new one if timed out.
 */
export function getOrCreateSessionId() {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return generateUUID();
  }

  const now = Date.now();
  const existingId = sessionStorage.getItem(SESSION_KEY);
  const lastActiveStr = sessionStorage.getItem(LAST_ACTIVE_KEY);
  const lastActive = lastActiveStr ? parseInt(lastActiveStr, 10) : 0;

  if (existingId && lastActive && now - lastActive < SESSION_TIMEOUT_MS) {
    try {
      sessionStorage.setItem(LAST_ACTIVE_KEY, String(now));
    } catch {
      // Ignore storage quota errors
    }
    return existingId;
  }

  const newId = generateUUID();
  try {
    sessionStorage.setItem(SESSION_KEY, newId);
    sessionStorage.setItem(LAST_ACTIVE_KEY, String(now));
  } catch {
    // Ignore storage quota errors in private browsing
  }
  return newId;
}

/**
 * Touches the current session to keep it alive without re-sending telemetry.
 */
export function touchSession() {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    sessionStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
  } catch {
    // Ignore storage quota
  }
}

let lastSentPath = null;
let lastSentUserId = null;
let lastSentTime = 0;

// The cloud-backup OAuth callback lands with single-use secrets in the
// query (?code&state, or ?error&error_description on denial). Visit
// telemetry stores entry_path (and the referrer) server-side, where the
// admin visits dashboard renders it back — a recorded code/state would
// outlive the exchange in plain sight. So: on the callback path the
// whole query (and fragment) is dropped, and on every other path the
// code/state parameters are stripped while the rest of the query is
// kept exactly as-is, so ordinary telemetry (tabs, pagination, …) is
// unchanged. Applied in App.jsx where pathname+search is assembled and
// again here at the sink, so no caller can record them by accident.
const OAUTH_CALLBACK_PATH = '/auth/backup-cloud-oauth';
const SENSITIVE_QUERY_PARAMS = ['code', 'state'];

export function redactTelemetryEntryPath(entryPath) {
  if (!entryPath || typeof entryPath !== 'string') return entryPath;
  const hashIndex = entryPath.indexOf('#');
  const beforeHash = hashIndex === -1 ? entryPath : entryPath.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : entryPath.slice(hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  const path = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  // endsWith also covers an absolute referrer URL for the callback.
  if (path === OAUTH_CALLBACK_PATH || path.endsWith(OAUTH_CALLBACK_PATH)) {
    return path;
  }
  if (queryIndex === -1) return entryPath;
  const params = new URLSearchParams(beforeHash.slice(queryIndex + 1));
  if (!SENSITIVE_QUERY_PARAMS.some((name) => params.has(name))) return entryPath;
  SENSITIVE_QUERY_PARAMS.forEach((name) => params.delete(name));
  const query = params.toString();
  return query ? `${path}?${query}${hash}` : `${path}${hash}`;
}

/**
 * Sends a visit telemetry ping to the backend.
 * Protected against duplicate ping spam within 5 seconds on the same (path, userId).
 */
export async function sendTelemetryVisit(options = {}) {
  if (typeof window === 'undefined') return;

  const entryPath = redactTelemetryEntryPath(
    options.entryPath || window.location.pathname || '/'
  );
  const userId = options.userId || '';
  const referrer = redactTelemetryEntryPath(options.referrer || document.referrer || '');
  const now = Date.now();

  if (lastSentPath === entryPath && lastSentUserId === userId && now - lastSentTime < 5000) {
    return;
  }

  const sessionId = getOrCreateSessionId();
  let guestId = '';
  try {
    guestId = localStorage.getItem('aerun:guest:guest_id') || '';
  } catch {
    // ignore
  }
  // navigator.webdriver is true under Selenium, Playwright, Puppeteer, and
  // other automation drivers, even when they send an ordinary Chrome UA.
  const webdriver = typeof navigator !== 'undefined' && navigator.webdriver === true;

  lastSentPath = entryPath;
  lastSentUserId = userId;
  lastSentTime = now;

  try {
    await sendVisitTelemetry({
      session_id: sessionId,
      guest_id: guestId,
      entry_path: entryPath,
      referrer,
      webdriver,
    });
  } catch {
    // Silently ignore telemetry errors to never degrade user browsing experience
  }
}
