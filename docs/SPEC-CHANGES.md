# Changes from the spec

Everything that differs from the specification as the owner reviewed it (revision 3, commit 8e55c01). The owner asked
for decisions to be made during the build and noted here; any row can be vetoed. Faults of the old app that were fixed
are in section 3 of [`SPEC.md`](../SPEC.md), marked "found while building". Choices the spec left open are in
[`DECISIONS.md`](DECISIONS.md).

| # | The spec said | What we do | Why | State |
| --- | --- | --- | --- | --- |
| 1 | `CreateEngine` takes a pack and a checkpoint | It also takes `{ simulated }` | Movements could not be marked as simulated | In `contracts.ts` |
| 2 | Nothing about reloading visuals | `LiveState.visualsVersion`, in development mode only | The page must know when a model file changed | In `contracts.ts` |
| 3 | `/dev/clock` moves the clock and replies with an `Envelope` | It can also hold the clock, and its reply adds `epoch` and `seq`; `clockHeld` appears in a snapshot | Page and server time must move together in browser tests | In `contracts.ts` |
| 4 | Ten-minute history buckets count movements | They can also carry the most aircraft seen | The old timeline draws it | In `contracts.ts` |
| 5 | Layers are given the shown time | They are also given real time | Beacons and fades stopped in a paused replay | In `contracts.ts` |
| 6 | `PARITY.md` had 154 rows | 161: P-A11, P-D12, P-D13, P-E21, P-H20, P-I11, P-I12, and exact numbers in 15 others | Old features nobody had written down, as section 2 asks | In `PARITY.md` |
| 7 | ENG-2: the truth matches "at every report after 15 s" | 15 s of grace after an aircraft's first report, after each true change and after a gap over 20 s | The classifier waits 10 s by design before it changes its mind | In the test harness |
| 8 | ENG-6P: every difference belongs to a row in section 3 | It also excuses up to 1 report in 10,000 at the exact edge of a runway | Rounding of coordinates in the airport pack | In the test |

## Considered and not changed

- **History spacing.** "At most one frame every 5 s" is kept strictly, so frames are 6 s apart with updates every 2 s. The
  old app allowed 4 s.
- **Height for the runway rules.** The design used pressure altitude. The old rule, geometric height first, stays.
