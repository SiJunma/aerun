// @ts-check
import { sendApi } from './pocketbase';

// Custom profile field VALUES (CONCEPT_CUSTOM_PROFILE_FIELDS.md §4.1).
//
// Definitions live in src/api/admin.js (they are an admin surface); values
// are the member-facing half: the owner saves their own through
// PATCH /me/profile-fields, staff save someone else's through
// PATCH /users/{id}/profile-fields. The server decides who may write what
// (§3.3) — these helpers only carry the { values: { <key>: <raw> } } map.
//
// Both forms prefill from GET ... ?mode=edit. The public card is filtered
// separately and cannot tell the form which fields the actor may edit.

/** @import { ProfileFieldWrite } from '../contracts/profile-fields' */

// sendApi returns unchecked JSON. TestProfileFieldContract checks the wire examples.
/**
 * @param {import('../contracts/profile-fields').SavedProfileFields | null} res
 * @returns {import('../contracts/profile-fields').ProfileFieldValues}
 */
export const projectSavedValues = (res) => res?.values || {};

/**
 * @param {import('../contracts/profile-fields').EditProfileFieldsResponse | null} res
 * @returns {import('../contracts/profile-fields').EditableProfileField[]}
 */
export const projectEditableFields = (res) =>
  Array.isArray(res?.editable_fields) ? res.editable_fields : [];

/**
 * @param {import('../contracts/profile-fields').ProfileFieldValues} values
 * @returns {import('../contracts/profile-fields').ProfileFieldPatch}
 */
const profileFieldBody = (values) => ({ values });

/**
 * saveMyProfileFieldValues saves the owner's own values. `values` maps
 * field keys to raw text; an empty string clears the value server-side.
 * Answers the confirmed { key: storedValue } map.
 * @param {import('../contracts/profile-fields').ProfileFieldValues} values
 */
export const saveMyProfileFieldValues = async (values) => {
  const res = await sendApi('/api/aerun/me/profile-fields', /** @satisfies {ProfileFieldWrite} */ ({
    method: 'PATCH',
    body: profileFieldBody(values),
  }));
  return projectSavedValues(res);
};

/**
 * saveUserProfileFieldValues saves another account's values (staff,
 * audited server-side). Same payload shape as the self path.
 * @param {string} userId
 * @param {import('../contracts/profile-fields').ProfileFieldValues} values
 */
export const saveUserProfileFieldValues = async (userId, values) => {
  const res = await sendApi(`/api/aerun/users/${userId}/profile-fields`, /** @satisfies {ProfileFieldWrite} */ ({
    method: 'PATCH',
    body: profileFieldBody(values),
  }));
  return projectSavedValues(res);
};

/**
 * fetchEditableProfileFields reads the form projection for one account:
 * only editable fields for the owner, every active field with its stored
 * value, `can_edit` and `hidden_reason` for authorized staff.
 * @param {string} userId
 */
export const fetchEditableProfileFields = async (userId) => {
  const res = await sendApi(`/api/aerun/users/${userId}/profile-fields?mode=edit`);
  return projectEditableFields(res);
};
