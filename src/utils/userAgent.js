// Short human-readable label for a device from its user-agent string, e.g.
// "Opera · Windows" or "Opera · Android 10". The raw UA dump used to be
// rendered in the devices table and told nobody anything — this is all
// that remains of it. Browser and OS names are proper nouns, so the label
// needs no translation; the caller supplies the fallback for unknown UAs.
export function formatDeviceLabel(userAgent) {
  if (!userAgent) return null;
  const browser = detectBrowser(userAgent);
  const os = detectOs(userAgent);
  return [browser, os].filter(Boolean).join(' · ') || null;
}

function detectBrowser(ua) {
  // Opera and Edge UAs also contain "Chrome/" — check them first.
  if (/OPR\//.test(ua)) return 'Opera';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return null;
}

function detectOs(ua) {
  // Android UAs contain "Linux", iPhone UAs contain "Mac OS X" — check
  // the specific ones first.
  const android = ua.match(/Android (\d+)/);
  if (android) return `Android ${android[1]}`;
  if (/iPhone|iPad|iPod/.test(ua)) return 'iOS';
  if (/Windows NT/.test(ua)) return 'Windows';
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/Linux/.test(ua)) return 'Linux';
  return null;
}

export default formatDeviceLabel;
