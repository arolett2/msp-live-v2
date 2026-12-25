# Live airport viewer: specification for a clean build

Status: revision 3, 2026-12-23, after two rounds of review by three independent reviewers. Nothing here is built yet.

| File | What it is |
| --- | --- |
| `SPEC.md` | What to build, how it must behave, and how we know it is finished |
| [`spec/contracts.ts`](spec/contracts.ts) | The interfaces, as code that compiles. Where prose and this file differ, this file wins |
| [`spec/contracts.examples.ts`](spec/contracts.examples.ts) | Real awkward cases written in those types |
| [`spec/PARITY.md`](spec/PARITY.md) | Every feature to carry over, one row each, with its numbers and its test |

## 1. Summary

Rebuild the private MSP Live app as **MSP Live v2**, a project with three parts that meet only at written interfaces:

1. **Sources**: small plugins that each fetch one kind of data.
2. **Core**: combines what the sources say into one picture of each flight, and serves it through an API.
3. **Viewer**: the 3D page and the ground map, which know only the API.

An airport becomes a folder of data. Anything with restrictive terms becomes a private plugin outside the public
repository. The build keeps the old app's **features and proven rules, and leaves its faults behind**. Section 3
lists every deliberate difference.

The build runs from start to finish without questions and ends with a **release candidate** for the owner to try.
Making anything public is a separate step that only the owner takes.

## 2. What "the same as the old app" means

"Old app" means the private MSP Live repository at commit d10f0ca. The builder gets its path in the environment
variable `OLD_APP` and never changes it.

When two descriptions disagree, the higher one wins:

1. `spec/contracts.ts`
2. This document, including the changes in section 3
3. `spec/PARITY.md`
4. The old app's code, for anything the first three do not mention

Rule 4 matters. Something the old app does that nobody wrote down here is still wanted, unless it is a fault. The
builder adds a row for it to `PARITY.md` and carries it over.

**A fault is not a feature.** If the builder finds old behaviour that is plainly wrong:

- Fix it when the right behaviour is clear and the fix is small.
- Add it to section 3 with before, after, reason and test, marked "found while building".
- A change to a status rule also needs proof: no accuracy figure on the private recordings may get worse.
- If the right behaviour is a matter of taste, keep the old behaviour and list it in the final report.

## 3. Changed on purpose

The owner can veto any row. A test that compares old and new treats these rows, and no others, as allowed
differences.

### Faults we fix

| ID | Old behaviour | New behaviour | Why | Test |
| --- | --- | --- | --- | --- |
| C-01 | Altitudes are shown uncorrected for the day's air pressure. The old notes measured them 180 to 250 ft high | Below 18,000 ft, corrected with the airport's weather report. If that is missing or over 90 min old, the panel says "pressure altitude" | The number shown was wrong | RES-6 |
| C-02 | An aircraft once seen on the ground stays "on ground" until it exceeds 80 kt, so slow aircraft are miscounted | Two reports in a row that say airborne and at least 500 ft above the field also count as flying | Known mislabel in the old notes | ENG-7 |
| C-03 | Arrival Cam assumes runway 30L when it cannot tell | It does not start without a runway; it offers its other choices | It stated a guess as fact | CAM-8 |
| C-04 | Arrival Cam and the Tour return you to live, losing the replay you were watching. Arrival Cam also drops Follow | Every camera restores the replay time, speed, pause state, selection and Follow. Takeoff Cam already did. A Tour that plays to its end still finishes on the Airport view | Loses the user's place | CAM-7 |
| C-05 | Arrival Cam changes to its rollout shot seconds after the drawn touchdown | It changes at the drawn touchdown. The caption still says "touchdown not observed" until a report confirms it | Looks late | CAM-2 |
| C-06 | On the ground, the 3D page picks the nearest of several possible listing rows and shows its gate. The ground map withholds it | Both pages withhold the gate and city when more than one row is believable | The two pages could disagree, and one could be wrong | RES-2 |
| C-07 | A cancelled or diverted listing row can be matched to an aircraft | Those rows are never matched. The code allows this fault; we have not seen it happen | A cancelled flight's gate is wrong for the aircraft in front of you | RES-3 |
| C-08 | An aircraft whose latest row omits its type or registration loses them on screen | Identity is kept for as long as the aircraft is tracked; an empty field never erases a known one | Models and labels flicker | MRG-5 |
| C-09 | History keeps 24 files, which can reach back more than 24 hours after a gap, and the newest file can exceed the disk cap | Data older than 24 hours is removed, and the cap includes every file | It did not do what it said | HIS-3 |
| C-10 | A `#sel=` link to an aircraft that never appears fails silently after 60 s | A short message says it is not in range | Looks broken | VIEW-9 |
| C-11 | Pressing Esc in the search box during a replay leaves the replay | Esc clears a search being typed first | Surprising loss of place | VIEW-10 |

### Found while building

Faults of the old app that nobody had listed. C-40 to C-43 change a status rule; they are built in step 3, and ENG-6P
excuses exactly these on the recorded morning. C-56 and C-57 change a status too, but that morning has no case of them, so
ENG-6P does not excuse them.

