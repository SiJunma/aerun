import sample from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-create.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/forum-create'
import * as api from '../../src/api/forum-create.js'
import { createTopic } from '../../src/api/forum.js'
import { createdTopicId, pendingOpener } from '../../src/pages/topic-created.js'

type WirePost = Omit<C.CreateReply['post'], 'moderation_state'> & { moderation_state: string }
type Reply = Omit<C.CreateReply, 'post' | 'first_post'> & { post: WirePost, first_post: WirePost }
type Result = Awaited<ReturnType<typeof createTopic>>
declare const result: Result
const id = createdTopicId(result)
const queued = pendingOpener(result)
export type CreationChecks = [
  Assert<Checked<[C.CreateBody, C.CreateReply, Result, typeof id, typeof queued]>>,
  Assert<Equal<C.CreateBody, typeof sample.guest.body>>,
  Assert<Equal<C.CreateBody, typeof sample.pending.body>>,
  Assert<typeof sample.guest.reply extends Reply ? true : false>,
  Assert<typeof sample.pending.reply extends Reply ? true : false>,
  Assert<Reply extends typeof sample.guest.reply ? true : false>,
  Assert<Equal<typeof sample.refused.reply, { status: number, message: string }>>,
  Assert<Equal<ReturnType<typeof api.createdTopic>, C.CreatedTopic>>,
  Assert<Equal<Result, C.CreatedTopic>>,
  Assert<Equal<typeof id, string>>,
  Assert<Equal<typeof queued, boolean>>
]
