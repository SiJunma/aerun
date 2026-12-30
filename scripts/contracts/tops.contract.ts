import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/tops.json'
import { projectTops, TOP_CATALOG } from '../../src/api/tops.js'
import type {
  TopBlock, TopId, CatalogEntry, RankingBlock, RankingEntry, StaffBlock,
  Standing, WeekPeriod, MonthPeriod, TopsResponse, TopsView,
} from '../../src/contracts/tops'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
// JSON imports widen literal strings. Go and Node check the actual enum values.
type JsonShape<T> = T extends string ? string : T extends object
  ? { [K in keyof T]: JsonShape<T[K]> } : T
type Success = Omit<typeof samples, 'disabled'>
type Entry = typeof samples.member.blocks[number]['entries'][number]
type Member = StaffBlock['groups'][number]['members'][number]
type Week = Extract<RankingBlock, { id: 'week-all' | 'week-game' | 'prev-week-all' | 'prev-week-game' }>

export type TopsChecks = [
  Assert<Equal<typeof TOP_CATALOG[number]['id'], TopId>>,
  Assert<Equal<typeof TOP_CATALOG[number], CatalogEntry>>,
  Assert<Equal<keyof Success, 'guest' | 'member' | 'zero' | 'private' | 'absent'>>,
  Assert<Success[keyof Success] extends JsonShape<TopsResponse> ? true : false>,
  Assert<Equal<typeof samples.disabled, { status: number }>>,
  Assert<Equal<Parameters<typeof projectTops>[0], TopsResponse | null>>,
  Assert<Equal<ReturnType<typeof projectTops>, TopsView>>,
  Assert<Equal<TopsView, { blocks: TopBlock[] }>>,
  Assert<Equal<TopBlock['id'], TopId>>,
  Assert<Equal<StaffBlock['id'], 'staff'>>,
  Assert<Equal<Extract<keyof StaffBlock, 'entries' | 'mine'>, never>>,
  Assert<Equal<Member['nickname' | 'avatar_url' | 'user_id'], string>>,
  Assert<Equal<Member['role'], 'root' | 'admin' | 'moderator'>>,
  Assert<Equal<RankingBlock['entries'], RankingEntry[]>>,
  Assert<Equal<RankingEntry, { user_id: string, rank: number, value: number, nickname?: string, avatar_url?: string }>>,
  Assert<Equal<Required<RankingEntry>, Pick<Entry, keyof RankingEntry>>>,
  Assert<Equal<RankingBlock['mine'], Standing | undefined>>,
  Assert<Equal<Standing, { rank: number, value: number, to_next?: number }>>,
  Assert<Equal<typeof samples.zero.blocks[number]['mine'], Pick<Standing, 'rank' | 'value'>>>,
  Assert<Equal<Week['period'], WeekPeriod>>,
  Assert<Equal<WeekPeriod, { kind: 'week', from: string, to: string }>>,
  Assert<Equal<MonthPeriod, { kind: 'month', month: number, year: number }>>,
  Assert<Equal<Extract<RankingBlock, { period?: never }>['period'], undefined>>,
]
