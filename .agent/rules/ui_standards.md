# UI and Development Standards

To maintain high quality, consistency, and accessibility, the assistant must follow these standards:

## 🌐 Multi-language Support (i18n)
1. **No Hardcoded Strings**: Never use raw text in UI components. Always use the `t()` translation function.
2. **Update Dictionaries**: When adding new features, immediately add the corresponding keys and values (in both English and Russian) to `src/i18n/dictionary.js`.
3. **Consistency**: Ensure terminology remains consistent across the whole application.

## 🎨 Theming and Design System
1. **CSS Variables Only**: Do not use hardcoded colors (like `#ffffff` or `rgb(...)`) directly in component styles. Use the project's CSS variables (e.g., `--forum-bg`, `--text-primary`, `--card-bg`).
2. **Three-Theme Compatibility**: Always ensure that new elements are readable and visually pleasing in all three themes: **Light**, **Dark**, and **Neutral** (Cyrillic/Old Paper).
3. **Contrast**: Pay special attention to text-to-background contrast in all themes to ensure readability.

## ♻️ Code Reuse and DRY
1. **Search Before Building**: Before creating a new component or utility, search the codebase (especially `src/components/common`) for existing solutions that can be reused or extended.
2. **DRY (Don't Repeat Yourself)**: Avoid duplicating logic or styles. Refactor existing code into reusable components if you see a pattern being repeated.
3. **Follow Patterns**: Match the architecture and coding style of existing components (e.g., Lucide icons, the shared `.ui-*` classes below). Bootstrap stays only in the older, not-yet-migrated surfaces — see the shared UI section below.

## 🧩 Shared UI components (updated 2026-12-05)

Shared primitives live once, in `src/styles/ui.css`, imported once from
`src/main.jsx`. Contexts never duplicate base styles or invent a parallel
component system; instead they layer only their visual delta on top of the
neutral `.ui-*` base:

```html
<!-- everywhere: base only -->
<button class="ui-btn">Save</button>

<!-- in a specific context where appearance differs: base + modifier -->
<button class="ui-btn admin-btn">Save</button>
```

1. **Base + modifier on top (never standalone context classes)**:
   - The `.ui-*` base class holds the full shared look and layout. A contextual
     modifier (e.g. `.admin-btn`, `.profile-btn`) contains ONLY the delta for
     that context. If there is no visual delta, no modifier class is created.
   - No element may carry a contextual class without its base class
     (`class="admin-btn"` without `ui-btn` is forbidden).
   - No standalone contextual selectors in CSS (`.admin-btn { ... }` and alias
     groupings `.admin-btn, .ui-btn { ... }` are forbidden). Context rules must
     require the base class (`.ui-btn.admin-btn { ... }`) or scope the base
     class under a context hook (`.admin-tab[data-tab="push"] .ui-btn { ... }`).
2. **Available `.ui-*` primitives in `src/styles/ui.css`**:
   - **Buttons**: `.ui-btn` with `--primary` / `--secondary` / `--ghost` /
     `--danger` / `--activate` / `--deactivate` / `--preview` / `--sm` / `--icon`
   - **Forms**: `.ui-form` with `__group` / `__label` / `__control` /
     `__select` / `__textarea` / `__hint` / `__error`, and `--invalid`
   - **Switch**: `.ui-switch` (+ `--disabled`, `__input`)
   - **Cards**: `.ui-card` (+ `--spacing` / `-spacing`, `__header` / `-header`,
     `__body` / `-body`, `__footer` / `-footer`, `__title-row`, `__title`)
   - **Typography & notices**: `.ui-title`, `.ui-subtitle`, `.ui-muted`,
     `.ui-notice` (+ `--danger` / `--warning`)
   - **Layout helpers**: `.ui-actions` (+ `--wide`), `.ui-stack` (+ `--xs`),
     `.ui-truncate`
   - **Dashboard, sidebar & drawer**: `.ui-dashboard-layout`,
     `.ui-dashboard-content`, `.ui-dashboard-body`, `.ui-mobile-toggle-bar`,
     `.ui-mobile-toggle-icon`, `.ui-mobile-toggle-current`, `.ui-sidebar`
     (+ `--expanded` / `--collapsed`, `__header`, `__toggle-btn`, `__title`,
     `__nav`, `__group`, `__group-header`, `__group-title`, `__group-icon`,
     `__group-chevron` / `--collapsed`, `__group-items`), `.ui-nav-item`
     (+ `--active`, `__icon`, `__label`), `.ui-offcanvas` (+ `__header`,
     `__title`, `__body`).
3. **New themed surface code**: no `react-bootstrap` imports, no Bootstrap
   utility classes (`d-flex`, `mb-3`, `text-muted`, …), no inline `style={{…}}`,
   colours only through the theme variables, fonts never below 14px.
4. **Targeting**: `AdminPage` wraps every tab in
   `<div className="admin-tab" data-tab="<tab-id>">`. The same element
   everywhere is `.ui-btn`; one element in one place is
   `.admin-tab[data-tab="push"] .ui-btn` or a contextual modifier on top of the
   base class — never a per-tab copy of a shared class.
5. **Scope**: the rule covers the themed surfaces — `DesignsTab`, `AssetsTab`,
   `SmilesTab`, `SmilesReactionsTab`, `ReactionsManager`, `VisitsTab` (including
   its child tables, charts and the IP modals), `FaviconUploader`,
   `PushSettingsTab`, `UnsavedChangesButton`, and `AdminSidebar`. The older
   Bootstrap-based surfaces (`AdminPage` inline sections, `AdminSecretsSettings`,
   `EmailTemplatesSettings`) are exempt until their theming-branch migration;
   do not "fix" them in passing. `AdminSidebar`'s `Offcanvas` / `OverlayTrigger` /
   `Tooltip` are likewise deferred to the Sprint H migration.
6. **Enforcement**: `scripts/check-shared-ui-components.mjs` (wired into
   `npm test`) fails on a `react-bootstrap` import, an inline style, a Bootstrap
   utility class, a duplicated CSS rule body, an undefined `.ui-*` class, a
   contextual class used without its base class in JSX, or a standalone
   contextual selector in CSS.
