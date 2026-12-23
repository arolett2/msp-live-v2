// Sends live changes to every open stream. Works with sinks, so tests need no socket.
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
export const createStreamHub = (options: { clock: Clock; epoch: string; envelope(): Envelope; content(): LiveContent; onViewers(open: number): void }): StreamHub => {
  const { clock, epoch, envelope, content, onViewers } = options
  const streams = new Set<{ sink: StreamSink }>()
  let seq = 0, closed = false, cancelBeat = (): void => {}

  function broadcast(message: () => StreamMessage): void {
    if (closed) return
    seq++
    cancelBeat()
    cancelBeat = clock.setTimer(heartbeat, STREAM.heartbeatMs)
    if (streams.size === 0) return
    const text = encodeEvent(message()), before = streams.size
    // A copy: a stream opened by one of these calls has this message in its snapshot already.
    for (const stream of [...streams]) {
      if (!streams.has(stream)) continue
      if (stream.sink.behindBytes() < STREAM.maxBehindBytes) stream.sink.send(text)
      else { streams.delete(stream); stream.sink.close() }
    }
    // Last, so that whatever it sets off cannot send a newer message before everyone has this one.
    if (streams.size !== before) onViewers(streams.size)
  }
  function heartbeat(): void {
    const { positions, sources } = content().state
    broadcast(() => ({ type: 'heartbeat', ...envelope(), epoch, seq, positions, sources }))
  }

  cancelBeat = clock.setTimer(heartbeat, STREAM.heartbeatMs)
  return {
    open(sink) {
      if (closed) { sink.close(); return () => {} }
      const { flights, state } = content(), stream = { sink }
      sink.send(encodeEvent({ type: 'snapshot', ...envelope(), ...state, epoch, seq, flights: [...flights.values()] }))
      streams.add(stream)
      onViewers(streams.size)
      return () => { if (streams.delete(stream)) onViewers(streams.size) }
    },
    publish({ upsert, remove, state }) { broadcast(() => ({ type: 'delta', ...envelope(), epoch, seq, upsert, remove, ...state })) },
    viewers: () => streams.size,
    seq: () => seq,
    close() {
      if (closed) return
      closed = true
      cancelBeat()
      const ended = [...streams]
      streams.clear()                  // first: a sink that ends its stream while it is closed finds it gone
      for (const { sink } of ended) sink.close()
      if (ended.length > 0) onViewers(0)
    },
  }
}

// 'event: message', 'id: <epoch>.<seq>' and one 'data:' line. JSON has no line ends of its own, so one line is enough.
export const encodeEvent = (message: StreamMessage): string => `event: message\nid: ${message.epoch}.${message.seq}\ndata: ${JSON.stringify(message)}\n\n`

// Reads what encodeEvent wrote. `rest` is the beginning of an event whose end has not arrived; put it before the next text.
export const decodeEvents = (text: string): { messages: StreamMessage[]; rest: string } => {
  const events = text.split('\n\n'), rest = events.pop()!
  return { messages: events.map((event) => JSON.parse(event.slice(event.indexOf('\ndata: ') + 7)) as StreamMessage), rest }
}
