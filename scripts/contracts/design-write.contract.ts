import post from '../../backend/internal/platform/pocketbase/testdata/contracts/design-create.json'
import patch from '../../backend/internal/platform/pocketbase/testdata/contracts/design-update.json'
import type { Assert, Checked, Equal } from './economy-assertions'
import type { DesignerBody, ManagerBody, DesignerDraft, DesignDraft, EditorDraft, DefaultBody } from '../../src/contracts/design-write'
import { dropDesignerAssignment, toDesignPayload, toDefaultDesignPayload, patchDesign, postDesign } from '../../src/api/design-write.js'

declare const draft: EditorDraft
dropDesignerAssignment(draft)
const body = toDesignPayload(draft)
const manager = toDesignPayload(patch.manager.body)
const created = postDesign(post.create.body)
const updated = patchDesign('id', patch.designer.body)
type Forbidden = 'assigned_user_ids' | 'assignedUserIds' | 'assigned_users' | 'assignedUsers' | 'assigned_to_me' | 'assignedToMe'
export type WriteChecks = [
  Assert<Checked<[DesignDraft, DesignerBody, ManagerBody, typeof body, Awaited<typeof created>, Awaited<typeof updated>]>>,
  Assert<Equal<typeof body, DesignerBody>>,
  Assert<Equal<typeof manager, ManagerBody>>,
  Assert<Equal<DesignerBody[Forbidden], undefined>>,
  Assert<Equal<ReturnType<typeof toDefaultDesignPayload>, DefaultBody>>,
  Assert<Equal<DefaultBody[Forbidden | 'base_theme' | 'is_active'], undefined>>,
  Assert<typeof patch.designer.body extends DesignerBody ? true : false>,
  Assert<typeof patch.manager.body extends DesignerBody ? false : true>,
  Assert<typeof patch.forbidden.body extends DesignerDraft ? false : true>,
  Assert<{ css: string, assignedUserIds: string[] } extends DesignerDraft ? false : true>,
  Assert<typeof patch.clear.body extends ManagerBody ? true : false>,
  Assert<Awaited<typeof created> extends typeof post.create.saved & { id: string } ? true : false>,
  Assert<Equal<Awaited<typeof updated>['id' | 'css' | 'js'], string>>,
]
