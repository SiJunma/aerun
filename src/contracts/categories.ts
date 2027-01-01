import type { CategoryName } from './forum-topic'

export type Label = { en: string, ru: string }
export type LabelInput = CategoryName | null | undefined
export type Override = 'create_topic' | 'post_reply' | 'use_masks' | 'use_dice'
type Flags = { default_game_topic: boolean, require_post_approval: boolean, show_special_settings: boolean }
type LastPost<Absent = never> = {
  last_post_topic_id: string, last_post_topic_title: string, last_post_at: string
  last_post_author_ref?: {
    kind: string, display_name: string | null, user_id: string | null, profile_id: string | null
    character_id: string | null, avatar_url: string | null, is_character: boolean, deleted?: boolean
  } | Absent
  last_post_topic_posts_count?: number | undefined
  unread?: boolean
}
type Base = Flags & {
  id: string, slug: string, group_id: string, sort_order: number, name: Label, description: Label
  permissions: Partial<Record<Override, string[]>>
}
type Counts = { topics_count: number, posts_count: number }
export type PublicRow = Base & Counts & Partial<LastPost<null>> & { allowed_roles?: never }
export type AdminRow = Base & Partial<Counts & LastPost<null>> & { allowed_roles: string[] }
export type Row = PublicRow | AdminRow
export type Category = Pick<Base, 'id' | 'slug' | 'group_id'> & Counts & Flags & Partial<LastPost> & {
  title: Label, description: Label, order: number
  permissions: { view_forum: string[] | null } & Record<Override, string[] | undefined>
}
type GroupRow = { id: string, title: Label, sort_order: number }
export type GroupsResponse = { items: GroupRow[], available: boolean }
export type IndexResponse = { items: PublicRow[], groups: GroupRow[], available: boolean }
export type Group = { id: string, title: Label, order: number }
export type ForumIndex = { categories: Category[], groups: Group[], available: boolean }
type Member = { id: string, nickname: string, role: string }
export type Stats = {
  totalTopics: number, totalPosts: number, totalUsers: number, totalGamePosts?: number
  newestUser: Member | null, dailyActiveUsers: Member[], dailyActiveUserCount: number
}
export type Update = { categories: Category[], categoryGroups: Group[] } | { stats: Stats }
export type Order = string | number | null | undefined
export type GroupForm = { title?: LabelInput, order?: Order }
export type CategoryForm = GroupForm & Partial<Flags> & {
  description?: LabelInput, group_id?: string
  permissions?: Partial<Record<Override | 'view_forum', string[] | null | undefined>>
}
export type GroupBody = { title: Label, sort_order: number | null }
export type CategoryBody = Partial<Flags> & {
  name: Label, description: Label, sort_order: number | null, group_id: string
  allowed_roles?: string[], permissions?: Partial<Record<Override, string[]>>
}
