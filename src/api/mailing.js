import { sendApi } from './pocketbase';

/**
 * Mass mailing admin API (CONCEPT_MASS_MAILING.md phase 1). The
 * audience is always resolved server-side: the client sends rules and
 * manual checkbox edits, never a recipient list.
 */

export const previewMailingAudience = (audience, { page = 1, perPage = 20, search = '' } = {}) =>
  sendApi('/api/aerun/admin/mailing/audience/preview', {
    method: 'POST',
    body: { audience, page, per_page: perPage, search },
  });

export const fetchMailCampaigns = () => sendApi('/api/aerun/admin/mailing/campaigns');

export const createMailCampaign = ({ subject, body, audience }) =>
  sendApi('/api/aerun/admin/mailing/campaigns', {
    method: 'POST',
    body: { subject, body, audience },
  });

export const updateMailCampaign = (id, { subject, body, audience }) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}`, {
    method: 'PATCH',
    body: { subject, body, audience },
  });

export const launchMailCampaign = (id) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}/launch`, { method: 'POST', body: {} });

export const pauseMailCampaign = (id) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}/pause`, { method: 'POST', body: {} });

export const resumeMailCampaign = (id) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}/resume`, { method: 'POST', body: {} });

export const cancelMailCampaign = (id) =>
  sendApi(`/api/aerun/admin/mailing/campaigns/${id}/cancel`, { method: 'POST', body: {} });

export const previewMailingEmail = ({ subject, body }) =>
  sendApi('/api/aerun/admin/mailing/preview-email', {
    method: 'POST',
    body: { subject, body },
  });

export const sendMailingTest = ({ subject, body }) =>
  sendApi('/api/aerun/admin/mailing/test', {
    method: 'POST',
    body: { subject, body },
  });

export const fetchMailingSettings = () => sendApi('/api/aerun/admin/mailing/settings');

export const updateMailingSettings = (settings) =>
  sendApi('/api/aerun/admin/mailing/settings', { method: 'PATCH', body: settings });