| ID | Old behaviour | New behaviour | Why | Test |
| --- | --- | --- | --- | --- |
| C-40 | An aircraft first heard climbing out low never gets the take-off phase `climb`: its own first report marks it as one that had been flying before | "Seen flying before" means before this report, so `climb` is said | The rule was written and could never apply. After a gap no take-off was shown | ENG-2 `gap-departure`, ENG-6P |
| C-41 | At the first report of the climb the role is "on ground" again, until the classifier has two reports in the air | It stays departing while the take-off phase is `airborne` | The take-off rule already knows. The list flickered at every lift-off | ENG-2 `departure`, `round-trip`, `two-sources`; ENG-6P |
| C-42 | An aircraft counts as lifted off here as soon as its ground flag clears, though it is still rolling | Not while the take-off phase is `roll` | The wheels are on the runway for another 10 to 15 s | ENG-2 `early-airborne-flag`, ENG-6P |
| C-43 | After a touch-and-go it does not count as lifted off here, because it was never below 60 kt on the ground | A lift-off detected here counts | The app had recorded that same lift-off | ENG-2 `touch-and-go`, ENG-6P |
| C-44 | `PORT=abc` or `HISTORY_MAX_MB=abc` silently becomes the default, and `PORT=0` becomes 5400 | Start stops and names the variable; port 0 asks the system for a free one | A typing mistake went unnoticed | API-7; unit test `config.test.ts` |
| C-45 | A client that refuses gzip with `gzip;q=0` gets gzip | The refusal is obeyed | It could not read the reply | Unit test `http.test.ts` |
| C-46 | 4 of the 13 terminal outlines have an empty name | They are called "Unnamed terminal building" | A missing value is never an empty text | Unit test `load-pack.test.ts` |
| C-47 | A runway without a recorded width is 45 m wide, and nothing says so. All four at MSP had that number | The published widths: 61 m for 12R/30L, 46 m for the others | Runways are now drawn at true width | Unit test `load-pack.test.ts` |
| C-48 | Simulated rush: a new departure could start on top of one already waiting | The regular flow starts after the first three have had their turn | Two aircraft in one place | Unit test `scenario.test.ts` |
| C-49 | Simulated rush: a landed aircraft could follow a taxiway back onto a runway and park there | Only stretches of taxiway clear of every runway are used | The same | Unit test `scenario.test.ts` |
| C-50 | A feed's reply without a usable clock is stamped with the server's own time | It is refused as unusable | Its age is unknown, and it looked fresh | Unit test `reading.test.ts` |
| C-51 | Any 200 reply from adsbdb without a route means "unknown callsign", kept for 6 h | Only its words for that, a 404, or a 400, by which it refuses a callsign, do. Anything else is an error, kept for 60 s | "Could not answer" is not "unknown" | SRC-1; unit test `adsbdb.test.ts` |
| C-52 | A Retry-After of `0x10` or `1e3` is read as seconds, a date without a zone as local time, and a date by our clock alone | Only plain seconds and real dates, without a zone as UTC, and also by the provider's own clock | A misread wait means asking too early | SRC-3; unit test `scheduler.test.ts` |
| C-53 | Redirects are followed | They are not; the source shows an error | Each was a request nobody counted | Unit test `scheduler.test.ts` |
| C-54 | A report up to 500 ms older than the last one is accepted | Never an older one | An aircraft could step back | MRG-2; unit test `merge.test.ts` |
| C-55 | The age of a reply is capped at 15 s | No cap | An older cached copy looked fresher than it was | MRG-3; unit test `provider-clock.test.ts` |
| C-56 | An aircraft whose ground flag cleared on a rejected take-off, or flickered at the gate, counts as landed here afterwards | Neither is a flight, so nothing landed | The panel could match it to an arrival it never was | Unit test `engine.test.ts`; ENG-2 `rejected-takeoff` |
| C-57 | The runway it landed on is kept until the aircraft is gone: through its next take-off, and in a circuit through the next landing on another runway | It is forgotten when the aircraft leaves again: at the roll, at a lift-off seen without one, or when it is plainly flying. After a touch-and-go `landedHere` stays true until it comes back to land | It said "landed 30L" while climbing out, and again after landing on 12R | ENG-1; unit test `engine.test.ts`, two landings on different runways |
| C-58 | A departing aircraft that landed here earlier is matched to its arrival row while it rolls | Once it rolls, its landing belongs to the flight before | The gate and city of the wrong flight | Unit test `schedule.test.ts` |
| C-59 | A flight that is on two pages of the listing is held twice | It is one row, the later copy | With C-06, two rows would mean that its gate is withheld | Unit test `schedule.test.ts` |
| C-60 | Low over the threshold, a runway that was only guessed can overrule the route database | Only a runway it was lined up with can | A guess is no proof | RES-5; unit test `resolve.test.ts` |
| C-61 | Any callsign that begins with an airline's three letters gets that airline's name | Only a callsign in the form of a flight number does | "ICEMAN" is not Icelandair | Unit test `schedule.test.ts` |
| C-62 | When the computer's clock is set back, a stored route answer is used for longer than it lasts | Its age counts in either direction, and it is asked for again | An old answer looked current | Unit test `route-book.test.ts` |
| C-63 | An empty `from` or `to` in a request for history is read as the year 1970 | It is refused with 400 | A mistake in a request looked like an empty hour | API-1 |
| C-64 | An empty `?synthetic=` is answered with the real recording | An empty `?simulation=` is refused with 400 | Who asks for made-up traffic must never get real traffic | Unit test `api.test.ts` |
| C-65 | Seeded history: both scenarios number their aircraft from the same start, so a parked jet of the quiet hour goes on as another aircraft in the rush | The aircraft of the quiet hour have ids of their own | A flight could be made of two aircraft | Unit test `history-fill.test.ts` |
| C-66 | `seed-history --hours abc` or `--hours 0` silently makes 4 hours | It is refused, with the option and the value | A typing mistake went unnoticed, as in C-44 | Unit test `history-fill.test.ts` |
| C-67 | `seed-history --force` writes each hour into the folder as it is made, so a run that is stopped leaves a mixture | Everything is made first, then the files are replaced one by one | What was there should survive a run that fails | Read in the code; `history-fill.test.ts` covers which files are replaced, not an interruption |
| C-68 | When the computer's clock was ahead for a while, nothing is recorded until that time is reached. A restart does not help, because the last time is read from the files | Frames from the future are left out when history is loaded | Days without history, and no message | Unit test `history.test.ts` |
| C-69 | An hour file that cannot be read at the start, if only for a moment, is replaced by the next save of that hour | A file the disk does not give is tried again, and not written over meanwhile. One that is damaged is still replaced | Too many open files cost up to an hour of record | Unit test `history.test.ts` |
| C-70 | A client that asks for many files on one connection and reads none has all of them kept in memory for it, without a limit | One reply at a time for each connection; a reply of which nothing is taken for 30 s is given up; at most 100 connections | 200 small requests held over 1 GB. Measured on our own server; the old code has no limit either | Unit test `http.test.ts` |
| C-71 | A replay clears the aircraft before it chooses where to open, so it always counts none moving and opens at the busiest hour | It counts the live aircraft: 30 min back while something arrives or departs | P-G02 says so; the rule could never apply | RPL-1; unit test `replay.test.ts` |
| C-72 | A replay that plays into a gap in the recording keeps the last picture | The sky is empty once the last frame is 60 s old, as after a seek | Aircraft stood still that were long gone | Unit test `replay.test.ts` |
| C-73 | A replay that reaches a piece not yet loaded plays on without data, and a piece that fails is not mentioned | The playhead waits. If the piece fails, it stops and says that this section is unavailable; play tries again | An empty sky looked like no traffic | Unit test `replay.test.ts` |
| C-74 | A server that cannot be reached is reported as "No traffic has been recorded yet" | "Flight history unavailable. Check that the server is running." | The wrong reason | Unit test `offers.test.ts` |
| C-75 | A simulated replay left paused for over 30 min loses its later pieces, because the server has made other traffic since | All its pieces are loaded when it opens | Two made-up worlds in one replay | None: no test waits 30 min |
| C-76 | A drag on the timeline that the browser cancels, as a phone does for a gesture, leaves the playhead held | It goes back to where the replay is | The bar no longer showed the replay's time | None |
| C-77 | On the ground map, the sentence taken from the end of a broadcast has two full stops | One | A slip in the text | Unit test `ground-rules.test.ts` |
| C-78 | The ground map makes all markers and the details anew with every report, so a press that begins before a report and ends after it does nothing, and the focus is lost | They are kept, and only their values change | A browser gives no click on an element that was replaced meanwhile | None of its own; read in the old code |
| C-79 | The ground map labels every report "ADS-B" | "Reported" | A position may come from multilateration or radar | None of its own |
| C-80 | In the flight search, a ticket number typed with a space is not found when the airline's code has a digit: "F9 123" | It is, like "DL 5511" | P-G09 | Unit test `flight-search.test.ts` |
| C-81 | An airline and a time, "DAL 10:40", are joined to one word and find nothing | A number followed by a colon stays a word of its own | All words must match, and both did | Unit test `flight-search.test.ts` |
| C-82 | Typing in the flight search while the list is still being read, or after that failed, says "No flights in the available recording." | "Reading flight history…" or "Flight history unavailable…" stays | It is not known yet | None; read in the old code |
| C-83 | A flight link opened while another clip is loading is ignored | The newest link wins | The address named a flight that did not play | None; read in the old code |
| C-84 | The labels of a selected and a hovered aircraft are drawn over each other | The one with the higher claim wins | Labels must not overlap | Unit test `declutter.test.ts`. Read in the old code, not measured |
| C-85 | The camera of Follow is moved before the followed aircraft's new place is known, one frame behind it | A frame does traffic, then motion, then the camera | The aircraft shook against the picture | VIEW-3 |
| C-86 | The shift of the picture's middle gets lost when Cesium copies the camera's lens, so a click can look beside what is drawn | Copies keep it, and picking uses it | A click must hit what is seen there | Unit test `page.test.ts`; VIEW-11 |
| C-87 | The spoken text of the map says that a right-drag tilts | It says that it zooms, which is what it does | P-D05 | None |
| C-88 | The banner is announced anew each second, because it counts down | It is announced once | A screen reader could say nothing else | None; tried by hand |
| C-89 | A `#sel=` link that still waits is wiped from the address after 1 s, and an aircraft that turns up late takes the place of one chosen meanwhile | The address keeps the link while it waits. Choosing another aircraft ends the wait | P-D09 | Unit test `links.test.ts` |
| C-90 | Help opens scrolled to its end | It opens at the top | It is read from the top | None; tried by hand |
| C-91 | In the details, a value beside a long label is cut off, and the wide layout has no way to the credits | Labels wrap, and the credits button is in both layouts | Both are meant to be read | None; tried by hand |
| C-92 | A focused row of the list loses the focus when it moves or its aircraft leaves | The focus stays on the row, or goes to the one now in its place | Moving an element in a page takes its focus away | None of its own; tried in a browser |
| C-93 | Past 12 km an icon fades by its size though no model is drawn there, so nothing is seen through a long lens | It fades only for a model that is really drawn | An aircraft was invisible | VIEW-5; unit test `lod.test.ts` |
| C-94 | Each model makes its own picture of the sky, again for each kilometre flown, and reads it back from the graphics card | Switched off | Each time held up the frame. A model keeps the even light that the old one had until its picture was ready; there its shaded sides then grew darker and a little bluer (up to 27 of 255 on one aircraft at take-off) | VIEW-14 |
| C-95 | Any press on the map puts out the button of the current view, also a click that only selects | It stays lit until the camera really moves | P-D03 | VIEW-10 |
| C-96 | Before fine map tiles are there, a drag throws the map kilometres away: Cesium takes hold of the flat triangles of a coarse tile, deep below the ground | The point that is held is found on the ellipsoid, which is our ground | P-D05. Same Cesium version as the old app; not tried there | VIEW-10 |
| C-97 | The darkening of the picture's edges uses a formula whose result the graphics language leaves open | The same darkening in the defined way | It could differ from one graphics card to another | VIEW-16 checks only that it is on |
| C-98 | Runway edge lights and threshold bars stand as if every runway were 48 m wide | They stand at each runway's own width | C-47 | VIEW-13; unit test `airport-shapes.test.ts` |
| C-99 | Long taxi lines stay in view far beyond 3,200 m, because the distance is measured to a ball round the line | It is measured to the middle of the line | 3,200 m is what the old code sets | VIEW-16 |
| C-100 | Several glow lines share one material, which is destroyed once for each of them | Each line has its own | An error waiting to happen | None |
| C-101 | With pressure altitude only, each late airborne report of 15 m or more begins the touchdown again, so the nose stays up | Only a climb, or flying on where there is no runway, ends it (decision 55) | The ground flag comes late, and pressure altitude can read tens of metres too high | MOT-1; unit test `motion.test.ts` |
| C-102 | When reports come unevenly late, a rollout stops and then leaps | An aircraft is carried on by the longest delay of its last 10 reports, except when taxiing (decision 56) | A report 4.5 s late found it already standing | Unit test `motion.test.ts`: it never stops. The full limit of 35% is not tested |
| C-103 | The filmed rollout stands still for 4 s in a gap, then hurries: prediction ends after 6 s, the estimate begins after 10 | The estimate begins where prediction ends (decision 57) | The aircraft did not move like one | Unit test `motion.test.ts`. Read in the old code, not measured |
| C-104 | After an estimate of 45 s the aircraft is held 3 m too high, so one that had landed can rise off the runway | The height of the wheels is held, and that it is on the ground | The height of the tracking point was taken for that of the wheels | Unit test `motion.test.ts`. Read in the old code |
| C-105 | A new aircraft is drawn at its old reported place and then surges forward | It appears where it is now | The surge was not flying | Unit test `motion.test.ts` |
| C-106 | An aircraft without a track or heading is carried north | It is not moved sideways | Nothing says that it flies north | Unit test `rules.test.ts` |
| C-107 | After a touch-and-go the time of the first touchdown is kept, so at a second landing told only by the ground flag the nose drops at once | A lift-off clears it | The nose comes down slowly after every landing | None of its own |
| C-108 | GA5C and GA6C are listed as Grumman light aircraft 7 m long | Gulfstream G500 (27.8 x 26.3 m) and G600 (29.3 x 28.7 m) | That is what the codes mean. The sizes are from general knowledge, not looked up | Unit test `catalog.test.ts` |
| C-109 | Bundled models differ from their stated size: winglets stick out past the span, wings without them end 0.15 m short on each side, the helicopter is 0.45 m too short, the light aircraft 0.3 m too long, and the vehicle's stated size is wrong | The outermost points are exactly the stated size apart, and the vehicle states its own | A published span counts winglets | MDL-3; unit test `build-models.test.ts` |
| C-110 | The main wheels of the light aircraft float beside the fuselage | Slanted legs join them to it | It was plain to see | None; looked at |
| C-111 | A helicopter or van that sends an airliner's type code is drawn as large as the airliner | Such a code is ignored for model and size | It cannot be right | Unit test `choose.test.ts` |
| C-112 | The tool that reads runways from the map gives one without a width 45 m, and writes each piece of a runway as a runway of its own | A published width is kept, a missing one stops the tool, and pieces are joined | C-47 | Unit test `fetch-airport.test.ts` |
| C-113 | In simulated traffic every landing hangs 2 to 4 m over the runway for about 3 s after it is told to be down. The simulator touches 300 m past the threshold without a flare, the drawing at 500 m with one | The simulator flares and touches at 500 m too. Should a real aircraft be told to be down earlier, its wheels are down within about a second | MOT-1: main wheels on the runway | Unit tests `scenario.test.ts` and `motion.test.ts` |
| C-114 | In the wide layout an open type list is wider than the rail: its counts and Clear are cut off | It is as wide as the rail | P-E08: with counts | None; looked at |
| C-115 | A row of the list does not tell a screen reader whether the aircraft arrives or departs; the page says it by a symbol and a colour | The group is the row's description. Its name is as before | The list is ordered by group | None |
| C-116 | An aircraft that taxis out loses its gate and route as soon as the listing says "Departed" | It keeps them for as long as no other row fits it | The airport writes "Departed" at pushback, as the first evening with real data showed | RES-3 |
| C-117 | By day, or once an aircraft is hidden, putting out its lights fails if its landing light had been lit, and the 3D picture stops for good | Each light is put out by itself | A number kept among the lights was treated as a light | None; read in the old code |
| C-118 | The camera beside the threshold begins with the wide lens and visibly zooms in after the cut | Its lens is right from the cut on, and follows slowly from there | A cut hides the change of lens | Unit test `shots.test.ts`; P-H20 in CAM-1 |
| C-119 | Arrival Cam never lets go of an arrival that went around | More than 2 nm past the threshold and still flying, the film ends and claims no landing | It waited only for a rollout | Unit test `arrival.test.ts`. The card "went around" has none |
| C-120 | Shift, on its way to a capital U, ends the Tour | Shift alone is ignored | `U` hides the HUD during cameras too | Unit test `session.test.ts` |
| C-121 | A key held down starts and ends a camera by turns | It ends it once. Until it is let go it does nothing else either | One press is one wish | Unit test `ending.test.ts` |
| C-122 | When a recording ends while a camera films in it, its clock stops and with it every time limit, so the film stays until someone leaves it | The film ends: finished if there was enough to see, else lost. A replay whose aircraft has not appeared by then is given up too, after 15 s | Nothing more will come | Unit tests `takeoff.test.ts` and `run-cameras.test.ts`. Read in the old code |
| C-123 | "DAL1 is climb seen after the roll." is said of a selected aircraft that has left | "DAL1 is already climbing away." | The words of the engine do not follow "is" | Unit test `takeoff.test.ts` |
| C-124 | The Tour goes on saying "X on final" after it has landed, gone around or been lost | It says what the aircraft does now | A false claim about traffic | Unit test `tour.test.ts` |
| C-125 | The Tour calls a recorded arrival "earlier tonight" at any time of day | "recorded earlier" | False by day | Unit test `tour.test.ts` |
| C-126 | The Tour counts ground vehicles as aircraft in range | It does not | False | Unit test `tour.test.ts` |
| C-127 | The Tour says "Quiet skies right now" whenever it finds nobody to film, also with arrivals about, or before any data has come | Only when it is quiet. Without data it says that it waits for traffic | A false claim about traffic | Unit test `tour.test.ts` |
| C-128 | The Tour picks a parked aircraft that the filters hide | It obeys them | Section 9: automatic choices obey the filters | Unit test `tour.test.ts` |
| C-129 | The Tour opens a recorded arrival 100 s before the landing even if the aircraft is not in the recording yet, and then gives up | Not before the aircraft is in it, plus 5 s | The recording was there and was not shown | Unit test `tour.test.ts` |
| C-139 | Night is meant to dim labels and signs, but each keeps the colours it was made with, so those made by day stay as bright by night | All are dimmed: text to 0.82, dark pills to 0.55, coloured ones to 0.85 so that signs stay readable | Labels glared against a dark scene | VIEW-13 for the text; the pills looked at |
| C-140 | The icon fades out while the model is already drawn, so for a stretch of the zoom both are seen | One or the other, never both. They change where they are equally large, and going away a little later, so nothing flickers | It looked like two aircraft | VIEW-5; unit test `lod.test.ts` |
| C-141 | Every ground vehicle is the same yellow box, and its panel says only "Airport ground vehicle" | An emergency vehicle is a fire truck and any other a pickup, as the reported category has it, and the panel says which. What kind of truck it really is, nobody reports | The owner asked for it | MDL-3; unit tests `choose.test.ts` |
| C-142 | The airliners are plain shapes of about 2,300 triangles | Detailed ones of 18,000 to 28,000, with a light file for all but close-ups. The light aircraft and the helicopter have one file | The owner asked for more realistic models | MDL-3; unit tests `build-models.test.ts` |
| C-143 | A click or the wheel on the map ends Arrival and Takeoff Cam | They look around: a drag goes round the aircraft, the wheel or two fingers go nearer and farther, and the film goes on. A button leads back to its own shots. It ends by Esc, its key or a button. Who still looks around at its end stays with the aircraft | The owner asked for it | CAM-9, CAM-7; unit tests `by-hand.test.ts` |

