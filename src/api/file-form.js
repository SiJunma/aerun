// @ts-check

/** @typedef {['file', Blob, string?]} FilePart */
/** @typedef {['name', string] | ['overwrite', 'true']} ExtraPart */

// Keep the two-argument Blob overload (browser-supplied filename).
// The caller sees no open-ended append/set interface after construction.
/**
 * @param {FilePart} part
 * @param {ExtraPart} [extra]
 * @returns {Pick<FormData, 'get' | 'entries'>}
 */
function makeForm(part, extra) {
  /**
   * @type {Pick<FormData, 'get' | 'entries'> & {
   *   append(name: 'file', value: Blob, filename?: string): void,
   *   append(name: 'name' | 'overwrite', value: string): void
   * }}
   */
  const form = new FormData();
  form.append(...part);
  if (extra) form.append(extra[0], extra[1]);
  return form;
}

/** @import { Picture } from '../contracts/avatars' */
/** @param {Picture} part */
export const fileForm = part => makeForm(part);

/** @import { Avatar } from '../contracts/character' */
/** @param {Avatar} part */
export const maskForm = part => makeForm(part);

/** @import { ArchivePart, Consent } from '../contracts/backups' */
/** @param {ArchivePart} part @param {Consent} [extra] */
export const archiveForm = (part, extra) => makeForm(part, extra);

/** @import * as Assets from '../contracts/assets' */
/** @param {Assets.FilePart} part @param {Assets.DisplayName} name */
export const assetForm = (part, name) => makeForm(part, name);

/** @param {Assets.FilePart} part */
export const replacementForm = part => makeForm(part);
