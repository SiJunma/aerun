import lists from '../../backend/internal/platform/pocketbase/testdata/contracts/design-list.json'
import details from '../../backend/internal/platform/pocketbase/testdata/contracts/design-detail.json'
import { assignmentForm, cachedAssignmentStale, projectDesignAssignment } from '../../src/api/design-assignment.js'
import { toDesign } from '../../src/api/designs.js'
import type {
  AssignedUser, AssignmentForm, AssignmentInput, DesignAssignment, DesignList,
  DesignSummary, ManagerDesignDetail, PreEnrichmentCache, PublicDesignDetail,
} from '../../src/contracts/designs'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
type Rejects<T, U> = T extends U ? false : true
type Summary = typeof lists.guest.items[number]
type Manager = typeof details.manager
type Card = NonNullable<ReturnType<typeof toDesign>>
type Chip = { id: string, nickname: string, avatar_url: string }
type Form = { assignedUserIds: string[], assignedUsers: Chip[] }
type View = { assignedUserIds: string[], assignedUsers: Chip[], assignedToMe: boolean }

const manager = projectDesignAssignment(details.manager)
const old: PreEnrichmentCache = { assignedUserIds: manager.assignedUserIds }
const form = assignmentForm(manager)
assignmentForm(projectDesignAssignment(old))
assignmentForm(projectDesignAssignment(details.empty))
assignmentForm(projectDesignAssignment(details.guest))
assignmentForm(projectDesignAssignment(details.member))
assignmentForm(projectDesignAssignment(details.assigned))
cachedAssignmentStale(old)
for (const response of Object.values(lists)) response.items.map(projectDesignAssignment)

export type DesignChecks = [
  Assert<Equal<Parameters<typeof projectDesignAssignment>[0], AssignmentInput>>,
  Assert<Equal<ReturnType<typeof projectDesignAssignment>, DesignAssignment>>,
  Assert<Equal<Parameters<typeof assignmentForm>[0], DesignAssignment | PreEnrichmentCache>>,
  Assert<Equal<typeof form, AssignmentForm>>,
  Assert<Equal<AssignmentForm, Form>>,
  Assert<Equal<AssignedUser, Chip>>,
  Assert<Equal<typeof manager.assignedUsers[number], Chip>>,
  Assert<Equal<typeof manager.assignedUserIds[number], string>>,
  Assert<Equal<Pick<typeof manager, keyof View>, View>>,
  Assert<Equal<Pick<Card, keyof View>, View>>,
  Assert<Equal<DesignList, { items: DesignSummary[] }>>,
  Assert<typeof lists[keyof typeof lists] extends DesignList ? true : false>,
  Assert<Equal<Summary, Pick<DesignSummary, 'id' | 'name' | 'base_theme' | 'bg_default_url' | 'is_active' | 'show_in_list'>>>,
  Assert<Equal<typeof lists.assigned.items[number], Required<Pick<DesignSummary, keyof Summary | 'assigned_to_me'>>>>,
  Assert<Equal<typeof lists.manager.items[number], typeof lists.assigned.items[number]>>,
  Assert<Equal<DesignSummary['assigned_to_me'], boolean | undefined>>,
  Assert<Equal<PublicDesignDetail['assigned_to_me'], boolean | undefined>>,
  Assert<Equal<typeof details.guest, Pick<PublicDesignDetail, 'id' | 'css' | 'js'>>>,
  Assert<Equal<typeof details.assigned, Required<Pick<PublicDesignDetail, 'id' | 'css' | 'js' | 'assigned_to_me'>>>>,
  Assert<Equal<Manager, { [K in keyof ManagerDesignDetail]: ManagerDesignDetail[K] }>>,
  Assert<Equal<typeof details.missing, { status: number }>>,
  Assert<Equal<typeof details.member, typeof details.assigned>>,
  Assert<Rejects<Manager, PublicDesignDetail>>,
  Assert<Rejects<typeof details.guest & { assigned_users: Chip[] }, AssignmentInput>>,
  Assert<Rejects<typeof details.assigned & { assigned_user_ids: string[] }, AssignmentInput>>,
  Assert<Rejects<Summary & { assigned_users: Chip[] }, DesignSummary>>,
  Assert<Rejects<Summary & { assigned_user_ids: string[] }, DesignSummary>>,
  Assert<Rejects<Manager & Form, AssignmentInput>>,
  Assert<Rejects<Form, PreEnrichmentCache>>,
  Assert<Rejects<typeof details.assigned, ManagerDesignDetail>>,
]
