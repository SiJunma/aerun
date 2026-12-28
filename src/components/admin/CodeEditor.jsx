import React, { useMemo, useState, useEffect, useRef, useCallback, forwardRef } from 'react';
import CodeMirror, { EditorState, EditorView } from '@uiw/react-codemirror';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';
import { indentUnit } from '@codemirror/language';
import beautify from 'js-beautify';
import { Wand2, Play, Loader2 } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { TooltipTrigger } from '../common/Tooltip';

const BEAUTIFY_OPTIONS = {
  indent_size: 2,
  indent_char: ' ',
  preserve_newlines: true,
  max_preserve_newlines: 2,
  wrap_line_length: 0,
  indent_inner_html: true,
};

function beautifyCode(language, value) {
  if (!value || !value.trim()) return value || '';
  if (language === 'css') return beautify.css(value, BEAUTIFY_OPTIONS);
  if (language === 'javascript') return beautify.js(value, BEAUTIFY_OPTIONS);
  if (language === 'html') return beautify.html(value, BEAUTIFY_OPTIONS);
  return value;
}

const themeBaseExtension = EditorView.theme({
  '&': {
    backgroundColor: 'var(--input-bg)',
    color: 'var(--input-text)',
    fontSize: '14px',
  },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    lineHeight: '1.5',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--block-bg)',
    color: 'var(--secondary-color)',
    borderRight: '1px solid var(--border-color)',
  },
  // Fold gutter: the default markers are bare text glyphs ("⌄" open, "›"
  // closed) and the gutter sizes itself to the narrow closed marker, so the
  // wider open chevron overflows its cell and reads as shifted/clipped.
  // A fixed gutter width with the marker centered in its line keeps both
  // glyphs in place.
  '.cm-foldGutter': {
    width: '18px',
  },
  '.cm-foldGutter .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0',
  },
  '.cm-foldGutter span': {
    padding: '0',
    fontSize: '12px',
    lineHeight: '1',
    cursor: 'pointer',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--block-bg)',
    color: 'var(--text-color)',
  },
  '.cm-activeLine': {
    backgroundColor: 'rgba(var(--primary-rgb), 0.05)',
  },
  '.cm-content': {
    caretColor: 'var(--text-color)',
  },
  '&.cm-focused': {
    outline: 'none',
  },
});

const BASIC_SETUP = {
  lineNumbers: true,
  foldGutter: true,
  highlightActiveLine: true,
  highlightActiveLineGutter: true,
  bracketMatching: true,
  closeBrackets: true,
  autocompletion: false,
  indentOnInput: true,
  tabSize: 2,
};

const CodeEditor = forwardRef(({
  id,
  language,
  value,
  onChange,
  label,
  onBeautify,
  onApplyPreview,
  onApplySave,
  applyHintKey = 'admin.designs.apply_preview_hint',
  error,
  placeholder = '',
  minHeight = '140px',
}, ref) => {
  const { t } = useI18n();
  const { theme } = useTheme();
  // Stable onChange identity for CodeMirror: @uiw/react-codemirror
  // reconfigures ALL extensions whenever onChange changes identity, and a
  // reconfigure drops the search panel's state — Ctrl+F closed itself and
  // stole focus on every parent re-render (presence/settings refreshes
  // arrive every few seconds). The ref always holds the latest callback.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const handleChange = useCallback((val) => onChangeRef.current(val), []);
  const [bodyTheme, setBodyTheme] = useState(
    () => (typeof document !== 'undefined' ? document.body.getAttribute('data-theme') : null) || 'dark'
  );

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const syncTheme = () => {
      setBodyTheme(document.body.getAttribute('data-theme') || 'dark');
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [theme]);

  const isDark = bodyTheme === 'dark';

  const extensions = useMemo(() => {
    const langExt =
      language === 'css'
        ? css()
        : language === 'javascript'
          ? javascript()
          : html();
    return [
      langExt,
      indentUnit.of('  '),
      EditorState.tabSize.of(2),
      EditorView.lineWrapping,
      themeBaseExtension,
    ];
  }, [language]);

  const handleBeautifyClick = () => {
    const formatted = beautifyCode(language, value);
    if (formatted !== value) {
      onChange(formatted);
    }
    if (onBeautify) {
      onBeautify(formatted);
    }
  };

  // «Применить»: форс-применение текущего текста на клиенте (живое превью
  // поверх сохранённого кода, во всех вкладках). Пустой редактор = сброс
  // превью к сохранённому значению — это делает сам стор.
  // На ~1 секунду кнопка показывает состояние применения (спиннер +
  // подпись + disabled), чтобы клик был визуально подтверждён.
  const [applying, setApplying] = useState(false);
  const applyTimerRef = useRef(null);
  useEffect(() => () => {
    if (applyTimerRef.current) clearTimeout(applyTimerRef.current);
  }, []);
  const handleApplyClick = async () => {
    if (applying) return;
    if (onApplyPreview) onApplyPreview(value || '');
    setApplying(true);
    if (applyTimerRef.current) clearTimeout(applyTimerRef.current);
    // With onApplySave (design card css/js) Apply also persists the code
    // into the card; the spinner holds until the save settles, at least
    // the usual second so the click stays visibly confirmed.
    const started = Date.now();
    try {
      if (onApplySave) await onApplySave(value || '');
    } finally {
      const wait = Math.max(0, 1000 - (Date.now() - started));
      applyTimerRef.current = setTimeout(() => setApplying(false), wait);
    }
  };

  const errorMessage = typeof error === 'string' ? error : error?.message;
  const severity = typeof error === 'object' && error?.severity ? error.severity : 'error';

  return (
    <div
      className={`designs-code-field ${
        errorMessage ? `designs-code-field--${severity}` : ''
      }`}
    >
      <div className="designs-code-field__header">
        <label className="ui-form__label" htmlFor={id}>
          {label}
        </label>
        <span className="designs-code-field__actions">
          {onApplyPreview && (
            <TooltipTrigger content={t(applyHintKey)}><button
 type="button"
 className="ui-btn ui-btn--primary ui-btn--sm"
 onClick={handleApplyClick}
 disabled={applying}
>
              {applying ? (
                <Loader2 size={15} className="designs-transfer__spinner" aria-hidden="true" />
              ) : (
                <Play size={15} />
              )}
              <span>{applying ? t('admin.designs.apply_preview_applying') : t('admin.designs.apply_preview')}</span>
            </button></TooltipTrigger>
          )}
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={handleBeautifyClick}
          >
            <Wand2 size={15} />
            <span>{t('admin.designs.beautify')}</span>
          </button>
        </span>
      </div>

      <div className="designs-code-field__editor" id={id}>
        <CodeMirror
          ref={ref}
          value={value || ''}
          onChange={handleChange}
          theme={isDark ? 'dark' : 'light'}
          extensions={extensions}
          basicSetup={BASIC_SETUP}
          indentWithTab={true}
          placeholder={placeholder}
          minHeight={minHeight}
          maxHeight="340px"
        />
      </div>

      {errorMessage && (
        <div
          className={`ui-notice ui-notice--${severity}`}
          role="alert"
        >
          {errorMessage}
        </div>
      )}
    </div>
  );
});

CodeEditor.displayName = 'CodeEditor';

export default CodeEditor;
