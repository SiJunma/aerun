import type { Hook, Unsubscribe } from './shared-poll'
import type { UnsubscribeFunc } from 'pocketbase'

declare const domain: unique symbol
export type ConversationId = string & { readonly [domain]: 'conversation' }
export type MessageId = string & { readonly [domain]: 'message' }
export type KeepaliveFrame = { record: { topic: 'presence.heartbeat-keepalive' } }
type Target =
  | { topic: 'dm.post' | 'dm.read', entity_id: ConversationId }
  | { topic: 'notification.new' | 'notification.update' | 'forum.category' | 'topic.read'
      | 'moderation.update' | 'presence.update', entity_id: string & { readonly [domain]?: never } }
export type SignalRecord = Target & {
  audience_id: string, at: string, id: string, collectionId: string, collectionName: 'realtime_signals'
}
export type SignalFrame = { action: 'create' | 'update' | 'delete', record: SignalRecord }
export type CollectionFrame = KeepaliveFrame | SignalFrame
export type TopicFrame = {
  topic: 'topic.post' | 'topic.queue' | 'topic.reaction' | 'topic.reputation'
  entity_id: string
}
export type OnSignal = (topic: Target['topic'], id: Target['entity_id']) => void
export type OnTopic = (topic: TopicFrame['topic'], id: string) => void
export type State = (connected: boolean) => void
export type Member = { onEvent: OnSignal | null, onDead: Unsubscribe | null, onStateChange: State | null | undefined }
export type Listener = { onEvent: OnTopic, onStateChange: State | undefined }
export type Reader = { add: (listener: Listener) => Unsubscribe }
export type Refresh = (matches: (...args: Parameters<OnSignal>) => boolean) => Hook
export type TopicRefresh = (topicId: string, matches: (kind: TopicFrame['topic']) => boolean) => Hook
export type Leave = UnsubscribeFunc | null
