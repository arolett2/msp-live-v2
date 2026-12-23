import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Flight, Movement } from '@msp-live/model'
import type { Scenario, TrueMovement, Truth, TruthFact } from '@msp-live/source-kit'
import { createTruthChecker, movementProblems } from '../../tests/harness/truth.ts'

// Invented truths. Times are in seconds after the start.
const ID = 'icao:abc123'
const fact = <T>(value: T, more: Partial<TruthFact<T>> = {}): TruthFact<T> => ({ value, since: 0, ...more })
type Facts = Partial<Pick<Truth, 'role' | 'phase' | 'takeoff' | 'runway' | 'goAround' | 'liftedOffHere' | 'landedHere'>>
const scenario = (at: (seconds: number) => Facts | undefined): Scenario => ({
  name: 'arrival', seed: 1, startMs: 0, receivers: [], batch: () => ({}), truths: () => [], movements: () => [], trueTime: (t) => t,
  truthFor(aircraftId, t) {
    const facts = aircraftId === ID ? at(t / 1000) : undefined
    return facts && {
      t, aircraftId, agent: '1', kind: 'jet', lat: 0, lon: 0, heightFt: 0, onGround: false, trackDeg: 0, headingDeg: 0, groundSpeedKt: 0, verticalRateFpm: 0,
      role: fact('arriving'), phase: fact('descending'), takeoff: fact('none'), runway: fact('any'),
      goAround: fact(false), liftedOffHere: fact(false), landedHere: fact(false), ...facts,
    }
  },
})

interface Said { role?: string; phase?: string; takeoff?: string; runway?: [name: string, relation: string]; landedHere?: boolean; id?: string }
const flight = (seconds: number, { role = 'arriving', phase = 'descending', takeoff, runway, landedHere = false, id = ID }: Said = {}): Flight => {
  const known = { basis: 'observed', source: 'engine', asOf: 0 }
  return {
    aircraftId: id, position: { observedAt: seconds * 1000 }, role: { value: role, ...known }, phase: { value: phase, ...known },
    ...(takeoff && { takeoff: { phase: takeoff, why: '' } }), goAround: false, liftedOffHere: false, landedHere,
    runway: runway ? { state: 'known', value: { name: runway[0], relation: runway[1] }, ...known } : { state: 'unknown', reason: 'pending' },
  } as unknown as Flight
}
// What is wrong with the last of these reports.
const last = (facts: (seconds: number) => Facts | undefined, ...reports: [seconds: number, said?: Said][]): string[] => {
  const checker = createTruthChecker(scenario(facts))
  return reports.map(([seconds, said]) => checker.check(flight(seconds, said))).at(-1)!
}
// A report every 5 s until then, so that neither the first 15 s nor a gap excuses the last one.
const before = (seconds: number): [number][] => Array.from({ length: Math.ceil(seconds / 5) }, (_, at) => [at * 5])

test('nothing is judged in the first 15 s, nor for 15 s after a gap of over 20 s; one report counts once', () => {
  const checker = createTruthChecker(scenario(() => ({})))
  const wrong = { role: 'passing' }
  const seen: [number, number][] = [[0, 0], [15, 0], [15.5, 1], [35.5, 1], [55.6, 0], [70.6, 0], [71, 1]]
  for (const [seconds, problems] of seen) assert.equal(checker.check(flight(seconds, wrong)).length, problems, `at ${seconds} s`)
  assert.deepEqual([checker.judged, checker.skipped], [3, 4])
  assert.deepEqual(checker.check(flight(71, { role: 'ground' })), [], 'the same report again')
  assert.deepEqual([checker.judged, checker.skipped], [3, 4])
  assert.match(checker.check(flight(70))[0]!, /went back 1000 ms/)
  assert.deepEqual(last(() => ({}), ...before(17), [17]), [])
  assert.equal(last(() => ({}), [0, { id: 'icao:ffffff' }], [16, { id: 'icao:ffffff' }]).length, 1, 'an aircraft that is not there')
})

test('the value, the one before for 15 s, and what `also` lists are right; nothing else', () => {
  const landed = (): Facts => ({ role: fact('ground', { since: 20_000, was: 'arriving' }), landedHere: fact(true, { since: 20_000, was: false }) })
  assert.deepEqual(last(landed, ...before(35), [35]), [])
  assert.deepEqual(last(landed, ...before(35.5), [35.5]).map((line) => line.split(': ')[1]), ['role is arriving, should be ground', 'landedHere is false, should be true'])
  assert.deepEqual(last(landed, ...before(30), [30, { role: 'ground', landedHere: true }]), [])
  assert.equal(last(landed, ...before(30), [30, { role: 'passing' }]).length, 1)
  assert.deepEqual(last(() => ({ role: fact('airborne', { also: ['ground'] }) }), ...before(50), [50, { role: 'ground' }]), [])
})

