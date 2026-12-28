// Only use fields already filtered for the reader by the post endpoint.
// Absent variables deliberately leave the design's var() fallback in effect.
export function postProfileImageVars(fields) {
  const vars = {};
  for (const field of Object.values(fields ?? {})) {
    if (field?.type !== 'image_url' || !/^[a-z0-9_]{1,64}$/.test(field.key ?? '')) continue;
    if (typeof field.value !== 'string' || !/^https?:\/\//i.test(field.value)) continue;
    try {
      const url = new URL(field.value);
      if (url.username || url.password || url.pathname.startsWith('/api/files/')) continue;
      if (!/\.(png|jpe?g|webp|gif)$/i.test(url.pathname)) continue;
      vars[`--pf-${field.key}`] = `url(${JSON.stringify(url.href)})`;
    } catch {
      // An outdated or malformed value should not replace the default image.
    }
  }
  return Object.keys(vars).length ? vars : undefined;
}
