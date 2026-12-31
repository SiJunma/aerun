// @ts-check
import { sendApi } from './pocketbase.js';
/** @import { ToggleMap, DesignDraft, DesignerDraft, EditorDraft, DropAssignment, DropDefaultFields, ManagerBody, DesignerBody, DefaultBody } from '../contracts/design-write' */

/** @type {(keyof ToggleMap)[]} */
export const OVERWRITE_FIELDS = [
  'overwriteHeader',
  'overwriteFooter',
  'overwriteTitle',
  'overwriteFavicon',
  'overwriteSpinner',
  'overwriteNavbarLogo',
  'overwriteCss',
  'overwriteJs',
  'overwritePlaceholderNoAvatar',
  'overwritePlaceholderGuest',
];

/** @type {ToggleMap} */
export const OVERWRITE_SNAKE = {
  overwriteHeader: 'overwrite_header',
  overwriteFooter: 'overwrite_footer',
  overwriteTitle: 'overwrite_title',
  overwriteFavicon: 'overwrite_favicon',
  overwriteSpinner: 'overwrite_spinner',
  overwriteNavbarLogo: 'overwrite_navbar_logo',
  overwriteCss: 'overwrite_css',
  overwriteJs: 'overwrite_js',
  overwritePlaceholderNoAvatar: 'overwrite_placeholder_no_avatar',
  overwritePlaceholderGuest: 'overwrite_placeholder_guest',
};

// The editor makes a fresh, camelCase copy. Only the id list can reach the serializer.
/** @type {DropAssignment} */
export const dropDesignerAssignment = (savePayload) => {
  delete savePayload.assignedUserIds;
};

/** @overload @param {DesignerDraft} data @returns {DesignerBody} */
/** @overload @param {DesignDraft | null | undefined} data @returns {ManagerBody} */
/** @param {DesignDraft | null | undefined} data @returns {ManagerBody} */
export function toDesignPayload(data) {
  if (!data) return {};
  /** @type {ManagerBody} */
  const payload = {};
  if (data.name !== undefined) payload.name = data.name;
  if (data.description !== undefined) payload.description = data.description;
  if (data.css !== undefined) payload.css = data.css;
  if (data.js !== undefined) payload.js = data.js;
  if (data.forumTitle !== undefined) payload.forum_title = data.forumTitle;
  else if (data.forum_title !== undefined) payload.forum_title = data.forum_title;
  if (data.faviconUrl !== undefined) payload.favicon_url = data.faviconUrl;
  else if (data.favicon_url !== undefined) payload.favicon_url = data.favicon_url;
  if (data.spinnerUrl !== undefined) payload.spinner_url = data.spinnerUrl;
  else if (data.spinner_url !== undefined) payload.spinner_url = data.spinner_url;
  if (data.navbarLogoUrl !== undefined) payload.navbar_logo_url = data.navbarLogoUrl;
  else if (data.navbar_logo_url !== undefined) payload.navbar_logo_url = data.navbar_logo_url;
  if (data.baseTheme !== undefined) payload.base_theme = data.baseTheme;
  else if (data.base_theme !== undefined) payload.base_theme = data.base_theme;
  if (data.isActive !== undefined) payload.is_active = Boolean(data.isActive);
  else if (data.is_active !== undefined) payload.is_active = Boolean(data.is_active);
  if (data.showInList !== undefined) payload.show_in_list = Boolean(data.showInList);
  else if (data.show_in_list !== undefined) payload.show_in_list = Boolean(data.show_in_list);
  if (data.headerHtml !== undefined) payload.header_html = data.headerHtml;
  else if (data.header_html !== undefined) payload.header_html = data.header_html;
  if (data.customFooterHtml !== undefined) payload.custom_footer_html = data.customFooterHtml;
  else if (data.custom_footer_html !== undefined) payload.custom_footer_html = data.custom_footer_html;
  if (data.bgDefaultUrl !== undefined) payload.bg_default_url = data.bgDefaultUrl;
  else if (data.bg_default_url !== undefined) payload.bg_default_url = data.bg_default_url;
  if (data.bgTabletUrl !== undefined) payload.bg_tablet_url = data.bgTabletUrl;
  else if (data.bg_tablet_url !== undefined) payload.bg_tablet_url = data.bg_tablet_url;
  if (data.bgMobileUrl !== undefined) payload.bg_mobile_url = data.bgMobileUrl;
  else if (data.bg_mobile_url !== undefined) payload.bg_mobile_url = data.bg_mobile_url;
  if (data.placeholderNoAvatarUrl !== undefined) payload.placeholder_no_avatar_url = data.placeholderNoAvatarUrl;
  else if (data.placeholder_no_avatar_url !== undefined) payload.placeholder_no_avatar_url = data.placeholder_no_avatar_url;
  if (data.placeholderGuestUrl !== undefined) payload.placeholder_guest_url = data.placeholderGuestUrl;
  if (data.assignedUserIds !== undefined) payload.assigned_user_ids = data.assignedUserIds;
  else if (data.assigned_user_ids !== undefined) payload.assigned_user_ids = data.assigned_user_ids;
  else if (data.placeholder_guest_url !== undefined) payload.placeholder_guest_url = data.placeholder_guest_url;
  for (const field of OVERWRITE_FIELDS) {
    const snake = OVERWRITE_SNAKE[field];
    if (data[field] !== undefined) payload[snake] = Boolean(data[field]);
    else if (data[snake] !== undefined) payload[snake] = Boolean(data[snake]);
  }
  return payload;
}

