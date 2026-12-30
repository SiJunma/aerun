import type { ChangeEvent, ComponentProps, ComponentRef } from 'react'
import CustomSelect from '../../src/components/common/CustomSelect.jsx'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
type Props = ComponentProps<typeof CustomSelect>
type Entry = NonNullable<Props['options']>[number]
type Group = Extract<Entry, { group: true }>
type Handler = Props['onChange']
type Input = ChangeEvent<HTMLInputElement>

export type CustomSelectChecks = [
  Assert<Equal<ComponentRef<typeof CustomSelect>, HTMLButtonElement>>,
  Assert<Equal<Handler, (value: string) => void>>,
  Assert<Equal<Group['options'][number]['value'], string>>,
  Assert<Equal<{ group: true, label: string } extends Entry ? true : false, false>>,
  Assert<Equal<((event: Input) => void) extends Handler ? true : false, false>>,
  Assert<Equal<((value: string | Input) => void) extends Handler ? true : false, true>>,
]
