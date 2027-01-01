export type Sender = {
  kind: 'account', user_id: string, display_name: string, avatar_url: string | null,
  character_id: null, deleted?: true
}
// Only the fields used for topic matching and navigation are projected here.
export type Payload = { topic_id?: string, post_id?: string, author_nickname?: string }
export type NotificationRow = {
  id: string, recipient_id: string, type: string, title: string, created: string,
  read: boolean, archived: boolean, payload: Payload | null, sender: Sender | null
}
export type ListReply = { items: NotificationRow[] }
export type Notification = Omit<NotificationRow, 'recipient_id' | 'created' | 'payload'> & {
  recipient_uid: string, created_at: string, payload: Payload
}
export type Receive = (items: Notification[] | null) => void
