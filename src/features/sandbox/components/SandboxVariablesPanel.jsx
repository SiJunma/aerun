import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Braces } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';

// S3 Variables Reference panel (shell side, .asb-* over .ui-*).
//
// Token list is extracted at runtime from the CANVAS document's style
// sheets (rules on body / body[data-theme=…]) — no hand-kept registry.
// Values come from getComputedStyle(canvasBody), i.e. over the card's CSS.
// The "only overridden" filter runs a second pass with the canvas
// #custom-design-style temporarily removed (try/finally restores it).

const TOKEN_RE = /^--[\w-]+$/;
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-zA-Z]+)$/i;
const FONT_RE = /(font-family|font-size|line-height|letter-spacing|font-weight)/;
const SIZE_RE = /^-?\d*\.?\d+(px|rem|em|pt|%)(\s+-?\d*\.?\d+(px|rem|em|pt|%))*$/i;

const isFontLike = (name, value) =>
  FONT_RE.test(name) || /\b(font|system-ui|serif|sans|mono|courier|georgia|arial)\b/i.test(value || '');
const isSizeLike = (name, value) =>
  SIZE_RE.test((value || '').trim())
  || /(width|height|size|padding|margin|radius|gap|spacing|border|top|bottom|left|right)/.test(name);
const isColorLike = (name, value) =>
  COLOR_RE.test((value || '').trim()) || /(color|bg$|-bg-|-background|border-color|shadow)/.test(name);

const classify = (name, value) => {
  if (isFontLike(name, value)) return 'font';
  if (isColorLike(name, value)) return 'color';
  if (isSizeLike(name, value)) return 'size';
  return 'text';
};

const groupOf = (name) => name.replace(/^--/, '').split('-')[0] || 'misc';

// Extract token names from readable style sheets. Only rules that apply
// to the canvas body under its CURRENT theme contribute: `body`,
// `body[data-theme=…]`, and the bare `[data-theme='<active>']` form the
// theme file actually uses (theme-variables.css writes its theme blocks
// without the `body` qualifier).
//
// Scope: the theme-running sheet only. src/index.css ALSO declares a
// subset of theme tokens under the same [data-theme=…] selectors (legacy
// Bootstrap-era defaults) — counting every cloned sheet inflated the
// panel to 496 against theme-variables.css's 471 unique body+dark
// tokens (measured on the stand), so only the sheet identified as
// theme-variables.css counts (dev: data-vite-dev-id attribute; the card
// sheet #custom-design-style always counts too — its tokens are card
// tokens the designer may have invented). That is still fully extracted
// from the canvas tables — no hand-kept registry.
//
// Prod caveat: Vite bundles all CSS into shared assets, so no sheet
// carries the theme-variables identity there. When nothing matches, we
// fall back to every sheet (values stay correct via getComputedStyle;
// the count then also includes the index.css legacy subset). Cross-origin
// sheets throw on access: count them, never fail silently.
const extractTokens = (doc) => {
  const names = new Set();
  let skipped = 0;
  const activeTheme = doc.body?.getAttribute('data-theme') || '';
  const matchesBodyForTheme = (selectorText) => {
    const parts = (selectorText || '').split(',').map((s) => s.trim());
    // A bare attribute selector matching a DIFFERENT theme (e.g. the
    // grouped `body, [data-theme='neutral']` block in index.css) must not
    // pull its tokens in: this canvas body is under the active theme, and
    // declarations scoped to another theme never apply to it.
    const foreignThemePart = parts.some((sel) =>
      /^\[data-theme=['"][^'"]+['"]\]$/.test(sel)
      && !(activeTheme && sel === `[data-theme='${activeTheme}']`)
      && !(activeTheme && sel === `[data-theme="${activeTheme}"]`),
    );
    if (foreignThemePart) return false;
    return parts.some((sel) => {
      if (sel === 'body') return true;
      if (!activeTheme) return false;
      return (
        sel === `[data-theme='${activeTheme}']`
        || sel === `[data-theme="${activeTheme}"]`
        || sel === `body[data-theme='${activeTheme}']`
        || sel === `body[data-theme="${activeTheme}"]`
      );
    });
  };
  const isThemeSheet = (sheet) => {
    const owner = sheet.ownerNode;
    if (owner?.id === 'custom-design-style') return true;
    const identity = `${owner?.getAttribute?.('data-vite-dev-id') || ''} ${sheet.href || ''}`;
    return identity.includes('theme-variables.css');
  };
  const allSheets = Array.from(doc.styleSheets || []);
  const themedSheets = allSheets.filter(isThemeSheet);
  // Prod bundles share one stylesheet with no per-file identity — fall
  // back to all sheets rather than showing an empty panel.
  const sheets = themedSheets.length > 0 ? themedSheets : allSheets;
  for (const sheet of sheets) {
    let rules = null;
    try {
      rules = sheet.cssRules;
    } catch {
      skipped += 1;
      continue;
    }
    if (!rules) continue;
    const visit = (ruleList) => {
      for (const rule of Array.from(ruleList)) {
        if (rule.type === CSSRule.STYLE_RULE) {
          if (!matchesBodyForTheme(rule.selectorText)) continue;
          const { style } = rule;
          for (let i = 0; i < style.length; i += 1) {
            const prop = style[i];
            if (TOKEN_RE.test(prop)) names.add(prop);
          }
        } else if (rule.cssRules) {
          visit(rule.cssRules);
        }
      }
    };
    try {
      visit(rules);
    } catch {
      skipped += 1;
    }
  }
  return { names: [...names].sort(), skipped };
};

