import type { ComponentProps } from 'react'
import Tooltip, { TooltipTrigger } from '../../src/components/common/Tooltip.jsx'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T

type Bubble = ComponentProps<typeof Tooltip>
type Trigger = ComponentProps<typeof TooltipTrigger>
export type TooltipChecks = [
  Assert<Equal<Bubble['anchorEl'], Element | null>>,
  Assert<Equal<Bubble['onClose'], () => void>>,
  Assert<Equal<Trigger['placement'], 'top' | 'bottom' | undefined>>,
  Assert<Equal<Trigger['delay'], number | undefined>>,
  Assert<Equal<Trigger['content'], React.ReactNode>>,
  Assert<Equal<Omit<Trigger, 'content'> extends Trigger ? true : false, false>>,
]
