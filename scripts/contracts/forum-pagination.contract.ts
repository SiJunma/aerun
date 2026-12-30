import ForumPagination from '../../src/components/common/ForumPagination.jsx'
import RecentVisitsTable from '../../src/components/admin/RecentVisitsTable.jsx'
import type { ChangeEvent, MouseEvent } from 'react'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
type Pager = Parameters<typeof ForumPagination>[0]
type Table = Parameters<typeof RecentVisitsTable>[0]
type PageChange = (page: number) => void
type Search = NonNullable<Table['onSearchChange']>

export type PaginationChecks = [
  Assert<Equal<Pager, {
    currentPage: number
    totalPages: number
    onPageChange: PageChange
    className?: string
    centered?: boolean
  }>>,
  Assert<Equal<Table['page'], number | undefined>>,
  Assert<Equal<Table['total'], number | undefined>>,
  Assert<Equal<Table['limit'], number | undefined>>,
  Assert<Equal<Table['onPageChange'], PageChange | undefined>>,
  Assert<Equal<Search, (query: string) => void>>,
  Assert<Equal<Extract<MouseEvent<HTMLButtonElement>, Parameters<Pager['onPageChange']>[0]>, never>>,
  Assert<Equal<Extract<ChangeEvent<HTMLInputElement>, Parameters<Search>[0]>, never>>,
]
