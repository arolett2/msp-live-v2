// Every acceptance test: the step it falls due, and the command that runs it. The descriptions are in SPEC.md section 12
// and are not repeated here; tools/verify.ts fails when the two lists of IDs differ. Parity rows are read from
// spec/PARITY.md, which is already a table.

export type Command = 'verify' | 'verify:private' | 'verify:perf' | 'verify:install'
export interface TestEntry {
  id: string
  step: number
  command: Command
  browser: boolean                     // needs Chromium
}

const group = (step: number, command: Command, browser: boolean, ...ids: string[]): TestEntry[] =>
  ids.map((id) => ({ id, step, command, browser }))

export const TESTS: TestEntry[] = [
  ...group(0, 'verify', false, 'PUB-3', 'PUB-6'),
  ...group(1, 'verify', false, 'SRC-1', 'SRC-2', 'SRC-3', 'SRC-4', 'SRC-5', 'SRC-7'),
  ...group(2, 'verify', false, 'MRG-1', 'MRG-2', 'MRG-3', 'MRG-4', 'MRG-5', 'MRG-6'),
  ...group(3, 'verify', false, 'ENG-1', 'ENG-2', 'ENG-3', 'ENG-4', 'ENG-7', 'RES-1', 'RES-2', 'RES-3', 'RES-4', 'RES-5', 'RES-6', 'HIS-2', 'HIS-3', 'HIS-4'),
  ...group(3, 'verify:private', false, 'ENG-1P', 'ENG-5P', 'ENG-6P'),
  ...group(4, 'verify', false, 'SRC-6', 'API-1', 'API-2', 'API-3', 'API-4', 'API-5', 'API-6', 'API-7', 'HIS-1', 'HIS-5', 'HIS-6'),
  ...group(5, 'verify', true, 'VIEW-1', 'VIEW-2', 'VIEW-3', 'VIEW-4', 'VIEW-5', 'VIEW-6', 'VIEW-7', 'VIEW-8', 'VIEW-9', 'VIEW-10', 'VIEW-11',
    'VIEW-12', 'VIEW-13', 'VIEW-14', 'VIEW-15', 'VIEW-16', 'VIEW-18', 'MDL-1', 'MDL-2', 'MDL-5', 'VIS-1'),
  ...group(5, 'verify', false, 'MDL-3', 'MOT-1', 'MOT-2', 'MOT-3'),
  ...group(5, 'verify:perf', true, 'MDL-4'),
  ...group(6, 'verify', true, 'GND-1', 'GND-2', 'GND-3', 'RPL-1', 'COM-1', 'VIEW-17'),
  ...group(7, 'verify', true, 'CAM-1', 'CAM-2', 'CAM-3', 'CAM-4', 'CAM-5', 'CAM-6', 'CAM-7', 'CAM-8'),
  ...group(8, 'verify:private', true, 'PAR-1P', 'PAR-2P', 'PAR-3P'),
  ...group(8, 'verify:perf', true, 'PERF-1'),
  ...group(9, 'verify', false, 'PUB-1', 'PUB-2'),
  ...group(9, 'verify', true, 'PUB-5'),
  ...group(9, 'verify:install', true, 'PUB-4'),
]

// A parity row falls due with its test. These come later, because the test is a server test and the row is something
// the page shows.
export const ROW_STEPS: Record<string, number> = {
  'P-A07': 5, 'P-A08': 5, 'P-E18': 5, 'P-B19': 7,
  'P-I07': 6, 'P-G08': 6, 'P-G12': 6, 'P-G13': 6,
}

// Tests with no deliberate fault in tests/mutants/: private ones, and these.
export const NO_MUTANT = ['PUB-4', 'MDL-4']
