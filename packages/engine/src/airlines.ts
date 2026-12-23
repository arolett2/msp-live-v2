// Radio callsigns and ticket codes. Ports CODES and parseCallsign in js/board.js.
import { notBuilt } from '@msp-live/model'

export interface AirlineFlight { prefix: string; flightNumber: number; codes: string[] } // EDV5198: 'EDV', 5198, ['DL']
// Undefined for anything but a known airline prefix and a number; leading zeros are dropped.
export const parseCallsign = (callsign: string | undefined): AirlineFlight | undefined => notBuilt('parseCallsign')
