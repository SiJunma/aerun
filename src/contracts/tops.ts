// Consumed fields from topsHandler and staffShowcase. Transport stays unchecked.
type WeekId = `${'prev-week' | 'week'}-${'all' | 'game'}`
type MonthId = 'month-game' | 'month-all'
type PostId = WeekId | MonthId | 'alltime-all' | 'alltime-game'
type MoneyId = 'money-earned' | 'money-balance' | 'money-spent'
type FeatureId = 'reputation' | 'rewards' | 'achievements'
export type TopId = PostId | MoneyId | FeatureId | 'visit-streak' | 'staff'

export type CatalogEntry = {
  [Id in TopId]: {
    id: Id
    system: Id extends `${string}-game` ? 'game_topics'
      : Id extends MoneyId ? 'economy' : Id extends FeatureId ? Id : null
  }
}[TopId]

export type WeekPeriod = { kind: 'week', from: string, to: string }
export type MonthPeriod = { kind: 'month', month: number, year: number }
export type Standing = { rank: number, value: number, to_next?: number }
export type RankingEntry = {
  user_id: string
  rank: number
  value: number
  // Only added if the batch display lookup found the account.
  nickname?: string
  avatar_url?: string
}
type StaffMember = { user_id: string, nickname: string, avatar_url: string }
type StaffGroup =
  | { group: 'admins', members: (StaffMember & { role: 'root' | 'admin' })[] }
  | { group: 'moderators', members: (StaffMember & { role: 'moderator' })[] }

export type StaffBlock = { id: 'staff', groups: StaffGroup[], period?: never }
export type RankingBlock = {
  groups?: never
  entries: RankingEntry[]
  mine?: Standing
} & (
  | { id: WeekId, period: WeekPeriod }
  | { id: MonthId, period: MonthPeriod }
  | { id: Exclude<TopId, WeekId | MonthId | 'staff'>, period?: never }
)
export type TopBlock = StaffBlock | RankingBlock
export type TopsResponse = { blocks: TopBlock[], forum_timezone: string }
export type TopsView = Pick<TopsResponse, 'blocks'>
