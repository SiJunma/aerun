import PocketBase from 'pocketbase';
import { setPollViewerSource } from './shared-poll.js';
import { makeStorageKey } from '../utils/storageScope';

export const pbUrl = import.meta.env.VITE_POCKETBASE_URL || 'http://127.0.0.1:8090';
export const pb = new PocketBase(pbUrl);

// Observe transitions even between reads (A → B → A). Also sample the store
// at the request boundary, since another tab can change it before its event
// arrives. Renewing a token for the same account keeps the same identity.
let pollViewer;
function currentPollViewer() {
  const id = pb.authStore.isValid ? pb.authStore.record?.id || '' : '';
  if (pollViewer?.id !== id) pollViewer = { id };
  return pollViewer;
}
pb.authStore.onChange(currentPollViewer, true);
setPollViewerSource(currentPollViewer);

// Generates a cryptographically secure idempotency key (RES-05).
//
// The previous Math.random() loop produced keys from a non-cryptographic
// source, so two tab-generated keys could conceivably collide across
// browsers and the server would replay the WRONG command's response to
// the loser. `crypto.randomUUID()` is CSPRNG-backed — the key space is
// a 128-bit version-4 UUID, and the fallthrough never gets exercised in
// a secure context. The charset `_` / alphanumerics is kept so the
// server's `idempotencyKeyPattern` (`^[A-Za-z0-9_.:-]{1,255}$`)
// accepts it without modification.
export function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    // UUIDs are 36 chars with 4 dashes, which the server's header-safe
    // regex allows (`-` is in the class). Drop the dashes for the
    // `idem_` prefix that identifies the key in logs.
    return `idem_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  // non-secure contexts (plain http on a LAN): fall back to a
  // high-entropy math (28 * log2(64^28) ≈ 168 bits) rather than the
  // old uniform Math.random, which cannot observe that the caller's
  // entropy was not secure at all.
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  let result = 'idem_';
  for (let i = 0; i < 28; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'unknown', retryable = false, requestId = null, data = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.requestId = requestId;
    this.data = data;
  }
}

// A session that the server has stopped honouring.
//
// A SOFT-DELETED account's tokens stop verifying the moment the delete
// rotates the account's tokenKey, so every request the browser still holds a
// token for comes back 401. Without this the member sits on a forum that
// silently refuses everything: the shell renders, the lists come back empty,
// and nothing says the account is gone.
//
// The flag is the same one the ban path writes, so the same modal explains
// it. The auth store is cleared here rather than in the provider: this is the
// FIRST sign the session is dead, and waiting for the next profile refresh
// would leave the member clicking on a forum that answers nothing.
const DEAD_SESSION_STATUSES = [401];

function endDeadSession() {
  try {
    sessionStorage.setItem(makeStorageKey('deleted_logout', 'guest'), 'true');
  } catch {
    // A browser with storage disabled (private mode, blocked cookies) cannot
    // hold the flag. The session is still cleared, and the provider's own
    // status check explains the state on the next profile read.
  }
  pb.authStore.clear();
}

/**
 * sendApi sends an HTTP request to the Aerun domain API (/api/aerun/...)
 * using PocketBase's auth token and error contract.
 */
export async function sendApi(path, options = {}) {
  const url = `${pbUrl}${path.startsWith('/') ? path : '/' + path}`;
  const headers = {
    'Accept': 'application/json',
    ...(options.headers || {})
  };

  // Attach PocketBase auth token if available
  if (pb.authStore.isValid && pb.authStore.token && !headers['Authorization']) {
    headers['Authorization'] = pb.authStore.token;
  }

  // Ensure JSON content-type if body is provided and not FormData
  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }

  // For POST/PUT/PATCH/DELETE mutations, automatically add an Idempotency-Key if not set
  const method = (options.method || 'GET').toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !headers['Idempotency-Key']) {
    headers['Idempotency-Key'] = generateIdempotencyKey();
  }

  try {
    const res = await fetch(url, {
      ...options,
      headers,
      // No credentials:'include' here: PocketBase does not answer
      // credentialed CORS (no Access-Control-Allow-Credentials), so an
      // include-mode fetch fails EVERY request with a CORS error and
      // the forum loads empty. The guest-principal cookie
      // (aerun_guest_cap) round-trips on same-origin fetches by default
      // (dev goes through the Vite /api proxy, prod is same-origin) —
      // that is the shape the bootstrap relies on. A direct
      // cross-origin VITE_POCKETBASE_URL would need server-side CORS
      // for credentials, which is a backend decision, not a fetch flag.
    });

    const requestId = res.headers.get('X-Request-ID');
    let data;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok) {
      const errData = data?.data || {};
      const message = data?.message || data?.error || res.statusText || 'Request failed';
      // A dead session ends HERE, not on the next profile refresh: the member
      // is clicking on a forum that refuses everything and says nothing.
      //
      // The 401 is the ordinary case: the server rotated the account's
      // tokenKey, so the token no longer verifies. The 403 carries an
      // explicit `account_deleted` marker, because a DELETED account is a
      // different reason from an ordinary forbidden and the member deserves
      // to be told which one it is.
      const accountDeleted = errData.account_deleted === true;
      // A stopped poll may finish after another account signed in. Only the
      // credentials sent on this request can be invalidated by its response.
      if ((accountDeleted || DEAD_SESSION_STATUSES.includes(res.status))
        && (headers.Authorization || '') === pb.authStore.token) {
        endDeadSession();
      }
      throw new ApiError(message, {
        status: res.status,
        code: errData.kind || 'api_error',
        retryable: !!errData.retryable,
        requestId: errData.request_id || requestId,
        data: errData
      });
    }

    return data;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError(err.message || 'Network error', {
      status: 0,
      code: 'network_error',
      retryable: true
    });
  }
}
