import type { Topic, TopicRow } from './forum-topic'

export type TopicList = {
  items: TopicRow[]
  total: number
  page: number
  per_page: number
} & ({ restricted?: never, message?: never } | { restricted: true, message: string, items: [] })
export type Feed = { topics: Topic[], total: number, perPage: number }
export type CategoryPage = {
  pinned: Topic[]
  topics: Topic[]
  total: number
  page: number
  limit: number
  restricted: boolean
  message: string
}
