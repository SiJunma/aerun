import sample from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-posts.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/forum-posts'
import * as api from '../../src/api/forum-posts.js'
import feed from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-post.json'
import type { Post, PublishedRow } from '../../src/contracts/forum-post'
import { fetchSecuredPosts } from '../../src/api/forum.js'

type Wire = Omit<PublishedRow, 'moderation_state'> & { moderation_state: string }
type Visible = Extract<C.PostList, { items: PublishedRow[], posts_count: number }>
type Listed = Omit<Visible, 'items' | 'queued_posts'> & { items: Wire[], queued_posts?: Wire[] }
export type PostPageChecks = [
  Assert<Checked<[C.PostList, ReturnType<typeof api.postPage>, ReturnType<typeof api.postItems>]>>,
  Assert<typeof feed.guest.reply extends Listed ? true : false>,
  Assert<Listed extends typeof feed.guest.reply ? true : false>,
  Assert<typeof feed.pending.reply extends Listed ? true : false>,
  Assert<Equal<ReturnType<typeof api.postItems>, Post[]>>,
  Assert<Equal<ReturnType<typeof fetchSecuredPosts>, Promise<C.PostPage>>>,
  Assert<Equal<typeof sample.drafts.reply.items[number]['content'], string>>
]

type Profile = Omit<C.ProfileList, 'items'> & { items: Wire[] }
type Queue = Omit<C.ModerationList, 'groups'> & {
  groups: { category_id: string, category_name: string, items: (Wire & { topic_title: string })[] }[]
}
type Scheduled = typeof sample.scheduled.reply
type Moderation = ReturnType<typeof api.moderationQueue>
export type OtherPostChecks = [
  Assert<Checked<[C.ScheduledList, C.ProfileList, C.ModerationList, Moderation]>>,
  Assert<typeof sample.profile.reply extends Profile ? true : false>,
  Assert<Profile extends Omit<typeof sample.profile.reply, 'items'> ? true : false>,
  Assert<C.ScheduledList extends Scheduled ? true : false>,
  Assert<typeof sample.moderation.reply extends Queue ? true : false>,
  Assert<Queue extends typeof sample.moderation.reply ? true : false>,
  Assert<typeof sample.count.reply extends C.ModerationList ? true : false>,
  Assert<Equal<Moderation['groups'][number]['category_name'], string>>,
  Assert<Equal<Moderation['groups'][number]['items'], Post[]>>,
  Assert<Equal<ReturnType<typeof api.scheduledPosts>, { items: Post[], canSchedule: boolean }>>,
  Assert<Equal<ReturnType<typeof api.profilePosts>['posts'], Post[]>>
]