### Design changes

| ID | Old behaviour | New behaviour | Why | Test |
| --- | --- | --- | --- | --- |
| C-20 | One feed at a time; the first that answers wins everything | Several at once, merged per aircraft; a source can also be marked standby | A home receiver and a public feed can fill each other's gaps | MRG-1 |
| C-21 | adsb.lol first, adsb.fi as fallback. adsb.lol rejects this polling rate | adsb.fi first, adsb.lol standby | Fewer rejected requests | SRC-7 |
| C-22 | Each browser tab decides arriving or departing | The server decides once | Tabs could disagree | ENG-3 |
| C-23 | A replay works out status again from thinned data | A replay shows the status the engine gave at the time. Status that came only from the flight listing is not stored | Replay and live agree on everything we may record | HIS-1 |
| C-24 | The provider's clock is believed | Age is never understated, and a suspect clock is flagged | Old data could look fresh | MRG-3 |
| C-25 | The ground map's page fetches airport broadcasts from a third party itself | The server fetches them through a plugin | One place for limits and credits | PUB-3 |
| C-26 | Debug addresses are always on, change state with GET and reveal a folder path | Development mode only, POST only, no paths | Safe to share | API-4 |
| C-27 | Any Host header is accepted | Only this computer and names you list | Blocks hostile web pages from reading your server | API-4 |
| C-28 | MSP is written into code and text | Airport values come from the airport pack | Any airport | ENG-4 |
| C-29 | Esri imagery, whose terms for this use we have not confirmed | Public-domain photos by default: `minnesota-2025`, with nothing drawn on them. `usgs`, for the whole country, has runways, taxiways and terminals drawn on top up close. A map is a drop-in folder, so your copy keeps Esri as a private one | Safe to publish | PUB-2 |
| C-30 | Flight board, broadcasts and audio links are built in | Private plugins, installed in the owner's copy | Their terms do not clearly allow us to publish them | SRC-4 |
| C-31 | Port 5400; settings in environment variables | Port 5500; a settings file, with the old variables still honoured | Runs beside the old app | API-7 |
| C-32 | A new aircraft model means editing a generator script, a type table and a metadata file | Put a folder with a 3D file and a short `model.json` in `visuals/aircraft/`. No code changes | Better models should be easy to add | MDL-1 |
| C-130 | The name on a selected aircraft's label is white | It is yellow, as its ring and outline | The selected one is found at once in a crowd | None; looked at |
| C-131 | A label lies on top of an aircraft seen close by | It stands above the aircraft | It hid the aircraft it names | VIEW-6 |
| C-132 | Which labels and signs are shown changes often in a crowd | Another choice, that changes less (decision 102), so single labels and signs differ from the old picture | Labels came and went all the time | VIEW-6 |
| C-133 | The rings under aircraft on the ground are pale | A stronger colour, equally bright, by day and by night | They are easier to see on a pale or dark map | None; looked at |
| C-134 | The ground map's clock shows seconds and the time zone | Hours and minutes, as in the 3D view | One way of writing times | None; looked at |
| C-135 | The ground map says "Near runway 12R/30L" and "MSP flight board" | "Runway 12R/30L" and "flight schedule" | The row is called "Map estimate", which says as much; the listing may be another airport's | GND-1 |
| C-136 | The app is called "MSP Live"; the button in the rail opens the audio links; the credits name each source of the old copy | "MSP Live v2"; the button opens the ground map unless audio links are installed; the credits name what is in use, with the licence | The two can be told apart. The rest follows from C-30 | None; looked at |
| C-137 | The ground map says "Current flight board unavailable" when there is no listing | "No flight schedule source" when none is installed | It says why | None; looked at |
| C-138 | The clock in captions and on the ground map has 12 hours, with AM and PM | 24 hours | One way of writing times | None; looked at |

