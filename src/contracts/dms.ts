import type { ConversationId, MessageId } from './realtime-signals'
export type { ConversationId, MessageId }
export type MessageRow = {
  id: MessageId, conversation_id: ConversationId, sender_id: string,
  sequence: number, created: string, edited: string
} & (
  | { deleted: false, text: string, deleted_at?: never }
  | { deleted: true, deleted_at: string, text?: never }
)
export type Message = MessageRow & { sender_uid: string, timestamp: string }
export type MessageReply = { message: MessageRow }
export type TextBody = { text: string }
export type StartBody = TextBody & { recipient_ids: string[], title: string }
export type StartReply = Partial<MessageReply> & {
  conversation_id?: ConversationId, conversation?: { id: ConversationId }, id?: ConversationId
}
export type ThreadReply = { items: MessageRow[], has_more: boolean }
export type Thread = { items: Message[], hasMore: boolean }
export type ConversationRow = {
  id: ConversationId, participants: string[], last_message: string, last_message_at: string, peer_missing: boolean
}
export type Conversation = ConversationRow & { lastTimestamp: string, lastMessage: string }
export type CountsReply = {
  total_unread_messages: number, unread_conversations: number, unread_topics: number, unread_notifications: number
}
export type Counts = { total: number, topics: number, notifications: number, conversations: Record<never, never> }
export type PeerReply = {
  id: string, nickname?: string, avatar?: string, avatar_url?: string, status?: string, deleted?: boolean
}
export type Peer = Omit<Required<PeerReply>, 'id'> & { uid: string }
export type OnError = (error: unknown) => void
export type Receive<T> = (value: T | null) => void
