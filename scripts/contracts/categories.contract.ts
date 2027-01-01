import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/categories'
import type { Subscription } from '../../src/contracts/shared-poll'
import * as api from '../../src/api/categories.js'
import { PERMISSIONS } from '../../src/constants/permissions.js'
import pub from '../../backend/internal/platform/pocketbase/testdata/contracts/categories.json'
import admin from '../../backend/internal/platform/pocketbase/testdata/contracts/admin-categories.json'
import index from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-index.json'
import groups from '../../backend/internal/platform/pocketbase/testdata/contracts/category-groups.json'
import totals from '../../backend/internal/platform/pocketbase/testdata/contracts/forum-totals.json'
import create from '../../backend/internal/platform/pocketbase/testdata/contracts/category-create.json'
import group from '../../backend/internal/platform/pocketbase/testdata/contracts/group-create.json'

type Fits<T, U> = T extends U ? true : false
export type CategoryChecks = [
  Assert<Equal<typeof PERMISSIONS['POST_REPLY' | 'CREATE_TOPIC' | 'USE_DICE' | 'USE_MASKS'], C.Override>>,
  Assert<Fits<typeof pub.guest.reply.items[number], C.PublicRow>>,
  Assert<Fits<typeof admin.root.reply.items[number], C.AdminRow>>,
  Assert<Fits<typeof index.guest.reply | typeof index.member.reply, C.IndexResponse>>,
  Assert<Fits<typeof groups.guest.reply, C.GroupsResponse>>,
  Assert<Fits<typeof totals.guest.reply.stats, C.Stats>>,
  Assert<Fits<typeof create.root.body, C.CategoryBody>>,
  Assert<Fits<typeof group.root.body, C.GroupBody>>,
  Assert<Equal<C.Label, typeof pub.guest.reply.items[number]['name']>>,
  Assert<Equal<C.Category['title'] | C.Category['description'] | C.Group['title'], C.Label>>,
  Assert<Equal<ReturnType<typeof api.fetchSecuredCategories>, Promise<C.Category[]>>>,
  Assert<Equal<ReturnType<typeof api.fetchAdminCategories>, Promise<C.Category[]>>>,
  Assert<Equal<typeof api.subscribeToCategories, Subscription<C.Category[]>>>,
  Assert<Equal<typeof api.subscribeToAllCategories, Subscription<C.Category[]>>>,
  Assert<Equal<typeof api.subscribeToCategoryGroups, Subscription<C.Group[]>>>,
  Assert<Equal<typeof api.subscribeToForumIndex, Subscription<C.ForumIndex>>>,
  Assert<Checked<[C.Row, C.Update, C.CategoryBody, C.IndexResponse]>>
]
