import type { ChangeEvent, ComponentProps } from 'react'
import UserMultiSelect from '../../src/components/common/UserMultiSelect.jsx'
import TopicSettings from '../../src/components/topic/TopicExtendedSettingsSpoilers.jsx'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
type Props = ComponentProps<typeof UserMultiSelect>
type Users = NonNullable<Props['selectedUsers']>
type Topic = ComponentProps<typeof TopicSettings>['topic']
type Search = NonNullable<Props['searchUsers']>

export type UserPickerChecks = [
  Assert<Equal<Users[number]['id'], string>>,
  Assert<Equal<NonNullable<Topic['allowed_posters_users']>, Users>>,
  Assert<Equal<NonNullable<Props['onChange']>, (users: Users) => void>>,
  Assert<Equal<Search, (query: string) => Promise<Users>>>,
  Assert<Equal<Extract<ChangeEvent<HTMLInputElement>, Parameters<Search>[0]>, never>>,
  Assert<Equal<{ group: true, label: string } extends Users[number] ? true : false, false>>,
]
