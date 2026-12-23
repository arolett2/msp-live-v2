// Sends live changes to every open stream. Works with sinks, so tests need no socket.
import { notBuilt } from '@msp-live/model'
import type { Clock, Envelope, StreamMessage } from '@msp-live/model'
import type { LiveChange, LiveContent } from './live.ts'

export const STREAM = { heartbeatMs: 5_000, maxBehindBytes: 2 * 1024 * 1024 } as const

export interface StreamSink {
  send(text: string): void             // one whole server-sent event
  behindBytes(): number                // accepted by send() and not yet taken by the client
  close(): void                        // called by the hub at most once
}
export interface StreamHub {
  open(sink: StreamSink): () => void   // sends a snapshot at once; the result ends it, and may be called twice
  publish(change: LiveChange): void
  viewers(): number
  seq(): number
  close(): void
}
// seq counts messages sent to everyone: deltas and heartbeats. A snapshot carries the current seq and does not raise it,
// so the next message is always seq + 1 for every client. The heartbeat timer restarts with each message.
export const createStreamHub = (options: { clock: Clock; epoch: string; envelope(): Envelope; content(): LiveContent; onViewers(open: number): void }): StreamHub => notBuilt('createStreamHub')

// 'event: message', 'id: <epoch>.<seq>' and one 'data:' line.
export const encodeEvent = (message: StreamMessage): string => notBuilt('encodeEvent')
export const decodeEvents = (text: string): { messages: StreamMessage[]; rest: string } => notBuilt('decodeEvents')
