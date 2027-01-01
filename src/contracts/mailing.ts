export type Audience = {
  base: 'all' | 'roles' | 'manual'
  role_ids: string[]
  activity_mode: '' | 'active_within' | 'inactive_longer'
  activity_days: number
  registered_after: string
  account_age_days: number
  min_posts: number
  verified_only: boolean
  include_ids: string[]
  exclude_ids: string[]
  recipients?: never
}
export type PreviewBody = { audience: Audience, page: number, per_page: number, search: string }
export type Letter = { subject: string, body: string }
export type Draft = Letter & { audience: Audience, recipients?: never }
export type Action = Record<string, never>
export type SettingsBody = { hourly_cap: number, daily_cap: number, from_address: string, reply_to: string }
type Reply = { request_id: string }
export type Preview = Reply & {
  counts: { rules: number, manual_included: number, manual_excluded: number, hard_excluded: number, recipients: number }
  roles: { id: string, name: string, count: number }[]
  items: {
    id: string, nickname: string, role: string, status: string, in_rules: boolean
    manual_include: boolean, manual_exclude: boolean, hard_exclusions: string[] | null, selected: boolean
  }[]
  page: number, per_page: number, total: number
}
type StoredAudience = Omit<Audience, 'role_ids' | 'include_ids' | 'exclude_ids' | 'verified_only'> & {
  role_ids: string[] | null, include_ids: string[] | null, exclude_ids: string[] | null, verified_only: boolean | null
}
export type Campaign = Letter & {
  id: string, audience: StoredAudience, status: string, created_by: string
  created: string, started_at: string, finished_at: string
  counters: { recipients_total: number, sent: number, skipped: number, failed: number, pending: number, cancelled: number }
}
export type CampaignReply = Reply & { campaign: Campaign }
export type Campaigns = Reply & { items: Campaign[] }
export type Rendered = Reply & { subject: string, html: string, text: string }
export type Queued = Reply & { queued: boolean }
export type SettingsReply = Reply & { settings: SettingsBody }
