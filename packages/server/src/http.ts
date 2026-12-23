// The only file that opens a port. Size limits, compression and ETags; everything else is api.ts.
import { notBuilt } from '@msp-live/model'
import type { Handle } from './api.ts'

export interface Listening { port: number; url: string; close(): Promise<void> } // close() ends open streams too
export const listen = (handle: Handle, options: { port: number; bind: string }): Promise<Listening> => notBuilt('listen')
