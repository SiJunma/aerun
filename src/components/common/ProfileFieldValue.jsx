// @ts-check
import React from 'react';
import { sanitizeHtml } from '../../utils/text';

/**
 * ProfileFieldValue — renders ONE custom profile field value by its type
 * (CONCEPT_CUSTOM_PROFILE_FIELDS.md §7), the render half of the `pf-<key>`
 * contract:
 *
 *   - text        plain text (React escapes it; no inner HTML anywhere)
 *   - textarea    plain text, line breaks preserved by CSS (pre-line)
 *   - url         a link, target _blank, rel noreferrer
 *   - image_url   a lazy image, alt = the field label
 *   - html        markup through sanitizeHtml ONLY (forbidStyle: a value's
 *                 look comes from the theme's pf-<key> CSS, never from an
 *                 inline style in the value), no trusted tier for anyone
 *
 * The wrapping row (label + this value) is the caller's markup: profile and
 * post card have different row anatomy, but both carry the same
 * `pf-<key>` class + `data-profile-field="<key>"` contract on the row.
 * `label` is the already-resolved reader-language label, used as the image
 * alt text.
 * @param {import('../../contracts/profile-fields').ProfileFieldValueProps} props
 */
const ProfileFieldValue = ({ field }) => {
  if (!field || typeof field.value !== 'string' || field.value === '') return null;
  const { type, value, label } = field;

  switch (type) {
    case 'url':
      return (
        <a
          className="profile-field-value__link"
          href={value}
          target="_blank"
          rel="noreferrer"
        >
          {value}
        </a>
      );
    case 'image_url':
      return (
        <img
          className="profile-field-value__image"
          src={value}
          alt={label || ''}
          loading="lazy"
        />
      );
    case 'html': {
      const cleaned = sanitizeHtml(value, { forbidStyle: true });
      if (!cleaned) return null;
      return (
        <span
          className="profile-field-value__html"
          dangerouslySetInnerHTML={{ __html: cleaned }}
        />
      );
    }
    case 'textarea':
      return <span className="profile-field-value__text profile-field-value__text--multiline">{value}</span>;
    case 'text':
    default:
      return <span className="profile-field-value__text">{value}</span>;
  }
};

export default ProfileFieldValue;