/** @param {DesignDraft} data @returns {DefaultBody} */
export function toDefaultDesignPayload(data) {
  const payload = toDesignPayload(data);
  dropDefaultFields(payload);
  return payload;
}

/** @type {DropDefaultFields} */
const dropDefaultFields = (payload) => {
  delete payload.base_theme;
  delete payload.is_active;
  // Default cards are never assigned (S9); drop the field so a stray form
  // value can never travel to the default endpoints.
  delete payload.assigned_user_ids;
};

/** @param {DesignDraft & {name: string}} designData @returns {Promise<{id: string, name: string, show_in_list: boolean, base_theme: string}>} */
export function postDesign(designData) {
  const payload = toDesignPayload(designData);
  return sendApi('/api/aerun/designs', /** @satisfies {{method: 'POST', body: ManagerBody}} */ ({
    method: 'POST',
    body: payload
  }));
}

/** @param {string} id @param {DesignDraft} designData @returns {Promise<import('../contracts/designs').ManagerDesignDetail | import('../contracts/designs').PublicDesignDetail>} */
export function patchDesign(id, designData) {
  const payload = toDesignPayload(designData);
  return sendApi(`/api/aerun/designs/${id}`, /** @satisfies {{method: 'PATCH', body: ManagerBody}} */ ({
    method: 'PATCH',
    body: payload
  }));
}

/**
 * @param {EditorDraft} savePayload
 * @param {boolean} isDesignerMode
 * @param {{ current: EditorDraft }} savedFieldsRef
 */
export function prepareDesignEdit(savePayload, isDesignerMode, savedFieldsRef) {
  // Designer mode (S10): the assignment itself is admin-only on the
  // server (S9) — a PATCH carrying assigned_user_ids is refused
  // outright, so the field must not ride the save at all. The
  // editor never renders the picker in this mode; dropping the
  // key here keeps the client from offering what the server
  // forbids even if the form state somehow carries it.
  if (isDesignerMode) {
    dropDesignerAssignment(savePayload);
  }
  // Leave untouched code and switches alone on a PATCH from a long-lived tab.
  for (const key of /** @satisfies {(keyof EditorDraft)[]} */ (['css', 'js', 'headerHtml', 'customFooterHtml',
    'overwriteCss', 'overwriteJs', 'overwriteHeader', 'overwriteFooter'])) {
    if (savePayload[key] === savedFieldsRef.current[key]) delete savePayload[key];
  }
}
