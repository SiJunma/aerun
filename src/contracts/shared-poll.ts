export type Unsubscribe = () => void
export type Subscription<T> = (callback: (value: T) => void) => Unsubscribe
export type Transport = 'idle' | 'connecting' | 'polling' | 'realtime'
export type Hook = (reload: () => void, down: () => void, state: (connected: boolean) => void) => Unsubscribe
// No callback before the first settlement. A rejection delivers the initial
// value (null by default) or the last success, together with the thrown value.
export type Subscriber<T> = (value: T | null, error: unknown) => void
export type Poll<T> = {
  subscribe: (callback: Subscriber<T>) => Unsubscribe
  refresh: () => void
  getValue: () => T | null
  isLoading: () => boolean
  getTransport: () => Transport
  onTransportChange: (callback: (state: Transport) => void) => Unsubscribe
  stopIfIdle: Unsubscribe
}
