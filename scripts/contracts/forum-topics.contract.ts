import sample from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-topics.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/forum-topics'
import * as api from '../../src/api/forum-topics.js'
import type { Topic } from '../../src/contracts/forum-topic'
import * as auth from '../../src/api/auth-resources.js'
import { fetchSecuredTopics } from '../../src/api/forum.js'

const list = api.topicItems(sample.guest.reply)
const feed = api.topicFeed(sample.unread.reply, 20)
const category = api.categoryTopics(sample.empty.reply, 1, 20)
export type TopicListChecks = [
  Assert<Checked<[C.TopicList, typeof list, typeof feed, typeof category]>>,
  Assert<C.TopicList extends typeof sample.guest.reply ? true : false>,
  Assert<Equal<keyof typeof sample.restricted.reply, keyof C.TopicList>>,
  Assert<Equal<typeof list, Topic[]>>,
  Assert<Equal<ReturnType<typeof api.latestInCategory>, Topic | null>>,
  Assert<Equal<typeof category, C.CategoryPage>>,
  Assert<Equal<typeof feed, C.Feed>>,
  Assert<Equal<ReturnType<typeof fetchSecuredTopics>, Promise<C.CategoryPage>>>,
  Assert<Awaited<ReturnType<typeof auth.fetchLatestTopics>> extends C.Feed ? true : false>,
  Assert<Awaited<ReturnType<typeof auth.fetchTopDiscussedTopics>> extends C.Feed ? true : false>,
  Assert<Awaited<ReturnType<typeof auth.fetchUnreadTopics>> extends C.Feed ? true : false>
]
