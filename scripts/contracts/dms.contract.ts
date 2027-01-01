import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/dms'
import * as api from '../../src/api/dms.js'
import start from '../../backend/internal/platform/pocketbase/testdata/contracts/dm-start.json'
import inbox from '../../backend/internal/platform/pocketbase/testdata/contracts/dm-inbox.json'
import counts from '../../backend/internal/platform/pocketbase/testdata/contracts/dm-counts.json'
import thread from '../../backend/internal/platform/pocketbase/testdata/contracts/dm-thread.json'
import type { PostRow } from '../../src/contracts/forum-post'

type Wire<R> = { [K in keyof R]: R[K] extends string ? string : R[K] extends boolean ? boolean : R[K] }
type Live = Wire<Extract<C.MessageRow, { deleted: false }>>
type Deleted = Wire<Extract<C.MessageRow, { deleted: true }>>
type Fits<A, B> = A extends B ? true : false
type Entries = Parameters<Parameters<typeof api.subscribeToDmMessages>[2]>[0]
export type DmChecks = [
  Assert<Fits<typeof thread.live.reply.items[number], Live>>,
  Assert<Fits<typeof thread.deleted.reply.items[number], Deleted>>,
  Assert<Equal<typeof thread.live.reply.items[number], typeof start.member.reply.message>>,
  Assert<Equal<typeof start.member.body, Pick<C.StartBody, keyof C.StartBody>>>,
  Assert<Equal<typeof inbox.member.reply.items[number], Wire<C.ConversationRow>>>,
  Assert<Equal<typeof counts.recipient.reply, C.CountsReply>>,
  Assert<Equal<Entries, C.Message[]>>,
  Assert<Equal<Awaited<ReturnType<typeof api.deleteDmMessage>>, C.Message | null>>,
  Assert<Equal<ReturnType<typeof api.fetchOlderDmMessages>, Promise<C.Message[]>>>,
  Assert<Equal<Parameters<typeof api.subscribeToDmMessages>[0], C.ConversationId>>,
  Assert<Equal<Parameters<typeof api.editDmMessage>[0], C.MessageId>>,
  Assert<Equal<Fits<C.MessageId, C.ConversationId>, false>>,
  Assert<Equal<Fits<C.Message, PostRow>, false>>,
  Assert<Checked<[C.Message, C.Conversation, C.Counts, C.Peer, Entries, Awaited<ReturnType<typeof api.startConversationWithMessage>>]>>
]
