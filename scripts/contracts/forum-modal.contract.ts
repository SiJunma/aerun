import type { ComponentProps } from 'react'
import ForumModal from '../../src/components/common/ForumModal.jsx'
import ReputationVoteModal from '../../src/components/profile/modals/ReputationVoteModal.jsx'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T

type Shell = ComponentProps<typeof ForumModal>
type Vote = ComponentProps<typeof ReputationVoteModal>
export type ForumModalChecks = [
  Assert<Equal<Shell['show'], boolean>>,
  Assert<Equal<Shell['onHide'], () => void>>,
  Assert<Equal<Shell['backdrop'], boolean | 'static' | undefined>>,
  Assert<Equal<Shell['showHeader'], boolean | undefined>>,
  Assert<Equal<Vote['show'], Shell['show']>>,
  Assert<Equal<Vote['onHide'], Shell['onHide']>>,
  Assert<Equal<ReturnType<typeof ForumModal>, React.ReactPortal | null>>,
]
