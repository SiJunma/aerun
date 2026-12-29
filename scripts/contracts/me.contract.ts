import examples from '../../backend/internal/platform/pocketbase/testdata/contracts/me-poll.json'
import { projectEffectivePermissions } from '../../src/api/me-projection.js'
import type { MePollFields, EffectivePermissionsView } from '../../src/contracts/me'

// Compare in both directions, including required keys and the array element.
// Simple assignability would accept an untyped field.
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
type Expected = {
  permissions: string[]
  role: string
  status: string
  has_assigned_designs: boolean
}

const guest = projectEffectivePermissions(examples.guest)
const assigned = projectEffectivePermissions(examples.assigned)

export type PollChecks = [
  Assert<Equal<typeof examples.guest, Expected>>,
  Assert<Equal<typeof examples.assigned, Expected>>,
  Assert<Equal<MePollFields, Expected>>,
  Assert<Equal<Parameters<typeof projectEffectivePermissions>[0], MePollFields | null>>,
  Assert<Equal<ReturnType<typeof projectEffectivePermissions>, EffectivePermissionsView>>,
  Assert<Equal<typeof guest, EffectivePermissionsView>>,
  Assert<Equal<typeof assigned, EffectivePermissionsView>>,
  Assert<Equal<keyof EffectivePermissionsView, keyof Expected>>,
  Assert<Equal<EffectivePermissionsView['permissions'], string[]>>,
  Assert<Equal<EffectivePermissionsView['permissions'][number], string>>,
  Assert<Equal<EffectivePermissionsView['role'], string>>,
  Assert<Equal<EffectivePermissionsView['status'], string>>,
  Assert<Equal<EffectivePermissionsView['has_assigned_designs'], boolean>>,
]
