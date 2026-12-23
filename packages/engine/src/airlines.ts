// Radio callsigns and ticket codes. Ports CODES and parseCallsign in js/board.js.

// A callsign is an ICAO airline prefix and a number (EDV5198); a listing shows the ticket's number (DL 5198). Regional
// airlines fly under several ticket codes, so a prefix maps to every code it may be sold as.
const CODES: ReadonlyMap<string, string[]> = new Map(Object.entries({
  DAL: ['DL'], EDV: ['DL'], SKW: ['DL', 'UA', 'AA', 'AS'], RPA: ['DL', 'UA', 'AA'], GJS: ['UA'], ASH: ['UA'], UAL: ['UA'],
  AAL: ['AA'], ENY: ['AA'], JIA: ['AA'], PDT: ['AA'], SWA: ['WN'], FFT: ['F9'], SCX: ['SY'], ASA: ['AS'], QXE: ['AS'],
  WJA: ['WS'], ACA: ['AC'], JZA: ['AC'], LYM: ['KG'], AFR: ['AF'], KLM: ['KL'], ICE: ['FI'], OCN: ['4Y'], JBU: ['B6'],
  NKS: ['NK'], AAY: ['G4'], CFG: ['DE'], EIN: ['EI'], AMX: ['AM'], KAL: ['KE'],
}))

export interface AirlineFlight { prefix: string; flightNumber: number; codes: string[] } // EDV5198: 'EDV', 5198, ['DL']
// Undefined for anything but a known airline prefix and a number; leading zeros are dropped.
export const parseCallsign = (callsign: string | undefined): AirlineFlight | undefined => {
  const [, prefix = '', digits = ''] = /^([A-Z]{3})0*(\d{1,4})$/.exec(callsign?.trim() ?? '') ?? []
  const codes = CODES.get(prefix)
  return codes && { prefix, flightNumber: Number(digits), codes }
}

const NAMES: ReadonlyMap<string, string> = new Map(Object.entries({
  DAL: 'Delta Air Lines', SKW: 'SkyWest', EDV: 'Endeavor Air', SCX: 'Sun Country', UAL: 'United', AAL: 'American',
  SWA: 'Southwest', RPA: 'Republic', FDX: 'FedEx', UPS: 'UPS', ASA: 'Alaska', JIA: 'PSA Airlines', ENY: 'Envoy', FFT: 'Frontier',
  NKS: 'Spirit', JBU: 'JetBlue', ACA: 'Air Canada', JZA: 'Jazz', KLM: 'KLM', AFR: 'Air France', ICE: 'Icelandair', GJS: 'GoJet', AAY: 'Allegiant',
}))

// The airline's name for a caption when no route says it: 'Endeavor Air' for EDV5198. Ports the table in js/demo/chase.js.
// A digit must follow the prefix: a private callsign that merely starts with the same letters is no airline's.
export const airlineOf = (callsign: string | undefined): string | undefined =>
  NAMES.get(/^([A-Z]{3})\d/.exec(callsign?.trim() ?? '')?.[1] ?? '')