test('phase may be uncertain just after a change, and only then', () => {
  const facts = (): Facts => ({ phase: fact('level', { since: 20_000, was: 'climbing' }) })
  assert.deepEqual(last(facts, ...before(30), [30, { phase: 'uncertain' }]), [])
  assert.equal(last(facts, ...before(36), [36, { phase: 'uncertain' }]).length, 1)
  assert.equal(last(facts, ...before(30), [30, { phase: 'descending' }]).length, 1)
})

test('a role of airborne is any role in the air', () => {
  const judge = (role: string): number => last(() => ({ role: fact('airborne') }), ...before(40), [40, { role }]).length
  assert.deepEqual(['arriving', 'departing', 'passing', 'ground', 'vehicle'].map(judge), [0, 0, 0, 1, 1])
})

test('a runway must be named, not guessed; none must be unknown; any is not judged', () => {
  const judge = (value: string, seconds: number, ...runway: [string, string] | []): number =>
    last(() => ({ runway: fact(value, { since: 20_000 }) }), ...before(seconds), [seconds, runway.length ? { runway } : {}]).length
  assert.equal(judge('09', 40, '09', 'aligned'), 0)
  assert.equal(judge('09', 40, '09', 'likely'), 1)
  assert.equal(judge('09', 40, '27', 'on'), 1)
  assert.equal(judge('09', 40), 1)
  assert.equal(judge('09', 30), 0, 'unknown is right just after the change')
  assert.equal(judge('none', 40), 0)
  assert.equal(judge('none', 40, '09', 'likely'), 1)
  assert.equal(judge('any', 40, '09', 'likely'), 0)
})

test('climb stands for airborne only when the roll was not seen', () => {
  const facts = (seconds: number): Facts => ({ takeoff: seconds < 20 ? fact('lineup') : seconds < 40 ? fact('roll', { since: 20_000 }) : fact('airborne', { since: 40_000 }) })
  const climb = { takeoff: 'climb' }
  assert.equal(last(facts, ...before(30), [30, { takeoff: 'roll' }], [50, climb]).length, 1)
  assert.deepEqual(last(facts, ...before(30), [30], [51], [67, climb]), [], 'a gap of over 20 s after the roll')
  assert.deepEqual(last(facts, [41], [57, climb]), [], 'never heard on the roll')
  assert.deepEqual(last(facts, [41], [57, { takeoff: 'airborne' }]), [])
  assert.equal(last(facts, [41], [57]).length, 1, 'no takeoff at all counts as none')
})

const truth = (seconds: number, more: Partial<TrueMovement> = {}): TrueMovement =>
  ({ aircraftId: ID, agent: '1', direction: 'arrival', wheelsAt: seconds * 1000, runway: '09', callsign: 'TST1', record: 'movement', ...more })
const movement = (seconds: number, more: Partial<Movement> = {}): Movement => ({
  id: `m${seconds}`, aircraftId: ID, direction: 'arrival', partial: false, t: seconds * 1000, notBefore: seconds * 1000 - 1000, since: 0, end: 0,
  callsign: 'TST1', aliases: [], runway: '09', simulated: false, ...more,
})

test('each true movement is found exactly once, and no other', () => {
  const lines = (found: Movement[], expected: TrueMovement[]): number => movementProblems(found, expected).length
  assert.equal(lines([movement(101), movement(502)], [truth(100), truth(500)]), 0)
  assert.equal(lines([movement(99.5)], [truth(100)]), 0)
  assert.equal(lines([movement(115)], [truth(100)]), 0)
  assert.equal(lines([movement(99.4)], [truth(100)]), 1)
  assert.equal(lines([movement(115.1)], [truth(100)]), 1)
  assert.match(movementProblems([movement(502)], [truth(100), truth(500)]).join('|'), /^[^|]*at 100000: missing$/, 'only the first is missing')
  assert.equal(lines([movement(101), movement(102)], [truth(100)]), 1)
  assert.equal(lines([movement(101, { runway: '27' })], [truth(100)]), 1)
  assert.equal(lines([movement(101, { callsign: 'TST2' })], [truth(100)]), 1)
  assert.equal(lines([movement(101, { notBefore: 101_000 })], [truth(100)]), 1)
  assert.equal(lines([movement(101, { direction: 'departure' })], [truth(100)]), 2, 'one missing, one extra')
  assert.equal(lines([], [truth(100, { record: 'nothing' })]), 0)
  assert.equal(lines([movement(101)], [truth(100, { record: 'nothing' })]), 1)
  const partial = truth(100, { record: 'partial' })
  const { runway: _, ...clip } = movement(85, { partial: true })
  assert.equal(lines([clip], [partial]), 0, 'its time is that of one side of the gap, and it has no runway')
  // The gap is around the wheels, so either side of it is near them, and a runway would be a guess.
  const at = (seconds: number): Movement => ({ ...clip, t: seconds * 1000 })
  assert.deepEqual([at(40), at(160), at(39.9), at(160.1), at(9100)].map((found) => lines([found], [partial])), [0, 0, 1, 1, 1])
  assert.match(movementProblems([movement(85, { partial: true })], [partial])[0]!, /names runway 09/)
  assert.equal(lines([movement(101)], [partial]), 2)
  assert.equal(lines([], [partial]), 1)
})