**Not carried over:** old recordings (they expire in 24 hours anyway), one-off evidence scripts, reports and design
studies.

### Known limits we are not fixing

These need new recordings or better data, not a rewrite. The page must not claim otherwise.

- **Starting with no history.** The old rules then called 12 of 55 flights from smaller nearby airports MSP's own.
  Saved state (section 7) makes such starts rare.
- A small aircraft flying level toward MSP can read as arriving.
- Database routes for airline flights are often out of date. They stay marked "best effort".
- Runways and arriving or departing are inferred. Feeds do not report them.
- Drawn positions drift in turns between reports; the old app measured a median of 63 m.

## 4. Goals

1. Everything in `PARITY.md` works, apart from the changes above.
2. Adding a source needs one folder and no edits to core or viewer.
3. Several sources of one kind run at once, and the best current report wins for each aircraft.
4. Every displayed fact can say where it came from, how old it is, and whether it was observed, reported or inferred.
5. The public repository contains nothing we lack the right to share.
6. It runs from a fresh clone with no keys and no accounts.
7. Another airport needs a new data folder, not new code.
8. A better aircraft model needs a new folder, not new code. Other visuals can follow the same way later.

**Not goals:** a hosted public service, navigation or safety use, a plugin marketplace, protection from malicious
plugins, turning radio speech into text.

## 5. Architecture

```
 sources/ (plugins)            core (Node)                          viewer (browser)
 ------------------            -----------                          ----------------
 positions, weather,  ----->   scheduler: limits, back-off
 schedule, bulletins,          merge: one track per aircraft  --->  client store
 links                         engine: status, runways, legs  API   3D page
                               resolver: route, schedule, gate v1   ground map
 routes  <--- on request ---   history: record, replay        --->  cameras

 airports/kmsp: position, runways, nearby fields, views, classifier settings, default map
```

| Choice | Why | What we give up |
| --- | --- | --- |
| Clean build | Restricted data and one-airport assumptions run through the old code and its history | A larger job up front |
| Port the flight rules | They hold fixes for faults found only on real traffic | Some dense code comes along |
| Core does timing, retries and limits | A mistake there gets us blocked by a free service | Plugins have less freedom |
| Status decided on the server | One answer for every tab, testable without a browser | The server does more |
| One shape for live, replay and simulation | One code path, so tests on made-up traffic exercise the real one | The simulator must be realistic |
| Restricted sources are private plugins | The owner keeps them and the public copy stays clean | Public users see fewer facts |

### Packages

```
packages/model        types from contracts.ts, validation, history decoding, wording of facts
packages/engine       classifier, take-off, runways, movements, legs, schedule matching, route rules
packages/motion       prediction, wheel contact, attitude, coasting, geometry, sun position
packages/source-kit   helpers and the conformance test for plugin authors
packages/server       scheduler, merge, resolver, history, API
packages/viewer       3D page, ground map, cameras
sources/*             public plugins
visuals/aircraft/*    aircraft models, one folder each
visuals/map/*         maps, one folder each
airports/kmsp         airport pack;  airports/testfield is the made-up airport used in tests
plugins/              private plugins, models and settings; ignored by git
tests/                acceptance tests, invented fixtures, deliberate faults
```

Rules, each checked by `PUB-3`:

- Sources import only `source-kit` and `model`.
- `engine`, `motion` and `model` never touch the network, disk, screen, Cesium or the real clock. Time is passed in.
- `viewer` may import `model` and `motion`. From `engine` it may import only the pure helpers listed in
  `packages/engine/shared.ts` (aircraft catalog, type filter, size sort, flight search). It never decides a status.
- `viewer` never imports `server` or a source, and contacts nothing but the API and the imagery provider.
- No airport-specific value appears outside `airports/`, `plugins/`, configuration, tests and documentation.
- No source id or map id appears in core or viewer.

### Technology, already decided

| Item | Decision |
| --- | --- |
| Name | **MSP Live v2**, npm package and repository `msp-live-v2`. The page reads it from the airport pack's `appName`, so another airport's copy can use its own. Build it in the folder that holds this spec, never in the old app's folder |
| Language | TypeScript, strict, `exactOptionalPropertyTypes`; Node 24 or newer; npm workspaces; lockfile committed |
| Runtime dependency | `cesium`, exactly 1.148.1. Follow and picking rely on its private internals |
| Development dependencies | `typescript`, `esbuild`, `playwright` 1.66.0, `ajv`, `ts-json-schema-generator`, `@types/node`; versions fixed at step 0 |
| Anything else | Not allowed. Write it, or do without |
| Test runner | Node's built-in one, and Playwright's Chromium for browser tests |
| Licence | MIT for our code. OpenStreetMap geometry keeps ODbL and its credit |
| Browsers | Current Chrome, Edge and Safari on a computer. The ground map must also work on a phone |

## 6. Sources

A plugin is `sources/<id>/index.ts` or `plugins/<id>/index.ts` with a default export made by `defineSource`. The three
kinds (`poll`, `lookup`, `stream`) and all types are in `contracts.ts`. The server finds plugins by folder at start.
It refuses to start, naming the problem, on a duplicate id, a wrong interface version, a missing required setting or
an unknown name in `priority`. A missing `plugins/` folder is normal.

### What the core guarantees

| Topic | Rule |
| --- | --- |
| Requests | Every HTTP attempt counts against `limits`: retries, pages and failures too. `perDay` is saved to disk |
| Sharing | One poll serves every tab. Two callers never cause two requests |
| Activity | `intervalMs` while a viewer is open. After 60 s with none, `idleIntervalMs`, or no polling if it is absent |
| Rate limits | Retry-After is obeyed in seconds or date form, at any length |
| Other failures | Wait 5 s, doubling to 5 min; reset on success |
| Standby | A standby source is polled only while every normal source of that kind is failing or resting. It takes over on the next cycle and stops when a normal one recovers |
| Bad rows | Dropped, counted, and one short sample kept |
| Containment | An exception, rejected promise, time-out or reply over 20 MB fails that source only |
| Poll batches | A successful poll is a complete snapshot. A failed one says nothing about any aircraft |
| Stream batches | Partial updates. Missing from one means nothing |

A plugin that blocks the whole process with an endless loop will stop the server. Plugins are trusted code with full
access to the computer. The README must say so.

`terms` has effects: credits are built from it, `mayRecord: false` keeps positions out of history, and a source with
`use: 'unconfirmed'` is off until its settings say `"enabled": true`.

### Lookups

A route is looked up only for an aircraft someone has selected or a camera is filming, only for a callsign of 2 to 8
letters and digits, and never in a replay or simulation. The viewer asks for `GET /flights/{id}` when it selects an
aircraft and every 30 s while it stays selected; that marks the flight as wanted for 60 s. The answer arrives through
the normal stream.

### Sources to build

| Source | Kind | Settings | Where |
| --- | --- | --- | --- |
| simulator | positions | Section 11 | public |
| adsb-fi | positions | 2 s, idle 10 s, gap 1 s, time-out 3 s; may record, may not redistribute; personal non-commercial, credit and link | public, on |
| adsb-lol | positions | same timing; standby | public, on as standby |
| readsb-local | positions | 1 s; the owner's own receiver, address in settings | public, off until given an address |
| metar | weather | 10 min; aviationweather.gov | public, on. Terms to be confirmed by the owner before publishing |
| adsbdb | route | 2 at a time, 6 s time-out; keeps answers and "unknown" 6 h, errors 60 s | public, `unconfirmed`, so off by default |
| vrs-routes | route | One at a time, gap 250 ms, 6 s time-out; keeps answers as adsbdb does. The standing data of Virtual Radar Server (CC0), served by adsb.lol | public, on |
| msp-board | schedule | 2 min, not when idle; up to 8 pages each way, 500 ms apart, 15 s time-out, all or nothing; stale after 15 min | **private** |
| msp-datis | bulletins | 5 min, not when idle | **private** |
| msp-audio | links | LiveATC and Airframes links; they open the provider's own page | **private** |

`plugins/owner.config.json` turns on the private plugins, adsbdb and the private Esri map, so the owner's copy has
everything the old app has.

**Builders never contact a real provider.** Plugins are written and tested against saved replies: private ones in
`OLD_APP`, invented ones in the public tests. The first live run belongs to the owner.

### Settings

`config.json` in the project folder, or the path in `CONFIG_PATH`. The shape is `Config` in `contracts.ts`. Environment
variables win over the file: `PORT`, `BIND`, `ALLOWED_HOSTS`, `HISTORY=0`, `HISTORY_DIR`, `HISTORY_MAX_MB`, `RECORD=0`,
`DEV_MODE=1`. `FEED_URLS` and `BOARD` are replaced by source settings. Secrets come only from environment variables. An
unknown setting stops the server with a message.

## 7. How sources are combined

### Clocks

The server's clock is the reference. Within one reply, the provider's clock and its report times agree with each other,
so age is worked out from both and the **older** answer is used:

```
age by our clock      = receivedAt − report time
age by their clock    = providerNow − report time      (only when providerNow is given)
observedAt            = receivedAt − max(0, both ages)
```

- A fast provider clock is therefore corrected from its first reply. Nothing can look newer than it is.
- A slow clock and an old cached copy look the same to us. Both make the data look old, which is the safe mistake.
- `offset` is receivedAt − `providerNow`. The clock is flagged as soon as one reply is below −2 s, or when the median of
  the last 20 replies is above 5 s. The flag clears after 20 normal replies.
- If a provider's clock is set back, its reports look old and are ignored until it catches up. Aircraft age visibly
  meanwhile, or another source takes over.
- Without `providerNow`, a report time in the future is set to the time received and the clock is flagged. No promise
  about age is made for that source.

