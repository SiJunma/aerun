import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Live code preview («Применить» рядом с Beautify в админских редакторах
// кода): текст публикуется в общий стор (utils/codePreview.js) и применяется
// на клиенте поверх сохранённого кода — сразу и во всех вкладках. Этот гейт
// пинит контракт, чтобы кнопка и применение не разошлись молча:
//
//   * стор: localStorage + событие своей вкладки + BroadcastChannel и
//     storage для остальных вкладок; пустое значение = сброс превью;
//   * кнопка: CodeEditor рендерит «Применить» только при onApplyPreview,
//     CodeEditorField пробрасывает publishCodePreview по previewTarget;
//   * поля: DesignsTab (design:css/js/header/footer с owner карточки +
//     settings:header/footer), GatePageCard (gate:<page>:css/js/html);
//   * применение: DesignProvider (CSS/JS инжект + header/footer через
//     resolvedDesign, превью карточки только при совпадении owner) и
//     GateFormShell (своя страница → default-слой → сохранённый конфиг);
//   * Beautify не липнет к редактору (margin-bottom у заголовка поля).
//
// Run: node scripts/check-code-preview.mjs
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const store = read('../src/utils/codePreview.js');
const editor = read('../src/components/admin/CodeEditor.jsx');
const field = read('../src/components/admin/CodeEditorField.jsx');
const designsTab = read('../src/components/admin/DesignsTab.jsx');
const cardEditor = read('../src/components/designs/DesignCardEditor.jsx');
const gateCard = read('../src/components/admin/GatePageCard.jsx');
const provider = read('../src/contexts/DesignProvider.jsx');
const gateShell = read('../src/components/layout/GateFormShell.jsx');
const authProvider = read('../src/contexts/AuthProvider.jsx');
const css = read('../src/components/admin/DesignsTab.css');
const dictionary = read('../src/i18n/dictionary.js');

let failures = 0;
const check = (label, ok) => {
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
};

// Two module instances model tabs with separate in-memory identity and shared storage.
const records = new Map();
globalThis.localStorage = {
  getItem: (key) => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, value),
  removeItem: (key) => records.delete(key),
};
globalThis.BroadcastChannel = undefined;
const a = await import('../src/utils/codePreview.js?tab=a');
const b = await import('../src/utils/codePreview.js?tab=b');
const target = 'design:css';
a.syncPreviewAccount?.('A');
b.syncPreviewAccount?.('A');
a.publishCodePreview(target, 'sample', 'card');
check('own preview survives reload and reaches second tab', b.readCodePreview(target)?.value === 'sample');
b.syncPreviewAccount?.('A');
check('a refresh of the same session preserves preview', b.readCodePreview(target)?.value === 'sample');
b.syncPreviewAccount?.('B');
check('account switch invalidates previous code in both tabs', !b.readCodePreview(target) && !a.readCodePreview(target));
b.publishCodePreview(target, 'second', 'card');
check('stale account cannot apply another account preview', !a.readCodePreview(target));
b.syncPreviewAccount?.(null);
check('expired session removes stored code', !records.has(a.CODE_PREVIEW_STORAGE_KEY));
b.publishCodePreview(target, 'guest');
check('guests cannot publish', !b.readCodePreview(target));
check('auth sync handles store loss and identity changes', authProvider.includes('syncPreviewAccount('));

// ── Стор ────────────────────────────────────────────────────────────────────
check('store persists in localStorage under a scoped key', store.includes("CODE_PREVIEW_STORAGE_KEY = 'aerun:code-preview'") && store.includes('localStorage.setItem'));
check('store notifies its own tab via a CustomEvent', store.includes("CODE_PREVIEW_EVENT = 'aerun:code-preview-changed'") && store.includes('window.dispatchEvent(new CustomEvent(CODE_PREVIEW_EVENT'));
check('store crosses tabs via BroadcastChannel', store.includes("new BroadcastChannel(CHANNEL_NAME)") && store.includes("postMessage({ target })"));
check('store subscribes other tabs via storage + channel listeners', store.includes("window.addEventListener('storage'") && store.includes("addEventListener?.('message', onChannel)"));
check('empty publish clears the preview (reset to saved code)', store.includes("delete store[target]") && store.includes("raw.value !== ''"));
check('clearAllCodePreviews wipes the whole store', store.includes('export function clearAllCodePreviews()') && store.includes('writeStore({})'));
check('logout clears all previews (admin JS must not apply to the guest)', authProvider.includes('clearAllCodePreviews();'));
check('spent preview clears when saved code catches up', provider.includes('clearCodePreview(target)') && provider.includes('preview === saved'));

