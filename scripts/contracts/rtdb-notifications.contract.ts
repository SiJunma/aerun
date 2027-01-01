import type { Assert, Checked, Equal } from './economy-assertions'
import type * as C from '../../src/contracts/rtdb-notifications'
import * as api from '../../src/api/rtdb-notifications.js'
import samples from '../../backend/internal/platform/pocketbase/testdata/contracts/notifications.json'
import type { Poll } from '../../src/contracts/shared-poll'

type Quote = typeof samples.quote.reply.items[number]
type Legacy = typeof samples.legacy.reply.items[number]
type Wire = Omit<C.NotificationRow, 'sender'> & {
  sender: (Omit<C.Sender, 'kind'> & { kind: string }) | null
}
export type NotificationChecks = [
  Assert<Equal<keyof Quote, keyof C.NotificationRow>>,
  Assert<Equal<keyof Legacy, keyof C.NotificationRow>>,
  Assert<Quote | Legacy extends Wire ? true : false>,
  Assert<Equal<Legacy['sender'], null>>,
  Assert<Equal<ReturnType<typeof api.notificationsResource>, Poll<C.Notification[]>>>,
  Assert<Equal<ReturnType<typeof api.topicNotificationsResource>, Poll<C.Notification[]>>>,
  Assert<Equal<Parameters<typeof api.subscribeToUserNotifications>[1], C.Receive>>,
  Assert<Equal<Parameters<typeof api.subscribeToTopicNotifications>[2], C.Receive>>,
  Assert<Checked<[C.ListReply, C.Notification, Parameters<C.Receive>]>>
]