### Positions, for each aircraft

1. **Validate.** Drop reports without a real latitude and longitude, outside the pack's `feedNm` plus 25%, or more
   than 60 s old.
2. **Order.** Never accept a report older than the last one accepted for that aircraft. The same report again changes
   nothing.
3. **Choose a source.** Stay with the current one, unless:
   - its last accepted report is at least 4 s older than the new one, or
   - the new source ranks higher and has sent good reports for this aircraft for 10 s.

   Rank is direct reception (`adsb`, `adsr`) first, then the `priority` list, then source id.
4. **Reject jumps.** Work out how far the aircraft could have gone at the faster of the two reported speeds. If it
   moved more than 10 km beyond that, reject the report. If the next report from that source agrees with the rejected
   one, accept it.
5. **Take motion as a set.** Position, height, speed, direction and ground flag come from one report. Values from two
   sources are never mixed.
6. **Take identity per field.** Callsign, registration, type, category, operator and description each keep the newest
   non-empty value. A changed callsign replaces the old one and starts a new entry in the identity record.

Steps 3 and 4 are new: the old app never merged feeds. Their numbers are starting values and can be changed under
`merge` in the settings. In the 11 December recording (93,000 pairs of reports) the largest unexplained movement was
5.2 km, so step 4 catches gross errors only. The first draft's tighter limits rejected 34 recorded reports.

### When an aircraft disappears

- A report over 60 s old counts as absent.
- The 30 s countdown starts at the first good update that lacks the aircraft, and needs every *active* source that
  carried it in the past minute to agree. At 30 s it is removed. A stream-only aircraft is removed 60 s after its last
  report.
- If every source that carried it has stopped working or gone back to standby, any other working `poll` source that
  covers the area decides instead.
- If no such source is working, the countdown pauses and the aircraft is **held**: kept, dimmed and marked, until one
  returns. A local receiver sees only nearby aircraft, so `partial: true` is the default for `readsb-local`, and it never decides for
  another source's aircraft. When only partial sources are working, others' aircraft are held for at most 10 minutes.
- A camera may go on drawing its own estimate for up to 45 s after the server has removed the aircraft. The estimate is
  never counted, listed or stored. For a flight marked as wanted (section 6), the engine keeps its state for 60 s after
  removal, so an aircraft that comes back in that time carries on with the same runway and approach.

### Status

For every accepted report the engine runs these steps in this order, all ported: take-off detection, runway
assignment, classifier, movement detection. The resolver then combines the result with the schedule and route claims.

Two engines run when any position source has `mayRecord: false`: one sees everything and feeds the API; the other
sees only recordable reports and feeds history and the saved state. Otherwise one engine does both. This keeps
unrecordable data out of anything written to disk, including conclusions drawn from it.

### Resolving facts

| Fact | Order of trust |
| --- | --- |
| Role | Vehicle; rolling for take-off; on the ground; schedule row; classifier. A seen landing or lift-off upgrades the basis to observed |
| Route | Schedule row; what the aircraft plainly does (`to-here`, `from-here`); route database |
| Gate, status | Schedule only |
| Runway | Landed on or on it now; rolling; aligned; likely |

- Matching a callsign to a schedule row is generic and lives in the engine: airline code table, believable time
  windows and tie rules are ported from the old `board.js`, with C-06 and C-07.
- A schedule older than 15 minutes is not used. The reason shown becomes `stale`.
- When a schedule row expires, becomes ambiguous or is withdrawn, everything that came from it is worked out again in the
  same update: role, route, gate, schedule, conflicts and counts.
- In a replay, route, schedule and gate are unknown with reason `historical`. In a simulation the reason is
  `simulated`.
- What a camera draws through a gap in reports is an estimate. It stays in the viewer, is always labelled, and never
  changes a fact.

### Restarting

Every 60 s, and on a normal stop, the recording engine's state is saved with a temporary file and a rename. At start:

1. Load it, if it is under 10 minutes old and from the same engine version and pack.
2. Otherwise run the last 30 minutes of recorded positions through the engine, skipping simulated ones.
3. With neither, start cold.

## 8. API v1

All types are in `contracts.ts`. Times are epoch milliseconds. Every reply carries `mode` and `serverNow`.

| Endpoint | Returns | Notes |
| --- | --- | --- |
| `GET /api/v1/airport` | `AirportReply` | Geometry, views, the chosen map |
| `GET /api/v1/airport/info` | `AirportInfoReply` | Weather, current broadcasts, links |
| `GET /api/v1/flights` | `FlightsReply` | Every current aircraft |
| `GET /api/v1/flights/{aircraftId}` | `FlightDetail` | Up to 15 min of track; marks the flight as wanted |
| `GET /api/v1/stream` | `StreamMessage` as server-sent events | See below |
| `GET /api/v1/history/index` | `HistoryIndex` | What is recorded, busy times, playable flights |
| `GET /api/v1/history?from=&to=` | `HistoryRange` | At most 30 min; a longer range is an error |
| `GET /api/v1/history/flights` | `HistoryFlights` | Newest first |
| `GET /api/v1/visuals` | `VisualsReply` | Every usable aircraft model and map, and any problems found |
| `GET /api/v1/sources` | `SourcesReply` | Health, limits, credits |
| `POST /api/v1/dev/scenario`, `/dev/outage`, `/dev/clock` | `Envelope`; `/dev/clock`: `DevClockReply` | Bodies are `DevScenarioRequest`, `DevOutageRequest` and `DevClockRequest`. Development mode only; otherwise 404 |

The three history endpoints accept `simulation=rush|arrival|departure`. The server then makes that history in memory,
keeps it 30 minutes, and never writes it to disk or touches live traffic.

**Playable** means the runway is known and at least 50 s before an arrival, or 20 s before a departure, is recorded.

### Stream rules

- A new connection gets a `snapshot`, then a `delta` after each change, and a `heartbeat` after 5 s of silence.
- `seq` rises by one with each message. `epoch` changes when the server restarts.
- After a gap in `seq`, a new `epoch` or a reconnection, the viewer replaces its whole state from a new snapshot.
- Heartbeats let the viewer tell three things apart: quiet skies, failing sources and a lost server.
- The viewer closes its stream when its tab is hidden and opens it when visible. If hidden for more than 5 s, aircraft
  jump to their new places instead of gliding. An open stream is what "a viewer is open" means in section 6.
- During a replay the stream stays open, and its state is kept apart so that "Live" is instant.
- A client that falls 2 MB behind is disconnected.

### Safety

- Listens on 127.0.0.1 unless `bind` is changed. The Host header must be localhost, 127.0.0.1, [::1] or a name in
  `allowedHosts`.
- GET and HEAD only, except the development endpoints, which need a same-origin POST.
- Limits: 2 KB address, 8 KB headers, 4 KB body. Bad encoding, NUL bytes and paths outside the public folder are
  refused, after links are followed.
- Replies never contain source addresses, local paths, secrets or raw provider errors.
- Page policy allows scripts from this server only, and connections to it and the imagery provider only.
- Text and files are compressed. Static files use ETags. First load at most 3.5 MB, repeat load at most 0.1 MB,
  without imagery.

Within v1, fields may be added but not changed or removed.

## 9. History

- At most one frame every 5 s, taken from successful updates. It never causes an extra request.
- Kept: aircraft within `historyNm` (40), at or below `historyMaxAltFt` (18,000) or on the ground, whose report is
  under 30 s old.
- Each frame holds position, height, heading, how it was received, identity **as of that moment** and the status the
  engine gave it. Nothing from schedule, route, weather or broadcast sources is stored, nor any status that rests on them.
- One compressed file per UTC hour, plus the last 3 hours in memory. Written every 60 s and on stop, by temporary file
  and rename. An unreadable file is skipped with a warning.
- Files older than 24 hours go, then the oldest until everything the app wrote is within `maxMb` (150). Only files it
  recognises as its own are ever deleted.
- With no viewer open the server keeps recording every 10 s, unless `recordWhenIdle` is false.
- Simulated traffic never enters the real history.
- Movements, partial clips and legs follow the ported rules in `legs.js` and `history.mjs`. A partial clip shows in
  search, and is never counted or offered to a camera.

The file layout is the builder's choice. Old history files are not imported.

## 10. Viewer

`PARITY.md` lists every feature with its numbers. The rules that apply to all of them:

- One store holds server state. Drawing objects are separate and can be rebuilt from it at any time.
- All text from the API, the pack, the address bar or an imported file is untrusted, and is inserted as text.
- Counts come from the server and ignore filters. The list, labels, trails and automatic camera choices obey them.
- Wording that depends on basis, such as "likely Rwy 30L" or "touchdown not observed", comes from one module in
  `packages/model`, so the panel, list and captions cannot disagree.
- Simulated and replayed traffic is always badged, even with the controls hidden.
- "Not for navigation" is always reachable.
- Storage that is blocked or full never breaks the page.

**Maps are drop-in folders.** The public copy and the owner's run the same code. A map is a folder in `visuals/map/`, or
in `plugins/visuals/map/` for one we may not share, holding a `map.json` (`MapSetup` in `contracts.ts`): the tile
addresses, how sharp they go, whether the airport surface is drawn on top, and the credit. It is data, with no code. To
use one, name its folder in the settings:

```json
{ "map": "esri" }
```

| Map | Where | Notes |
| --- | --- | --- |
| `minnesota-2025` | public | The default: photos of April 2025, about 1 ft for each pixel, over those of `usgs`; `drawnSurface: 'never'`. Asked for only within the Twin Cities |
| `usgs` | public | The whole country, with the airport's surface drawn on it |
| `plain` | public | No tiles; works offline |
| `esri` | **private** | The old app's tile address, `drawnSurface: 'never'`; chosen in `plugins/owner.config.json` |