const readComputedValues = (doc, names) => {
  const view = doc.defaultView;
  if (!view || !doc.body) return {};
  // Force a style flush so a just-toggled sheet (the overridden-filter
  // second pass) is reflected instead of a cached computed style.
  void doc.body.offsetHeight;
  const computed = view.getComputedStyle(doc.body);
  const values = {};
  for (const name of names) {
    values[name] = computed.getPropertyValue(name).trim();
  }
  return values;
};

const SandboxVariablesPanel = ({ canvasDoc, refreshKey }) => {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState(null);
  const [query, setQuery] = useState('');
  const [onlyOverridden, setOnlyOverridden] = useState(false);
  const [copiedToken, setCopiedToken] = useState(null);
  const [copyFailed, setCopyFailed] = useState(false);

  const collect = useCallback(() => {
    if (!canvasDoc?.body) {
      setSnapshot(null);
      return;
    }
    const { names, skipped } = extractTokens(canvasDoc);
    const withCard = readComputedValues(canvasDoc, names);

    // Second pass without the card CSS: temporarily disable the sheet,
    // always restore it (try/finally) so a failure never loses the style.
    let withoutCard = withCard;
    const customStyle = canvasDoc.getElementById('custom-design-style');
    if (customStyle) {
      const previousDisabled = customStyle.disabled;
      try {
        // NOTE: display:none on a <style> does NOT take it out of the
        // cascade (measured on the stand) — only `disabled` does.
        customStyle.disabled = true;
        withoutCard = readComputedValues(canvasDoc, names);
      } catch {
        withoutCard = withCard;
      } finally {
        customStyle.disabled = previousDisabled;
      }
    }

    const overridden = new Set(
      names.filter((name) => (withCard[name] || '') !== (withoutCard[name] || '')),
    );

    setSnapshot({ names, skipped, withCard, overridden });
  }, [canvasDoc]);

  useEffect(() => {
    collect();
  }, [collect, refreshKey]);

  useEffect(() => {
    if (!canvasDoc) return undefined;
    const win = canvasDoc.defaultView;
    const onLoad = () => collect();
    win?.addEventListener('load', onLoad);
    return () => win?.removeEventListener('load', onLoad);
  }, [canvasDoc, collect]);

  // Re-collect when the card CSS text itself changes (editor apply with a
  // page reload is out of scope for S3, but an in-canvas style change is
  // observable here) — this also keeps the panel honest after the canvas
  // re-applies saved CSS on story/viewport switches.
  useEffect(() => {
    if (!canvasDoc?.body) return undefined;
    const styleEl = canvasDoc.getElementById('custom-design-style');
    if (!styleEl) return undefined;
    let raf = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => collect());
    });
    observer.observe(styleEl, { childList: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [canvasDoc, collect]);

  const visibleTokens = useMemo(() => {
    if (!snapshot) return [];
    const q = query.trim().toLowerCase();
    return snapshot.names.filter((name) => {
      if (onlyOverridden && !snapshot.overridden.has(name)) return false;
      if (q && !name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [snapshot, query, onlyOverridden]);

  const grouped = useMemo(() => {
    const map = new Map();
    for (const name of visibleTokens) {
      const group = groupOf(name);
      if (!map.has(group)) map.set(group, []);
      map.get(group).push(name);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visibleTokens]);

  const handleCopy = async (name) => {
    const text = `var(${name})`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedToken(name);
      setCopyFailed(false);
      setTimeout(() => setCopiedToken((cur) => (cur === name ? null : cur)), 1600);
    } catch {
      setCopyFailed(true);
      setTimeout(() => setCopyFailed(false), 2600);
    }
  };

  if (!snapshot) {
    return (
      <aside className="ui-card asb-vars" aria-label={t('sandbox.vars_title')}>
        <div className="asb-vars__empty">{t('sandbox.vars_loading')}</div>
      </aside>
    );
  }

  return (
    <aside className="ui-card asb-vars" aria-label={t('sandbox.vars_title')}>
      <div className="asb-vars__header">
        <Braces size={16} aria-hidden="true" />
        <span className="asb-vars__title">{t('sandbox.vars_title')}</span>
      </div>

      <div className="asb-vars__tools">
        <label className="asb-vars__search" htmlFor="asb-vars-search">
          <input
            id="asb-vars-search"
            type="search"
            className="ui-form__control"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('sandbox.vars_search_placeholder')}
            aria-label={t('sandbox.vars_search_label')}
          />
        </label>
        <label className="ui-switch asb-vars__switch" htmlFor="asb-vars-overridden">
          <input
            id="asb-vars-overridden"
            type="checkbox"
            className="ui-switch__input"
            checked={onlyOverridden}
            onChange={(e) => setOnlyOverridden(e.target.checked)}
          />
          <span>{t('sandbox.vars_only_overridden')}</span>
        </label>
      </div>

      <div className="asb-vars__meta" aria-live="polite">
        <span>{t('sandbox.vars_count', { count: snapshot.names.length })}</span>
        <span>{t('sandbox.vars_overridden_count', { count: snapshot.overridden.size })}</span>
        {snapshot.skipped > 0 && (
          <span className="asb-vars__skipped">{t('sandbox.vars_skipped', { count: snapshot.skipped })}</span>
        )}
      </div>

      {copiedToken && (
        <div className="asb-vars__notice asb-vars__notice--ok" role="status">
          {t('sandbox.vars_copied', { token: `var(${copiedToken})` })}
        </div>
      )}
      {copyFailed && (
        <div className="asb-vars__notice asb-vars__notice--bad" role="alert">
          {t('sandbox.vars_copy_failed')}
        </div>
      )}
      <div className="asb-vars__list">
        {grouped.length === 0 ? (
          <div className="asb-vars__empty">{t('sandbox.vars_no_match')}</div>
        ) : (
          grouped.map(([group, names]) => (
            <div key={group} className="asb-vars__group">
              <div className="asb-vars__group-title">{group}</div>
              {names.map((name) => {
                const value = snapshot.withCard[name] || '';
                const kind = classify(name, value);
                const isOverridden = snapshot.overridden.has(name);
                return (
                  <button
                    key={name}
                    type="button"
                    className={`ui-btn ui-btn--ghost asb-vars__row ${isOverridden ? 'asb-vars__row--overridden' : ''}`}
                    onClick={() => handleCopy(name)}
                    aria-label={`var(${name})`}
                  >
                    <span className="asb-vars__name">{name}</span>
                    {kind === 'color' && value && (
                      <span
                        className="asb-vars__swatch"
                        style={{ backgroundColor: value }}
                        aria-hidden="true"
                      />
                    )}
                    {kind === 'font' && (
                      <span
                        className="asb-vars__sample"
                        style={{ fontFamily: value || undefined }}
                        aria-hidden="true"
                      >
                        {t('sandbox.vars_sample_text')}
                      </span>
                    )}
                    {kind === 'size' && value && (
                      <span
                        className="asb-vars__sample"
                        style={{ fontSize: value }}
                        aria-hidden="true"
                      >
                        {t('sandbox.vars_sample_text')}
                      </span>
                    )}
                    <span className="asb-vars__value">{value || '—'}</span>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </aside>
  );
};

export default SandboxVariablesPanel;
