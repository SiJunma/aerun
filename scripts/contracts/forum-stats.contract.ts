import sample from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-stats.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/forum-stats'
import * as api from '../../src/api/forum-stats.js'
import { fetchTopicStats } from '../../src/api/forum.js'
import type { Restricted } from '../../src/contracts/forum-topic'

const visible = api.topicStats(sample.guest.reply, 't')
type Result = ReturnType<typeof api.topicStats>
type Denied = Extract<Result, { restricted: true }>
type Public = Exclude<NonNullable<Result>, Denied>
export type StatsChecks = [
  Assert<Checked<[C.StatsResponse, Result]>>,
  Assert<C.VisibleStats extends typeof sample.guest.reply ? true : false>,
  Assert<Equal<typeof sample.restricted.reply, { deleted: boolean, restricted: boolean, message: string, topic_id: string, request_id: string }>>,
  Assert<Equal<keyof typeof sample.restricted.reply, keyof Restricted>>,
  Assert<Equal<typeof sample.deleted.reply, { deleted: boolean, topic_id: string, request_id: string }>>,
  Assert<Equal<Denied['message'], string>>,
  Assert<Denied extends Restricted ? true : false>,
  Assert<Equal<Public['deleted'], undefined>>,
  Assert<Equal<Public['posts_revision'], string>>,
  Assert<Equal<NonNullable<typeof visible>['title'], string | undefined>>,
  Assert<Equal<Awaited<ReturnType<typeof fetchTopicStats>>, Result>>
]