No code may test which map is in use, only its values. The server takes the page's allowed connections and the credit
from the chosen map. An unknown id stops the server and lists the ids it found. An `unconfirmed` map works, and the
server names it at start.

**Drawn airport surface.** When the map asks for it (`usgs`: with the camera below 3 km), runways are
filled at true width with markings, taxiways and terminals are filled, and gates are labelled, all from the pack.

**Ground map.** `/ground.html` accepts only live data and refuses simulated data. It shows nothing rather than old
positions: when data is over 20 s old it clears markers, details and Follow links.

### Aircraft models

A model is a folder in `visuals/aircraft/`, or in `plugins/visuals/aircraft/` for ones we may not share. It holds a `.glb` file from any 3D
program and a `model.json` (`AircraftModel` in `contracts.ts`). Being in the folder is what registers it.

```
npm run model:add -- my-a321.glb --type A321
```

This makes the folder, measures the file, guesses the nose direction, wheels and lights, and writes `model.json`. It
then says in plain words what it guessed and what looks wrong, such as "this is 445 m long; did you mean
centimetres?". It downloads nothing. `npm run model:check` runs the same checks on every model.

The smallest `model.json` that works:

```json
{
  "modelVersion": 1, "kind": "aircraft", "id": "better-a321", "name": "Detailed A321", "file": "model.glb",
  "draws": [{ "type": "A321", "fit": "exact" }],
  "credit": "Made at home", "licence": "MIT"
}
```

Everything else is optional and improves the result:

| If the model has | Then |
| --- | --- |
| A material named `status` | It shows the arriving or departing colour. Otherwise only the outline does |
| A part named `gear` | It is hidden in cruise. Otherwise the wheels always show |
| Parts listed in `spinParts` | Rotors, propellers or fans turn |
| `airline` in `draws` | It is used only for that airline, so liveries are just more models |
| `farFile` | The simple version is drawn unless it is seen close up |
| `catalog` | It introduces an aircraft type the app did not know |

**Which model is drawn:** right airline and exact type; exact type; airline and scaled; scaled; the generic shape for
the type; the generic shape for its size. When two are equal, `plugins/visuals/aircraft/` wins, then the higher
`priority`, then the folder name in alphabetical order. The 34 bundled models have priority -100 and a new one has 0, so a
new model replaces the bundled one without any setting. A type filter or label never depends on which model is drawn.

**Keeping it fast.** A model may be up to 100,000 triangles and 10 MB. Anything over 10,000 triangles is drawn only for
the 12 nearest aircraft; the rest use `farFile`, or the next best model that is light enough. A model with a `farFile` also
uses that one while it is shorter than 250 px on the screen (200 px once the detailed one is drawn).

**When a model is broken,** it is skipped, the reason appears in `model:check` and on the models page, and the next best
one is drawn. It never stops the server or the page.

**Models page.** `/models.html` shows every model on a turntable, with its size against the real aircraft, wheel and
light points, a gear switch, and the model it would replace. In development mode, saving a file updates this page and
the live view without a restart.

The 33 old models are ported in this form, and a 34th draws emergency vehicles. Their generator moves to `tools/build-models` and writes these folders, so
they use no private route of their own.

### Room for other visuals later

The owner expects to improve the ground and other visuals the same way. This build does **not** add those, but it must
not block them:

- Everything that can be registered lives in `visuals/<kind>/<id>/` with a small JSON file naming its `kind`, credit
  and licence. Finding, checking, private copies, fallback, live reload and `GET /api/v1/visuals` are written once,
  for any kind. This build has two, `aircraft` and `map`.
- The scene is drawn by separate layers: ground, sky and light, airport lights, aircraft, trails and stems, labels.
  Each fits the `VisualLayer` interface in `contracts.ts`, reads only the store and the pack, and can be replaced
  without touching the others.
- The ground layer already has two forms, imagery alone and imagery with the drawn airport surface. A photoreal or 3D
  ground would be a third.

## 11. Airport pack and simulator

A pack is `airports/<id>/` holding JSON files that together make one `AirportPack`. It is checked at start. Every data
file has an origin and licence. MSP's values come from the old app: 841 ft above sea level, 229 m above the ellipsoid,
the seven nearby fields, the classifier numbers and the views.

`airports/testfield` is invented. It must be at least 30° of latitude from MSP, over 4,000 ft high, in another time
zone, with three runway ends or more, none named or angled like MSP's, no "Terminal 1", and few taxiways.

The simulator is a normal `positions` source, so its traffic goes through the real pipeline. It is seeded, so a run
repeats exactly. It works on any pack. `npm start -- --simulate rush` serves it instead of live traffic; it can never
run beside a real position source.

| Scenario | Shows |
| --- | --- |
| `rush`, `thin`, `empty`, `arrival`, `departure`, `churn` | As in the old app. Rush is about 165 aircraft |
| `go-around`, `rejected-takeoff`, `overflight`, `vehicle`, `runway-crossing`, `touch-and-go` | One case each |
| `nearby-field` | Traffic at each nearby airport that must not be counted as ours |
| `early-airborne-flag`, `late-ground-flag` | The two faults real feeds show around take-off and landing |
| `callsign-change`, `round-trip` | Identity against flight |
| `slow-flyer` | C-02 |
| `gap-arrival`, `gap-departure` | A 30 s hole at the worst moment |
| `two-sources` | Overlapping receivers with faults, offsets and a wrong clock |

Each scenario also returns the true answers, to the tests only. They never reach the server or the API.

## 12. Acceptance tests

| Command | Needs | Contains |
| --- | --- | --- |
| `npm run verify` | Nothing outside the repository once installed | Every public test except MDL-4 and PUB-4 |
| `npm run verify -- --through N` | The same | Only tests and parity rows due by step N; later ones are listed as "not due" |
| `npm run verify:private` | `OLD_APP`, with its packages installed | Recordings, private plugins, comparison with the old app |
| `npm run verify:perf` | A visible window; machine otherwise idle; `OLD_APP` | PERF-1, MDL-4 |
| `npm run verify:install` | The internet, during `npm ci` only | PUB-4, which runs `verify` in a fresh clone |
| `npm run verify:mutants` | Nothing | The tests of the tests |

Rules for all of them:

- Two checks need a fresh agent, not a script, and are done at step 9 with results in `docs/REPORT.md`: adding a model
  from the README alone, and judging the PAR-3P screenshots. The scripts only prepare for them.
- The old app is only ever run from a temporary copy, with synthetic or saved data, its own port and `HISTORY_DIR` set to
  a temporary folder.
- One line per test ID: pass, fail or **not run**. "Not run" is never a pass, and a missing ID is a failure.
- Outgoing connections are blocked except to this computer. An attempt is a failure.
- Time is passed in, so ten simulated minutes take seconds. Real waits only where a browser needs one.
- Every test states how many samples it needs. Zero samples is a failure.
- **Every row in `PARITY.md` has its own assertion**, tagged with the row's ID. `verify` fails if a row has none.
- Expected answers are written from this spec or the old app, never copied from the new code's output.
- Numbers marked † were measured on the old app. Others are targets.

### Sources and merging

| ID | Test | Passes when |
| --- | --- | --- |
| SRC-1 | Every plugin against good, bad-row, wrong-format, slow, oversized, 429 and 500 replies | Good rows survive; bad ones are counted; errors are typed; a paged reply is all or nothing |
| SRC-2 | 10 simulated minutes with 0, 1 and 20 stream clients | Same request count for 1 and 20, never above any limit, and at least 90% of the polls the interval allows; idle rate with 0 |
| SRC-3 | 429 with Retry-After of 60 s, of 20 min, and as a date; 500s in a row | No early request; one at the first allowed poll; 5 s doubling to 5 min |
| SRC-4 | A sample plugin of each mode is added as a folder, then removed | Its data appears and goes with no change outside its folder and settings; each `Kind` is covered |
| SRC-5 | One plugin throws, rejects, hangs or floods | Others and the API are unaffected; its health says why |
| SRC-6 | Lookups: selected, filmed, unselected, replayed, simulated and odd callsigns; restart near a daily limit | Only the first two cause a request; 2 at once; caches as set; the daily count survives |
| SRC-7 | The normal source fails, then recovers | Standby is polled only in between; useful data within 5 s of the failure |
| MRG-1 | `two-sources`: receiver covers the air, public feed the ground, one aircraft lands | One aircraft throughout; `observedAt` never goes back |
| MRG-2 | The same reports arriving in 20 shuffled orders | Never an older position; the same source and position 15 s after they settle |
| MRG-3 | Provider clock 30 s fast, 30 s slow, and jumping | Checked from the first reply after each change: age is never understated by more than 2 s; clock flagged; after a jump back, updates resume once it catches up |
| MRG-4 | The preferred source stops for 60 s and returns | The other takes over within 8 s; at most 2 switches in all |
| MRG-5 | Type missing in some rows; a new callsign; a jump; speed zero; heading missing | Identity kept; new callsign shown; jump rejected once, then accepted if repeated; zero kept; no mixed motion |
| MRG-6 | One source fails; all fail for 3 min, then return; a healthy but empty reply; standby takes over while aircraft land; the main source recovers; only a partial receiver works | Held, dimmed, removed and timed as in section 7. No aircraft outlives 35 s of good updates without it |

### Engine and resolver

