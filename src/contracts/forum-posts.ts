import type { DraftRow, Post, PostRow, PublishedRow } from './forum-post'

export type PostRows = { items: PostRow[] }
export type PostList = { topic_id: string } & (
  | { deleted: true, items: [] }
  | {
      deleted?: never
      items: PublishedRow[]
      posts_count: number
      page: number
      per_page: number
      read_cutoff?: string
      target_post_id?: string
      target_found?: boolean
      moved_to_topic_id?: string
      pinned_post?: PublishedRow
      queued_posts?: PublishedRow[]
    }
)
export type PostPage = {
  posts: Post[]
  total: number
  page: number | string
  limit: number
  deleted?: true
  readCutoff: string | null
  targetPostId: string | null
  targetFound: boolean | null
  movedToTopicId: string | null
  pinnedPost: Post | null
  queuedPosts: Post[]
}

export type ProfileList = { items: PublishedRow[], total: number, page: number, per_page: number, total_pages: number }
export type ScheduledList = { items: (DraftRow & { publish_at: string })[], can_schedule: boolean }
export type ModerationList = {
  enabled: boolean
  groups: { category_id: string, category_name: string, items: (PublishedRow & { topic_title: string })[] }[]
  pending_topics: { id: string, title: string, category_id: string, author_id: string, created: string }[]
  count: number
  page: number
  per_page: number
  total: number
  total_pages: number
}
