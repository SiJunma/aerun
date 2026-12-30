import type { ChangeEvent, ComponentProps, ComponentRef } from 'react'
import RoleMultiSelect from '../../src/components/common/RoleMultiSelect.jsx'
import TopicSettings from '../../src/components/topic/TopicExtendedSettingsSpoilers.jsx'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
type Props = ComponentProps<typeof RoleMultiSelect>
type Role = NonNullable<Props['roles']>[number]
type Change = NonNullable<Props['onChange']>
type Collected = ReturnType<ComponentRef<typeof TopicSettings>['collectSettings']>
type Special = NonNullable<Extract<Collected, { special: unknown }>['special']>

export type RolePickerChecks = [
  Assert<Equal<Role['id'], string>>,
  Assert<Equal<Role['name'], string>>,
  Assert<Equal<NonNullable<Props['selectedRoleIds']>, string[]>>,
  Assert<Equal<NonNullable<Props['lockedRoleIds']>, string[]>>,
  Assert<Equal<Change, (ids: string[]) => void>>,
  Assert<Equal<Extract<ChangeEvent<HTMLInputElement>, Parameters<Change>[0]>, never>>,
  Assert<Equal<{ group: true, label: string } extends Role ? true : false, false>>,
  Assert<Equal<Special['allowed_roles'], string[]>>,
  Assert<Equal<Special['allowed_posters'], string[]>>,
]
