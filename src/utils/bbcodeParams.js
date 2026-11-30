// Parameter parsing for BBCode opening tags.
//
// The renderer used to treat ANY part containing '=' as a named param, so a
// positional value carrying '=' was misread: [url=https://x/?a=b] landed as
// params { 'https://x/?a': 'b' } with no default, and the link fell back to
// its own text as the href. A part only counts as `key=value` when it starts
// with a bare param name; anything else is the positional (default) value.
//
// Splitting is quote-aware (double quotes only — an apostrophe in alt text
// like Don't must not open a quote), so a quoted value may contain spaces
// or '=' without being torn apart: alt="say x = 1" width="50px".

const PARAM_KEY_RE = /^[A-Za-z][A-Za-z0-9_-]*\s*=/;

const stripQuotes = (val) => {
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    return val.substring(1, val.length - 1);
  }
  return val;
};

// Splits raw params the way `split(/\s+(?=[a-zA-Z]+\s*=)/)` did, except
// whitespace inside double quotes never splits.
const splitTagParams = (raw) => {
  const parts = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (!inQuotes && /\s/.test(ch)) {
      const rest = raw.slice(i + 1);
      if (PARAM_KEY_RE.test(rest)) {
        if (current !== '') parts.push(current);
        current = '';
        while (i + 1 < raw.length && /\s/.test(raw[i + 1])) i += 1;
      } else {
        current += ch;
      }
    } else {
      current += ch;
    }
  }
  if (current !== '') parts.push(current);
  return parts;
};

// `https://x/?a=b`        -> { default: 'https://x/?a=b' }
// `Banner width="88px"`  -> { default: 'Banner', width: '88px' }
// `layout="auto" border="#ccc"` -> { layout: 'auto', border: '#ccc' }
export const parseTagParams = (rawParams) => {
  const params = {};
  if (!rawParams) return params;
  if (!rawParams.includes('=')) {
    params.default = stripQuotes(rawParams);
    return params;
  }
  const parts = splitTagParams(rawParams);
  parts.forEach((p) => {
    const trimmed = p.trim();
    if (!trimmed) return;
    if (PARAM_KEY_RE.test(trimmed)) {
      const eqIdx = trimmed.indexOf('=');
      const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
      const val = stripQuotes(trimmed.slice(eqIdx + 1).trim());
      params[key] = val;
    } else if (!params.default) {
      params.default = stripQuotes(trimmed);
    }
  });
  return params;
};
