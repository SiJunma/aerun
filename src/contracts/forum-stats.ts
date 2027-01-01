import type { Missing, Restricted } from './forum-topic'

export type VisibleStats = {
  topic_id: string
  category_id: string
  title: string
  posts_count: number
  pinned: boolean
  locked: boolean
  first_post_pinned: boolean
  created: string
  last_post_at: string
  last_post_id: string
  posts_revision: string
  created_at?: string
  last_post_created?: string
  is_pinned?: boolean
  is_locked?: boolean
  deleted?: never
  restricted?: never
}
// The restricted response reaches the mapper with no public metadata.
// A missing topic must return before reading any of these fields.
type AbsentMetadata = { [K in Exclude<keyof VisibleStats, 'topic_id' | 'deleted' | 'restricted'>]?: never }
export type StatsResponse = VisibleStats | Missing | (Restricted & AbsentMetadata)