| ID | Test | Passes when |
| --- | --- | --- |
| ENG-1 | Ported rule tests on invented tracks (Appendix A) | Same expected answers as the old app, apart from section 3 |
| ENG-1P (private) | Ported rule tests on recordings | Same, and no report rejected as a jump. Fixtures that hold only the time received say so in the result |
| ENG-2 | Each single-case scenario in section 11 | Role, phase, runway, take-off and movement match the truth at every report after 15 s |
| ENG-3 | The server restarted at five moments, with saved state and with history only | With saved state: identical after the next report. With history only: at most 5% of reports differ† |
| ENG-4 | ENG-2 on `testfield` | Same truth |
| ENG-5P (private) | The old app's scorer on its recordings: full starts, history-seeded starts, four cadences | At least 90% precision and recall for arriving and departing within 40 nm; at most 2% of reports and 5% of flights from STP, FCM, ANE and MIC called ours†. Cold starts are reported, not gated |
| ENG-6P (private) | Old and new rules on the same recorded morning, report by report | At least 99% the same; every other difference belongs to a row in section 3 |
| ENG-7 | `slow-flyer`, and a taxiing aircraft with one odd height report | Flying by the second qualifying report; the taxiing one stays on the ground |
| RES-1 | EDV5282 from the examples file, end to end through a sample schedule plugin | Climbing, departing, ORD, T1A14, "not yet updated" |
| RES-2 | DAL100: two believable rows; two aircraft with one callsign; two airline codes with one number | No gate or city from either page; reason `ambiguous` |
| RES-3 | Cancelled and diverted rows; rows just inside and outside each time window | Never matched; windows as in the old `board.js` |
| RES-4 | Schedule 14 and 16 minutes old, down, and off | Used, then `stale`, `source-down`, `source-off`. Afterwards no fact names the schedule as its source, and role, route and counts have fallen back in the same update |
| RES-5 | Database route that is right, reversed, unrelated; on final, landed, lifted off, merely "arriving" | Overruled only in the cases `routelabel.js` allows |
| RES-6 | High and low pressure; 90-minute-old weather; none | Corrected height within 30 ft of 27.3 ft per hPa from 1013.25; otherwise labelled. Status unchanged in all cases |

### API and history

| ID | Test | Passes when |
| --- | --- | --- |
| API-1 | Every endpoint, normal, empty, disabled and error, against a schema generated from `contracts.ts` and hand-written examples | No mismatch |
| API-2 | A client loses, repeats and reorders messages, reconnects, and sees a restart | Its state equals a new client's, field by field, including withdrawn gates |
| API-3 | A rush with sample schedule, route and weather plugins | Every fact has source, basis and age; every `UnknownReason` occurs at least once across the suite |
| API-4 | Path tricks, links out of the folder, wrong Host, cross-site POST, wrong method, oversized input, dev addresses | All refused; no path, secret or provider address in any reply or log |
| API-5 | Simulation and live together; a simulated history request during live traffic | First refused at start; second leaves live and disk untouched; always marked |
| API-6 | First and repeat page load; a day-long stream in simulated time | Size limits in section 8; server memory growth under 50 MB |
| API-7 | Settings file, each variable, unknown and missing settings | Precedence as written; clear messages |
| HIS-1 | Record a rush with callsign changes, then replay it across an hour boundary | At each frame: exactly the live aircraft that section 9 says to keep, and no others. Every field in `HistoryRow` equals live; position within 2 m; status equals the live engine's with no schedule source on |
| HIS-2 | A source with `mayRecord: false` wins, loses, and changes a status | No file differs from a run without that source |
| HIS-3 | Fill past the cap and past 24 h; kill during write, rename and pruning; leave a corrupt file and an unrelated one | Cap and age hold; at most 60 s lost; clean restart; unrelated file untouched |
| HIS-4 | `round-trip` and both gap scenarios | Two flights with separate ids, runways and clips; a gap gives a partial clip, never a movement |
| HIS-5 | Restart, then open saved flight links; one that has expired | Same flights; a clear message for the expired one |
| HIS-6 | Index and range limits, disabled history, idle recording | As in sections 8 and 9 |

### Viewer, in a real browser with local map tiles

| ID | Test | Passes when |
| --- | --- | --- |
| VIEW-1 | Open on a rush | No console errors; list, icons and counts equal the API's; vehicles hidden until switched on |
| VIEW-2 | At least 20 moving aircraft from camera headings 0, 120, 215 and 300° | Icon within 2° of the projected heading and of its model; within 12° of its motion on screen† |
| VIEW-3 | Follow a moving aircraft for 60 s across reports, then through a touchdown | Mean shift under 0.2 px a frame, largest under 1 px, camera origin within 5 cm† |
| VIEW-4 | All sources fail for 30 s, and for 3 min; then the server itself stops | Banner after 10 to 12 s with a countdown; aircraft drift at most as predicted, then hold; no aircraft vanishes; on return each eases to its new place in about 1 s over several frames, without overshoot; a lost server is worded differently |
| VIEW-5 | Zoom from 20 km to 100 m on each model type | Icon or model visible in every frame; right size to 2%; loaded model replaces the stand-in |
| VIEW-6 | Labels on a rush, 10 s, in every view | No overlaps; at most 2 changes a second† |
| VIEW-7 | Hostile text in every API string, pack string, link, address and imported file | Shown as text; nothing runs; no unsafe link opens |
| VIEW-8 | Every filter, sort, search and empty state in `PARITY.md` | Exact expected set of aircraft each time, on map, labels, trails and list |
| VIEW-9 | Links, remembered view, first-run card, blocked storage | As listed |
| VIEW-10 | Every key in `PARITY.md`, typing and dialogs included | As listed; never fires while typing |
| VIEW-11 | 1440x900, 1024x768 and 900x650; panels open and closed | No panels overlap, except dialogs and pop-ups; the selected aircraft is within 5% of the centre of the free area and can be clicked |
| VIEW-12 | Keyboard and screen-reader pass | Every control reachable and named; focus returns; selections and mode changes announced |
| VIEW-13 | Day, dusk and night by clock; each light group; reduced-motion setting | Sun height within 0.5° of reference values; lights on and off as listed |
| VIEW-14 | 50 zoom steps and 5 s of pointer movement on a rush | At most 2 graphics read-backs for the zoom; at most 1 per 150 ms while moving† |
| VIEW-15 | Tab hidden 3 s, and 60 s | Glides; jumps |
| VIEW-16 | `usgs` imagery, camera below 3 km; then every scene layer in turn | Runway, taxiway, terminal and gate drawn within 3 m of the pack; lights, haze, rings, centrelines and runway glow present, placed and hidden as listed |
| VIEW-18 | The same build with the default map, then `usgs`, then `plain`, then a new map folder added to `plugins/`, all on local tiles; then an unknown id | Nothing changes outside the new folder and the one settings line. Tiles, sharpness, drawn surface, credit and allowed connections follow the map; no other request; aircraft and counts identical. The unknown id gives a clear message |
| VIEW-17 | `npm start -- --simulate rush` and the recorded-flights demo, each started as a user would | Prints its address, serves the page, needs no key or `plugins/` folder |
| MDL-1 | `model:add` is run on a new `.glb` for `better-a321`, then a DAL version, then a type the app does not know; then all are removed | Each replaces the bundled model on the right aircraft and no other; removal brings the bundled one back; nothing outside its folder changed |
| MDL-2 | A model in centimetres, one facing backwards, one without wheels, lights or `status`, one oversized, one corrupt, one with no licence | Each problem named in plain words; usable ones drawn; broken ones replaced by the next best; no licence is refused in `visuals/aircraft/` and a warning in `plugins/` |
| MDL-3 | Every model: size, wheels, lights, gear and moving parts | Size within 2% of the catalog; lowest wheel point within 10 cm of the model's ground level, gear down; required parts found |
| MDL-4 | Rush with a 100,000-triangle model for the commonest type | At most 12 drawn in full; frame rate no more than 2 below the same run without it. Runs in `verify:perf` |
| MDL-5 | Remove a model, and change one in development mode | The next best is drawn; the view updates without an empty frame |
| VIS-1 | Swap each scene layer for a plain stand-in, then back; register an item of a made-up kind | The rest of the page works; nothing is left in the scene; the unknown kind is listed as a problem, not a crash |
| MOT-1 | Wheel height for every model on approach, touchdown, rollout, taxi and rotation | Main wheels within 10 cm of the ground† whenever they should touch it, and within 10 cm of the expected height above it otherwise. The nose wheel lifts in rotation and lowers after touchdown. Attitude continuous |
| MOT-2 | Reports stop in the air, on a roll and while taxiing | Prediction ends after 10, 6 and 4 s, plus up to 8 s of known delay |
| MOT-3 | A recorded-shape arrival at 1, 2 and 5 s report spacing | No backward step. No frame moves more than 1.1 m beyond drawn speed × frame time; no speed change over 35% lasting 3 frames; no height step over 0.4 m |
| RPL-1 | Replay: open, scrub back and forward over chunk edges, each speed, end, return to live | As listed; right callsign at every moment; live state fresh |
| COM-1 | Import messages: valid, invalid, too big, no time zone, ambiguous, both identifiers, seek back, clear | As listed; no network request; nothing stored |
| GND-1 | Ground map on live-shaped data at 390x844 and 1440x900 | Aircraft, trail, nearest feature, sorting and Follow link as listed |
| GND-2 | Simulated, late, future-dated and failing data | Refused or cleared, with the reason |
| GND-3 | Broadcasts: arrival, departure, combined, over midnight, 89 and 91 min old | Only current ones; letter and time shown |

### Cameras

