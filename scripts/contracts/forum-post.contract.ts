import sample from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-post.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/forum-post'
import * as api from '../../src/api/forum-post.js'

// Imported JSON widens state literals. Check the values in HTTP and Node tests.
type Wire = Omit<C.PublishedRow, 'moderation_state'> & { moderation_state: string }
type Draft = Omit<C.DraftRow, 'is_draft' | 'moderation_state'> & { is_draft: boolean, moderation_state?: string }
type Guest = typeof sample.guest.reply.items[number]
declare const row: C.PublishedRow
const post = api.normalizePost(row)
const missing = api.normalizePost(null)
export type PostChecks = [
  Assert<Checked<[C.PostRow, typeof post]>>,
  Assert<Guest extends Wire ? true : false>,
  Assert<Wire extends Guest ? true : false>,
  Assert<typeof sample.pending.reply.queued_posts[number] extends Wire ? true : false>,
  Assert<typeof sample.rejected.reply.items[number] extends Draft ? true : false>,
  Assert<Equal<typeof post, C.Post>>,
  Assert<Equal<typeof post.content, string>>,
  Assert<Equal<typeof missing, null>>,
  Assert<Equal<typeof sample.hidden.reply.items, never[]>>
]
