export type MePollFields = {
  permissions: string[]
  role: string
  status: string
  has_assigned_designs: boolean
}
export type EffectivePermissionsView = Pick<MePollFields,
  "permissions" | "role" | "status" | "has_assigned_designs">
