type Target = 'user' | 'topic' | 'category'
type ServerFields = { id?: never, user_id?: never, created?: never }
export type BlockArgs = ServerFields & { targetType: Target, targetId: string, reason?: string }
type Block = { target_type: Target, target_id: string, reason: string }
export type BlockBody = Block & ServerFields
export type BlockResult = { item: Block & { id: string, created: string }, request_id: string }
