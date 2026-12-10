// Gate page config resolution (Sprint: shared defaults).
//
// `gatePages` is keyed by page (login, register, pending, maintenance,
// banned) plus a `default` pseudo-page: the ONE source every page inherits
// from (the top card of the admin tab). Resolution mirrors custom design
// cards (resolveActiveDesign): a page's own non-empty value is its
// override; an empty/absent value inherits the default's; a bool that is
// absent on the page inherits the default's bool, and only an explicit
// false on BOTH layers hides the element. Every consumer (GateFormShell
// paint, GateShell preload, AuthModal width, RegisterForm terms,
// MaintenancePage message) resolves through here so the chain can never
// drift between surfaces.
//
// Terms exception: termsHtml/termsUrl are register-only by server
// validation, so the default page cannot carry them. Default terms are
// applied ONLY when resolving register — the one page they belong to.

// Field defaults when neither layer sets a value (the pre-defaults look).
export const GATE_PAGE_DEFAULTS = {
  title: '',
  message: '',
  imageUrl: '',
  layout: '',
  imagePosition: '',
  termsHtml: '',
  termsUrl: '',
  backgroundUrl: '',
  customCss: '',
  customJs: '',
  customHtml: '',
  showProviders: true,
  showRegisterLink: true,
  showForgotPassword: true,
};

const STRING_FIELDS = [
  'title', 'message', 'imageUrl', 'layout', 'imagePosition',
  'termsHtml', 'termsUrl', 'backgroundUrl', 'customCss', 'customJs', 'customHtml',
];

const BOOL_FIELDS = ['showProviders', 'showRegisterLink', 'showForgotPassword'];

function asObject(value) {
  return value && typeof value === 'object' ? value : {};
}

// resolveGatePageConfig(gatePages, page) → the effective config for one
// page: default layer underneath, page overrides on top. Unknown pages
// (confirm pages) resolve to the default layer alone.
export function resolveGatePageConfig(gatePages, page) {
  const all = asObject(gatePages);
  const defaults = asObject(all.default);
  const own = asObject(all[page]);
  const out = {};

  for (const field of STRING_FIELDS) {
    const ownValue = own[field];
    if (typeof ownValue === 'string' && ownValue !== '') {
      out[field] = ownValue;
    } else if (typeof defaults[field] === 'string' && defaults[field] !== '') {
      out[field] = defaults[field];
    } else {
      out[field] = GATE_PAGE_DEFAULTS[field];
    }
  }
  for (const field of BOOL_FIELDS) {
    if (typeof own[field] === 'boolean') {
      out[field] = own[field];
    } else if (typeof defaults[field] === 'boolean') {
      out[field] = defaults[field];
    } else {
      out[field] = true; // GATE_PAGE_DEFAULTS bool value
    }
  }

  // Terms live only on register: strip any default terms inherited by
  // other pages (the default layer cannot carry them through the API,
  // but a hand-edited or legacy config might).
  if (page !== 'register') {
    out.termsHtml = '';
    out.termsUrl = '';
  }
  return out;
}
