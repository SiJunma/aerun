import type { Topic, TopicRow } from './forum-topic'
import type { Post, PublishedRow } from './forum-post'

// Common command sent by the form without optional display or special settings.
export type CreateBody = {
  category_id: string
  title: string
  description: string
  content: string
  character_id: string
  pin_first_post: boolean
  guest_nickname: string
}
export type CreateReply = {
  topic_id: string
  topic: TopicRow
  first_post: PublishedRow
  post: PublishedRow
}
export type CreatedTopic = { id: string, topic: Topic | null, post: Post | null }