// ── Кнопка и проброс ────────────────────────────────────────────────────────
check('CodeEditor renders Apply only with onApplyPreview', editor.includes('{onApplyPreview && (') && editor.includes("t('admin.designs.apply_preview')"));
check('CodeEditorField publishes by previewTarget/owner', field.includes('publishCodePreview(previewTarget, text, previewOwner ?? null)'));
check('CodeEditor passes a stable onChange to CodeMirror (reconfigure would drop the Ctrl+F panel)', editor.includes('const handleChange = useCallback((val) => onChangeRef.current(val), [])') && editor.includes('onChange={handleChange}') && !editor.includes('onChange={(val) =>'));
check('Apply button shows a one-second applying state', editor.includes('const [applying, setApplying] = useState(false)') && editor.includes('setTimeout(() => setApplying(false), wait)') && editor.includes('1000 - (Date.now() - started)') && editor.includes('disabled={applying}') && editor.includes("t('admin.designs.apply_preview_applying')"));

// ── Поля с целями ───────────────────────────────────────────────────────────
// H1 extraction: the per-card fields live in the shared editor; the
// settings:header/settings:footer fields stay in the tab (surface 1).
for (const target of ['design:css', 'design:js', 'design:header', 'design:footer']) {
  check(`DesignCardEditor wires ${target}`, cardEditor.includes(`'${target}'`) || cardEditor.includes(`"${target}"`));
}
for (const target of ['settings:header', 'settings:footer']) {
  check(`DesignsTab wires ${target}`, designsTab.includes(`'${target}'`) || designsTab.includes(`"${target}"`));
}
check('design preview is owner-pinned to the edited card', cardEditor.includes('previewOwner={previewOwner}') && cardEditor.includes("isDefaultTarget ? editingTarget.key : editingTarget.id"));
for (const kind of ['css', 'js', 'html']) {
  check(`GatePageCard wires gate:<page>:${kind}`, gateCard.includes('gate:${page}:' + kind));
}

// ── Применение на клиенте ───────────────────────────────────────────────────
check('DesignProvider subscribes all six preview targets', ['design:css', 'design:js', 'design:header', 'design:footer', 'settings:header', 'settings:footer'].every((target) => provider.includes(`useCodePreview('${target}')`)));
check('DesignProvider injects preview CSS/JS over saved code', provider.includes('previewValueFor(previewCss, activeIdentity)') && provider.includes('previewValueFor(previewJs, activeIdentity)'));
check('DesignProvider keeps saved JS when no preview', provider.includes('liveJs == null && activeDesign.overwriteJs && activeDesign.js'));
check('DesignProvider overrides resolved header/footer by preview', provider.includes('return { ...base, headerHtml, footerHtml }'));
check('GateFormShell layers page → default → saved', gateShell.includes('previewValueFor(previewCss, null) ?? previewValueFor(previewDefaultCss, null) ?? (cfg.customCss') && gateShell.includes('previewValueFor(previewJs, null) ?? previewValueFor(previewDefaultJs, null) ?? (cfg.customJs') && gateShell.includes('previewValueFor(previewHtml, null) ?? previewValueFor(previewDefaultHtml, null) ?? (cfg.customHtml'));

// ── Beautify не липнет + словарь ────────────────────────────────────────────
check('editor header lifts buttons off the editor', /\.designs-code-field__header \{[^}]*margin-bottom: 0\.5rem/.test(css) && css.includes('.designs-code-field__actions'));
check('design card Apply saves css/js/header/footer into the card', cardEditor.includes("handleApplyCode('css')") && cardEditor.includes("handleApplyCode('js')") && cardEditor.includes("handleApplyCode('header')") && cardEditor.includes("handleApplyCode('footer')") && cardEditor.includes('updateDesign(editingTarget.id, payload)') && cardEditor.includes('updateDefaultDesign(editingTarget.key, payload)'));
check('settings header/footer Apply saves via saveDefaultsCard', designsTab.includes('saveDefaultsCard({ headerHtml: text }') && designsTab.includes('saveDefaultsCard({ customFooterHtml: text }'));
check('gate page Apply saves the single field', gateCard.includes("onApplyCode(page, 'customCss', text)") && gateCard.includes("onApplyCode(page, 'customJs', text)") && gateCard.includes("onApplyCode(page, 'customHtml', text)"));
check('CodeEditor Apply persists via onApplySave when wired', editor.includes('await onApplySave(value') && field.includes('onApplySave={onApplySave}'));
check('dictionary has apply_preview EN and RU', dictionary.includes('apply_preview: "Apply"') && dictionary.includes('apply_preview: "Применить"'));

if (failures) {
  console.error(`code preview check FAILED (${failures})`);
  process.exit(1);
}
console.log('code preview OK - live Apply store, editor wiring, client application in DesignProvider/GateFormShell and the Beautify lift verified');
