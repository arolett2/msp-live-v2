// Radio callsigns and ticket codes. Ports CODES and parseCallsign in js/board.js.
import { notBuilt } from '@msp-live/model'

export interface AirlineFlight { prefix: string; flightNumber: number; codes: string[] } // EDV5198: 'EDV', 5198, ['DL']
// Undefined for anything but a known airline prefix and a number; leading zeros are dropped.
export const parseCallsign = (callsign: string | undefined): AirlineFlight | undefined => notBuilt('parseCallsign')

// The airline's name for a caption when no route says it: 'Endeavor Air' for EDV5198. Ports the table in js/demo/chase.js.
export const airlineOf = (callsign: string | undefined): string | undefined => notBuilt('airlineOf')
