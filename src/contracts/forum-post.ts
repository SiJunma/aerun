// Drafts and scheduled posts share the normalizer, but not the publication fields.
export type PostFields = {
  id: string
  topic_id: string
  content: string
  created: string
  updated: string
  guest_nickname?: string
  edited_at?: string
  edited?: string
  editor_id?: string
  moderation_reason?: string
  topic_title?: string
}
export type PublishedRow = PostFields & {
  published_at: string
  moderation_state: 'approved' | 'pending' | 'rejected'
  is_draft?: never
}
export type DraftRow = PostFields & {
  is_draft: true
  publish_at?: string
  published_at?: never
  moderation_state?: 'rejected'
}
export type PostRow = PublishedRow | DraftRow
export type Post = Omit<PostFields, 'edited_at' | 'editor_id'> & {
  guest_nickname: string
  created_at: string
  published_at: string
  updated_at: string
  edited_at: string | null
  editor_id: string | null
  created_at_ms: number
  published_at_ms: number
  moderation_state?: PublishedRow['moderation_state']
  is_draft?: true
  publish_at?: string
}