| ID | Test | Passes when |
| --- | --- | --- |
| CAM-1 | Arrival Cam on a full arrival | All four shots at the listed distances; end card says "landed" and the runway |
| CAM-2 | `gap-arrival`: 30 s gap on final | Subject coasts, is labelled estimated, cuts at the drawn touchdown, never claims a landing until reported; no jump on return |
| CAM-3 | Takeoff Cam on a full departure | All four shots; lift-off given as a time between two reports |
| CAM-4 | `gap-departure`: 30 s gap | No coasting; ends after 20 s: "Lost contact · no take-off recorded" |
| CAM-5 | Rejected take-off, runway crossing, landing rollout, four-minute hold | Rejection reported; crossing and rollout refused; hold ends as listed |
| CAM-6 | Tour on rush, thin and empty, with and without history | Seven beats; the right fallback each time; no false claim about traffic |
| CAM-7 | Leave Arrival and Takeoff Cam by Esc, their button and natural end, and the Tour by Esc, click and wheel, starting live and mid-replay | View, lens, panels, filters, selection, Follow and replay state all restored; the click selects nothing. Only a Tour that plays to its end differs: it finishes on Airport |
| CAM-8 | No candidate; no known runway; a gap on base leg; a gap over 45 s | Offers shown; does not start; ends after 20 s; ends at 45 s. One that returns after 40 s carries on with the same runway |
| CAM-9 | Drag, wheel and click in Arrival and Takeoff Cam | The camera goes round the aircraft, which stays in the middle, without a jump, never into the ground or the aircraft; the film's shots go on and a button leads back to them; at the end it stays with the aircraft until left |

### Compared with the old app (private)

| ID | Test | Passes when |
| --- | --- | --- |
| PAR-1P | One fake feed drives old and new through rush and the private recordings | Same aircraft, roles, phases, runways, counts and list order at 20 set moments, apart from section 3 |
| PAR-2P | The owner's settings with all private plugins, on saved replies | Every private row in `PARITY.md` passes |
| PAR-3P | Old and new screenshots, side by side: 13 views, day and night, 3 cameras, ground map | The script makes every pair without errors. A fresh reviewer then lists every visible difference; each is fixed or listed in section 3 |
| PERF-1 | Old, then new, on the same rush, machine and window sizes: 13 views, 10 s each, best of 3 | New mean frame rate no more than 2 below the old; 95th-percentile frame no more than 2 ms longer |

### Safe to publish

| ID | Test | Passes when |
| --- | --- | --- |
| PUB-1 | Scan files, built output and all git history for keys, home paths, private addresses, and the patterns in a private ignored file (names, email, host names) | Nothing found. 127.0.0.1, localhost and the example `raspberrypi.local` are allowed |
| PUB-2 | Every data file, model, image and fixture against a manifest of origin and licence | None missing; none from recordings; nothing from `OLD_APP` that is not listed |
| PUB-3 | The package rules in section 5 | No violation |
| PUB-4 | Fresh clone in an empty folder with no `plugins/` or `OLD_APP`, following only the README | Running on simulated traffic within 5 minutes; `verify` passes |
| PUB-5 | Credits and links on the page against sources and imagery in use | All present; none for sources that are off |
| PUB-6 | Tracked files and links | No `node_modules`, history, settings, private plugins or links out of the repository |

### Testing the tests

`tests/mutants/<ID>.patch` holds one small deliberate fault for each public test, except PUB-4 and MDL-4. It counts only if the
test passes without it, the faulty code still builds, and the test fails on its own assertion. A crash, time-out or
failure elsewhere does not count.

## 13. Definition of done

### A task is done when

1. The test IDs and parity rows it names pass, along with everything that passed before.
2. Each new test has been seen to fail without the change.
3. No test, threshold or expected answer was weakened.
4. A reviewer who did not write it, given this spec and the change, found no open blocker or major fault.
5. Anything visible was looked at in the running app, with a screenshot kept.
6. `docs/STATUS.md` says what was proven and on what data: invented or recorded.
7. Anything not checked is written down as not checked.

"The code is written" and "it should work" are not done.

### Steps

Each gate also reruns everything before it. No step waits for a person.

| Step | Delivers | Gate |
| --- | --- | --- |
| 0. Foundation | Model, source kit, test harness, both packs, simulator with truths, empty server | PUB-3, PUB-6; every later test ID exists and is listed as "not due" |
| 1. Sources | Scheduler, all public plugins, sample plugins of each mode | SRC-1 to SRC-5, SRC-7 |
| 2. Tracks | Merge, holding, saved limits | MRG-1 to MRG-6 |
| 3. Engine | Classifier, take-off, runways, movements, resolver, saved state, history on disk | ENG-1 to ENG-7, RES-1 to RES-6, HIS-2 to HIS-4 |
| 4. API | All endpoints, stream, simulated history, lookups on request | SRC-6, API-1 to API-7, HIS-1, HIS-5, HIS-6 |
| 5. Viewer core | Scene, models with their tools and README section, motion, labels, panel, list, filters, layout, keys, night | VIEW-1 to VIEW-16, VIEW-18, MOT-1 to MOT-3, MDL-1 to MDL-5, VIS-1 |
| 6. Ground, replay, search | Ground map, timeline, flight search, clips, messages | GND-1 to GND-3, RPL-1, COM-1, VIEW-17 |
| 7. Cameras | Arrival, Takeoff, Tour | CAM-1 to CAM-9 |
| 8. Private and parity | Private plugins, owner settings | PAR-1P to PAR-3P, PERF-1 |
| 9. Release candidate | README, licence, credits, full rerun, mutants, clean clone, both fresh-agent checks | All commands; every parity row; PUB-1 to PUB-6 |

Tests in step 3 that read history use the store directly; the API comes in step 4.

### The build is done when

- Every public test passes, and `verify:private` and `verify:perf` pass on the owner's machine.
- Every row in `PARITY.md` has a passing assertion.
- `docs/REPORT.md` lists each test ID with its result, everything not run and why, every change found while building,
  and side-by-side screenshots.
- The repository is a local git repository with no remote.

If anything is still failing, the build is **not done**, and the report says so first.

### Left to the owner

1. Try the release candidate beside the old app.
2. Stop the old server and run the new one live for a day. This is the first time it meets a real provider.
3. Confirm the terms of adsbdb and aviationweather.gov.
4. Create the GitHub repository and decide when it becomes public.

## 14. How agents build it

| Rule | Why |
| --- | --- |
| `contracts.ts` is fixed before parallel work starts | Agents on moving interfaces undo each other's work |
| Each task has a brief: goal, files it may touch, test IDs, parity rows, what is out of scope | A narrow brief is easier to do well and to check |
| Acceptance tests are written first, by a different agent from the one writing the code | An agent testing its own work tests what it built, not what was asked |
| Builders cannot change acceptance tests. The test's author decides a dispute from the spec | Otherwise the easiest way to pass is to change the test |
| One branch and worktree per task, merged only when `verify --through` the current step passes | Every merge leaves a working app |
| Review by a fresh agent that sees the spec and change, not the builder's reasoning | It will not inherit the builder's assumptions |
| Claims need the command, its output and the kind of data | Made-up success has hidden real failures here before |
| Decisions and status live in `docs/DECISIONS.md` and `docs/STATUS.md` | A new agent can continue without the chat history |

### Running without questions

- Decisions this spec leaves open belong to the builder. Take the simplest that passes, and record it.
- If a contract turns out not to work, make the smallest addition that fixes it, record the failing case, add an
  example, and continue. Never remove or rename a field.
- After three failed attempts at one fault, hand it to a fresh agent with the evidence. If that fails too, record it
  as open and carry on with work that does not depend on it.
- **Never:** contact a real data provider, publish or push anything, create accounts, spend money, change `OLD_APP` or
  its server, weaken a test, or add a dependency.

### Before the build starts

The owner has Node 24 or newer, has run `npx playwright install chromium`, and gives the path for `OLD_APP`, with its packages
installed. The builder
checks these first and stops at once if one is missing.

## 15. Risks

- **Merging is the only large new logic.** Its numbers are untested on two real sources. The owner's live day may
  change them, and they are settings for that reason.
- **Status accuracy is proven only on 11 and 12 December traffic at MSP.** Other days and other airports are unproven.
- **Free feeds can change their terms or limits.** Terms sit in each plugin, and the simulator always works.
- **Cesium is pinned.** An upgrade needs VIEW-3, VIEW-11 and VIEW-14 rerun.

## Appendix A. The old tests, and where each goes

| Old test | New home |
| --- | --- |
| `qa-classify.cjs` | ENG-1, public |
| `route-label`, `typefilter`, `types`, `plane-size`, `pose`, `twilight`, `ground` `.offline.mjs` | RES-5, VIEW-8, VIEW-5, MOT-1, VIEW-13, GND-1, public |
| `flight`, `takeoff`, `legs`, `identity`, `flightbook`, `movements`, `board` `.offline.mjs` | Invented cases public (ENG-1, RES-1 to RES-4, HIS-4); recorded cases private (ENG-1P). Each recorded case needs an invented twin that shows the same fault |
| `classify-real`, `seed-real` `.offline.mjs` | ENG-5P |
| `history-test.mjs`, `replay-identity.cjs` | HIS-1 to HIS-6 |
| `routes-test.mjs`, `server-test.mjs` | SRC-3, SRC-6, API-4, API-6 |
| `qa-direction.cjs` | VIEW-2, VIEW-3, VIEW-14 |
| `qa-visual.cjs`, `lod-sweep.cjs` | VIEW-5, VIEW-6 |
| `qa-ux.cjs`, `qa-status.cjs`, `qa-filter.cjs`, `qa-size.mjs` | VIEW-4, VIEW-8 to VIEW-12 |
| `qa-flights.mjs` | HIS-5, RPL-1, COM-1 |
| `qa-live-ground.mjs`, `qa-ground.mjs` | GND-1 to GND-3 |
| `qa-demos.cjs`, `qa-takeoff.cjs`, `arrival-gap.cjs`, `chase-smooth.cjs`, `touchdown.cjs` | CAM-1 to CAM-8, MOT-3 |
| `perf-views.cjs`, `perf-compare.cjs` | PERF-1 |
| `repo.offline.mjs` | PUB-6 |
| Recorders, fixture builders, scorers, review and sheet tools | Stay in the old app |
