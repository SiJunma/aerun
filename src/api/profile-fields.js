import { sendApi } from './pocketbase';

// Custom profile field VALUES (CONCEPT_CUSTOM_PROFILE_FIELDS.md §4.1).
//
// Definitions live in src/api/admin.js (they are an admin surface); values
// are the member-facing half: the owner saves their own through
// PATCH /me/profile-fields, staff save someone else's through
// PATCH /users/{id}/profile-fields. The server decides who may write what
// (§3.3) — these helpers only carry the { values: { <key>: <raw> } } map.
//
// The staff-context form projection (GET ... ?mode=edit) is what the
// profile edit form prefills when a staffer edits a foreign account: the
// public profile DTO deliberately never carries values the reader may not
// see, so the staff form must ask here, behind the same gates as the PATCH.

/**
 * saveMyProfileFieldValues saves the owner's own values. `values` maps
 * field keys to raw text; an empty string clears the value server-side.
 * Answers the confirmed { key: storedValue } map.
 */
export const saveMyProfileFieldValues = async (values) => {
  const res = await sendApi('/api/aerun/me/profile-fields', {
    method: 'PATCH',
    body: { values },
  });
  return res?.values || {};
};

/**
 * saveUserProfileFieldValues saves another account's values (staff,
 * audited server-side). Same payload shape as the self path.
 */
export const saveUserProfileFieldValues = async (userId, values) => {
  const res = await sendApi(`/api/aerun/users/${userId}/profile-fields`, {
    method: 'PATCH',
    body: { values },
  });
  return res?.values || {};
};

/**
 * fetchEditableProfileFields reads the form projection for one account:
 * every active field with its stored value, `can_edit` and the reason it
 * cannot be edited when it cannot. Used by the profile edit form on a
 * FOREIGN account (staff context); the owner's own form prefills from the
 * profile DTO instead.
 */
export const fetchEditableProfileFields = async (userId) => {
  const res = await sendApi(`/api/aerun/users/${userId}/profile-fields?mode=edit`);
  return Array.isArray(res?.editable_fields) ? res.editable_fields : [];
};
