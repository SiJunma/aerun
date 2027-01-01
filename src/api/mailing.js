// @ts-check
/** @import { Audience, PreviewBody, Preview, Campaigns, Draft, CampaignReply, Action, Letter, Rendered, Queued, SettingsBody, SettingsReply } from '../contracts/mailing' */
import { sendApi } from './pocketbase';

/**
 * Mass mailing admin API (CONCEPT_MASS_MAILING.md phase 1). The
 * audience is always resolved server-side: the client sends rules and
 * manual checkbox edits, never a recipient list.
 */

/** @param {Audience} audience @returns {Promise<Preview>} */
export const previewMailingAudience = (audience, { page = 1, perPage = 20, search = '' } = {}) =>
  sendApi('/api/aerun/admin/mailing/audience/preview', {
    method: 'POST',
    body: /** @satisfies {PreviewBody} */ ({ audience, page, per_page: perPage, search }),
  });

/** @returns {Promise<Campaigns>} */
export const fetchMailCampaigns = () => sendApi('/api/aerun/admin/mailing/campaigns');

/** @param {Draft} draft @returns {Promise<CampaignReply>} */
export const createMailCampaign = ({ subject, body, audience }) =>
  sendApi('/api/aerun/admin/mailing/campaigns', {
    method: 'POST',
    body: /** @satisfies {Draft} */ ({ subject, body, audience }),
  });

/** @param {string} id @param {Draft} draft @returns {Promise<CampaignReply>} */
export const updateMailCampaign = (id, { subject, body, audience }) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}`, {
    method: 'PATCH',
    body: /** @satisfies {Draft} */ ({ subject, body, audience }),
  });

/** @param {string} id @returns {Promise<CampaignReply>} */
export const launchMailCampaign = (id) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}/launch`, { method: 'POST', body: /** @satisfies {Action} */ ({}) });

/** @param {string} id @returns {Promise<CampaignReply>} */
export const pauseMailCampaign = (id) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}/pause`, { method: 'POST', body: /** @satisfies {Action} */ ({}) });

/** @param {string} id @returns {Promise<CampaignReply>} */
export const resumeMailCampaign = (id) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}/resume`, { method: 'POST', body: /** @satisfies {Action} */ ({}) });

/** @param {string} id @returns {Promise<CampaignReply>} */
export const cancelMailCampaign = (id) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}/cancel`, { method: 'POST', body: /** @satisfies {Action} */ ({}) });

/** @param {Letter} letter @returns {Promise<Rendered>} */
export const previewMailingEmail = ({ subject, body }) =>
  sendApi('/api/aerun/admin/mailing/preview-email', {
    method: 'POST',
    body: /** @satisfies {Letter} */ ({ subject, body }),
  });

/** @param {Letter} letter @returns {Promise<Queued>} */
export const sendMailingTest = ({ subject, body }) =>
  sendApi('/api/aerun/admin/mailing/test', {
    method: 'POST',
    body: /** @satisfies {Letter} */ ({ subject, body }),
  });

/** @returns {Promise<SettingsReply>} */
export const fetchMailingSettings = () => sendApi('/api/aerun/admin/mailing/settings');

/** @param {SettingsBody} settings @returns {Promise<SettingsReply>} */
export const updateMailingSettings = (settings) =>
  sendApi('/api/aerun/admin/mailing/settings', { method: 'PATCH', body: /** @satisfies {SettingsBody} */ (settings) });
