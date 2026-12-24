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
| 9 | Section 7: each identity field keeps the newest value | A source that repeats a value it already gave has no news. Its value counts again when the source of the present one has not said so for 60 s | Read literally, a type two feeds disagree about changes with every answer: the flicker of C-08 | In `merge.ts` |
| 10 | Section 7: a partial source "never decides for another source's aircraft" | An aircraft is its own once no source that is down now reported it within a minute of the partial source's last report. A stream is treated the same way | The spec does not say whose an aircraft is that both had. A minute is the spec's own measure: "carried it in the past minute" | In `merge.ts` |
| 11 | Section 7: held for at most 10 minutes "when only partial sources are working" | Also when only a stream works | A stream does not list everything either. Otherwise an aircraft whose source was switched off could be held for ever | In `merge.ts` |
| 12 | Section 7: every *active* source that carried it must agree that it is gone | A source that is failing is not asked; one that works and has it is | MRG-6 allows 35 s of good answers without the aircraft, whatever another source is doing | In `merge.ts` |
| 13 | Section 6: Retry-After is obeyed | It is a minimum: a short one is lengthened to the usual rhythm (decision 63) | A refusing source was asked more often than a healthy one | In `scheduler.ts` |
| 14 | Section 6 names no daily limit for adsb-lol | 500 requests a day, so the standby lasts about 17 minutes a day at one poll every 2 s; after that aircraft are held until adsb.fi returns | The old notes record that adsb.lol publishes this quota for use without a key, and we do not go over a free service's limit on purpose | In `sources/adsb-lol/index.ts`; one number to change |
| 15 | The engine's interface has no way to ask for a runway it only guesses | `Engine.runwayToward` | P-B08 was lost for aircraft that only the listing calls arriving (decision 70) | In `contracts.ts` |
| 16 | `PARITY.md` had no row on whom a guessed runway is shown for | P-B21, proved on the page in step 5, so there are now 162 rows | The rule exists in the old app and was nowhere written down | In `PARITY.md`; the assertion is still to be written |
| 17 | C-43 and section 7 do not say what a touch-and-go leaves behind | The runway is forgotten at the lift-off; `landedHere` stays true until it comes back to land (C-57, decision 72) | ENG-2's truth relies on this reading of `landedHere` | In `engine.ts` |
| 18 | Section 7: "if no source is working, the countdown pauses" | This holds after a restart too, and for what only the engine remembers | An aircraft vanished while everything was down | In `picture.ts` |
| 19 | Section 7: "a schedule older than 15 minutes is not used" | For a stream this is judged for each row | Section 6: missing from a stream's batch means nothing, so it cannot make a row fresh | In `claims.ts` and `resolve.ts` |
| 20 | RES-2: two aircraft with one callsign give reason `ambiguous` | Only when the listing has that flight; else `not-found` | Decision 77 | In `schedule.ts` |
| 21 | Section 6: a route is looked up only for a callsign of 2 to 8 letters and digits. What is shown for others is not said | `not-found` | Decision 78 | In `route-book.ts` |
| 22 | Section 7: "a report over 60 s old counts as absent"; the countdown "starts at the first good update that lacks the aircraft" | An aircraft also begins its 30 s when its source has not answered for 60 s without having failed | The two sentences do not say what holds while nobody asks (decision 92) | In `merge.ts` |
| 23 | Section 8 limits the size of requests and how far a stream may fall behind | Also the connections, the requests waiting on one, and the time a reply may stand still | An ordinary reply that is not taken had no limit (C-70, decision 90) | In `http.ts` |
| 24 | API-4: "no path, secret or provider address in any reply or log" | In the log a plugin's or provider's words stay, with those three taken out of them. Replies hold none of the words | API-4's test reads the sentence so (decision 91) | In `scheduler.ts` |
| 25 | Section 8: a simulated history "never touches live traffic" | It is made in steps, so that streams and polls go on. The first request for a rush takes several seconds | Decision 86 | In `simulated-history.ts` |
| 26 | Section 9: "an unreadable file is skipped with a warning" | A damaged one is. One that the disk does not give now is tried again, and one from the future is left alone | C-68, C-69, decision 93 | In `history.ts` |
| 27 | Nothing about how far `/dev/clock` and `/dev/outage` may reach | One day at most | Decision 87 | In `api.ts` |
| 28 | PUB-1: "Nothing found" apart from three allowed names | Seven invented values are allowed as well, each in one test file | Those tests check that such values are refused or removed (decision 95) | In `PUB-1.test.ts` |
| 29 | P-G10: a clip starts 90 s before a landing, 33 s before a take-off | If the aircraft is not in the recording at that moment, the clip starts at the first frame that has it, and its timeline does too | Movements have the times of single reports, but there is a frame only every 5 or 10 s. Such a clip jumped to the landing or was refused | In `controller.ts` |
| 30 | HIS-3, HIS-4: movements are recorded as they are confirmed | They are listed and counted once a frame has reached them, at most 10 s later | A flight was listed that could not be played yet | In `history.ts` |
| 31 | Nothing about a computer or phone that sleeps | The pages compare the browser's time with the computer's date; if the date moved on by over 1 s more, that time counts as passed. The next message of the server corrects it, if need be by setting the page's time back | On some devices the browser's time stands still in sleep, and old positions were shown as live, seconds old. Section 7: "nothing rather than old positions" | In `state/clock.ts` |
| 32 | Nothing about the time until a replay opens | The quiet chip says "Preparing the replay…" until it does | The first rush takes the server 5 s or more to make, and nothing on the page showed that the click had worked | In `status.ts` |
| 33 | P-G18: simulated replays are "always badged" | Also while there is no frame, in loading or in a gap: then it counts as simulated if any frame of the recording is | A real recording with a made-up part may be badged for a moment. The other way round would be worse | In `controller.ts` |
| 34 | Nothing about how far ahead a report may be on the ground map | 2 s; the old app allowed 5 s | Clocks are corrected in the server now, so 2 s are enough | In `ground/rules.ts` |
| 35 | RPL-1 names no limit for making a rush | Its test waits for the server in real time, not in held time | Held time does not wait for the server's work | In the test |
| 36 | Section 7 defines a provider's clock offset by `receivedAt` | For a reply that the plugin kept for a while it is measured at `readAt`, when the reply was read (decision 61) | The waiting time of a copy is not a wrong clock | In `provider-clock.ts` |
| 37 | Section 7: a source that was quiet must give good reports for 10 s before it wins an aircraft back | After a silence of 5 to 60 s it returns at once; the 10 s begin again only after 60 s (decision 51) | The sentence does not say how long a silence counts | In `merge.ts` |
| 38 | RES-3, RES-4: what the details say of an aircraft without a listing row | No line about the listing at all. The absence of a source is not mentioned either | The old panel did so, and the tests read it so | In `details.ts` |
| 39 | VIEW-12: controls have names and say their state | The name of a list row is callsign, type and height, as in the old app. Its group is the description, not the name | The test fixes the old name; without the group a blind user could not tell arriving from departing (C-115) | In `ui/list.ts` |
| 40 | VIEW-2: an icon points where the aircraft points | At take-off and landing speed the nose may be raised by up to 8 degrees, seen from the side | Section 7 has it on its main wheels then | In the test |
| 41 | VIEW-4: the banner says when the next attempt is | An attempt due within 250 ms counts as made | The server may be that much ahead of the page | In the test |
| 42 | VIEW-13, VIEW-16, VIS-1 name no window size | The list folds away beside open details in a window lower than 760 px, so tests that need both use a higher one | P-E15 | In the tests |
| 43 | VIEW-10, VIEW-14: tests hold the page's clock | They wait in real time for the glide after a wheel turn or drag (decision 115) | Cesium times it by the real clock | In the tests |
| 44 | P-A06: a notice of bad rows for 15 s | Counted from the reply that had them; a newer one replaces it | The old page kept it by itself, now it comes from the server | In `scheduler.ts` |
| 45 | P-B12: matching as in the old app, where a departure listed as departed is never matched on the ground | It is, when nothing else fits (C-116) | "Departed" is written at pushback, so taxiing aircraft had no gate or route | In `schedule.ts`; RES-3 |
| 46 | P-D08: the picture's middle sits in the free area. The old app moved it sideways only | It also moves up or down to the middle between the top bar and the credits: 9 px lower than in the old app, and a little more when a chip or the time bar takes space | What is centred would lie under the bar and its chips | In `ui/layout.ts`; VIEW-11 |
| 47 | PERF-1 does not name the map or the screen's density | Both apps use the old page's map settings and density 2, with one local picture for every tile | Equal work for both. So the public map with its drawn runways is not what is measured | In `tools/perf.ts` |
| 48 | P-H20: "no trails or stems" while a camera runs | The Tour's time-lapse shows the trails of its replay, and says so while their switch is on | The old app does so, though the row does not say it. An hour in 20 s without trails is a few jumping dots | In `trails.ts`, `tour.ts`; the row in PARITY.md names the exception |
| 49 | P-H12: a replay is given up when 15 s have passed and it is 20 s past the take-off | Also when 15 s have passed and the recording is at its end | Its clock stands still there, so the camera waited for ever | In `subject-camera.ts` |
| 50 | C-04: every camera puts back what was there | Not whether the HUD is hidden: that stays as the viewer last set it | `U`, "Hide HUD" and `Esc` work on it during cameras (P-F08, P-E21); no camera touches it | In `studio.ts` |
| 51 | P-H18: any wheel ends the Tour; the other two end by a wheel on the map | The whole turn does nothing else, up to a pause of 200 ms, and a wheel on the map does not stop the way back | One turn is many events, and the second one stopped the way back (C-04) | In `ending.ts` |
| 52 | P-H14: seven beats in about two minutes | Counted in time that was seen. A hidden tab takes at most 2 s from the Tour | On return, all beats that were due flashed by | In `run-tour.ts` |
| 53 | The old Tour says "Two terminals" and has the app's name in its opening title | The number of gates; no app name there | The pack does not count terminals (C-28). The title fits on one line | In `tour.ts` |
| 54 | The old lower third stands 22 px from the edge when there is no letterbox | 48 px | "Hide HUD" covered its corner | In `style.css` |
| 55 | P-H08: why an asked-for aircraft cannot be filmed. The old app said "not taking off from MSP" | "not taking off from here" | C-28; CAM-3 only asks that no airport is named | In `takeoff.ts` |
| 56 | CAM-1 gives no figure for "no jump" | A step may be 35% off for two frames in a row, and at most 1.1 m too far in one | The limits of the old test and of MOT-3 | In the test |
| 57 | CAM-2: the position is marked as estimated until reports are back | The mark may go up to 250 ms early | The held server runs ahead of the page in steps of that size | In the test |
| 58 | The build ends with a local repository without a remote (section 13) | The owner had it published on GitHub before PERF-1 had run | The owner's decision | Done |
| 59 | P-C05: the icon fades from 40 to 26 px while the model is drawn from 22 px | One or the other, never both (C-140) | The owner saw both at once | Done |
| 60 | Section 6: 33 bundled models, one of them for all ground vehicles | 34: emergency vehicles have their own (C-141, decision 126) | The owner asked for better vehicles | Done |
| 61 | Section 6 and MDL-3: a bundled model has at most 10,000 triangles, and `farFile` goes by distance alone | A bundled model may have 40,000 if its `farFile` has at most 10,000; the detailed one is drawn only from 250 px on (C-142) | The owner asked for realistic models. Smaller than that the two look alike | Done |
| 62 | CAM-7: a click or the wheel leaves Arrival and Takeoff Cam | They look around instead; CAM-9 is new (C-143) | The owner asked to move round the aircraft without leaving | Done |

## Considered and not changed

- **History spacing.** "At most one frame every 5 s" is kept strictly, so frames are 6 s apart with updates every 2 s. The
  old app allowed 4 s.
- **Height for the runway rules.** The design used pressure altitude. The old rule, geometric height first, stays.
