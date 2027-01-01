// Category labels arrive separately, e.g. from search. Topic text is plain.
export type CategoryName = string | { en?: string, ru?: string }

export type TopicRow = {
  id: string
  category_id: string
  title: string
  description: string
  created: string
  last_post_created: string
  posts_count: number
  locked: boolean
  pinned: boolean
  show_edited_note: boolean
  pending_approval?: boolean
  unread?: boolean
  // Older field names still read by the adapter.
  created_at?: string
  last_post_at?: string
  is_locked?: boolean
  is_pinned?: boolean
}
export type Topic = Omit<TopicRow, 'created_at' | 'last_post_at'> & {
  created_at: string | undefined
  last_post_at: string | undefined
  created_at_ms: number
  last_post_at_ms: number
  is_locked: boolean
  is_pinned: boolean
}

export type Missing = { deleted: true, topic_id: string, request_id: string, restricted?: never }
export type Restricted = Omit<Missing, 'restricted'> & { restricted: true, message: string }
export type TopicResponse = { topic: TopicRow, deleted?: never }
  | ((Missing | Restricted) & { topic?: never })
