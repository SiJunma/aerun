import sample from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-topic.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/forum-topic'
import * as api from '../../src/api/forum-topic.js'
import { topicCategoryName } from '../../src/components/common/topicCategoryName.js'
import { fetchTopic } from '../../src/api/forum.js'

const visible = api.normalizeTopic(sample.guest.reply.topic)
const missing = api.normalizeTopic(null)
export type TopicChecks = [
  Assert<Checked<[C.TopicResponse, typeof visible, ReturnType<typeof topicCategoryName>]>>,
  Assert<C.TopicRow extends typeof sample.guest.reply.topic ? true : false>,
  Assert<typeof sample.pending.reply extends C.TopicResponse ? true : false>,
  Assert<Equal<keyof typeof sample.deleted.reply, Exclude<keyof C.Missing, 'restricted'>>>,
  Assert<Equal<keyof typeof sample.restricted.reply, keyof C.Restricted>>,
  Assert<Equal<ReturnType<typeof api.topicDetail>, C.Topic | null>>,
  Assert<Equal<typeof visible, C.Topic>>,
  Assert<Equal<typeof missing, null>>,
  Assert<Equal<typeof visible.title, string>>,
  Assert<Equal<ReturnType<typeof topicCategoryName>, string>>,
  Assert<Equal<ReturnType<typeof fetchTopic>, Promise<C.Topic | null>>>
]
