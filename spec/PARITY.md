# Parity list

Every feature of the old app that the new build must have. Read section 2 and 3 of [`SPEC.md`](../SPEC.md) first: a row
here that conflicts with a change listed there follows the change.

- **Old code** gives file and lines in the old app, commit d10f0ca. `js/` means `public/js/`. The code there is the
  detail behind the short description.
- **Test** names the acceptance test. Each row also needs its own tagged assertion inside that test.
- **P** in the last column marks rows that need a private plugin. They are proved by PAR-2P as well, and in public by a
  sample plugin with invented data.
- "MSP" in old text becomes the pack's `shortName`.

## A. Data and failure

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-A01 | Live aircraft within 60 nm, refreshed every 2 s, one upstream request however many tabs | server/feeds.mjs:5-14,100-111 | SRC-2 | |
| P-A02 | Row cleaning: numbers sent as text, missing fields, bad positions, ids in any case | server/normalize.mjs:2-34 | SRC-1 | |
| P-A03 | Provider time in seconds or milliseconds; each position's own age | server/feeds.mjs:83-86; js/traffic.js:117-146 | MRG-3 | |
| P-A04 | Status line: connecting, live (under 6 s), delayed (under 20 s), no update, with source name and age to 0.1 s | js/ui/status.js:43-55 | VIEW-4 | |
| P-A05 | Outage banner after 10 s, with "no data yet" or "showing last known positions" and a retry countdown; the kind of error, such as timed out, in the tooltip only | js/ui/status.js:62-79 | VIEW-4 | |
| P-A06 | Bad-row notice for 15 s with a count and sample | js/ui/status.js:62-76 | VIEW-4 | |
| P-A07 | Old aircraft fade from 20 s, floor 0.2; floor 0.35 while the feed is failing; a position over 60 s old counts as absent; removed after 30 s absent from good updates | js/traffic.js:40-47,123-125,218-225; js/config.js:10-12 | MRG-6 | |
| P-A08 | Note in the status line when the schedule is unavailable | js/ui/status.js:53 | RES-4 | P |
| P-A09 | Local airport clock, and replay time during a replay | js/ui/status.js:80-82 | VIEW-1 | |
| P-A10 | Four counts: arriving, departing, on ground, passing; unaffected by filters | js/ui/status.js:56-60 | VIEW-1 | |
| P-A11 | While positions are failing the whole map is greyed: saturation 0.5, brightness 0.85, over 0.6 s. Never in a replay | public/style.css:239; js/ui/status.js:62-79 | VIEW-4 | |

## B. Status of a flight

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-B01 | Classifier: verdict per report, 10 s hold before a change, sticky, range 45 nm | js/classify.js:56-89,193-267 | ENG-1 | |
| P-B02 | Traffic of nearby fields is not counted as ours | js/classify.js:39-43,121-190 | ENG-2 | |
| P-B03 | Go-around flag and badge | js/classify.js:193-267 | ENG-2 | |
| P-B04 | Take-off: lineup, roll, airborne, climb, rejected; crossing at 25° or more is not one; stale after 20 s | js/takeoffrule.js:17-88 | ENG-1 | |
| P-B05 | A cleared ground flag during a roll does not mean flying; lift-off needs 60 ft or 500 fpm | js/takeoffrule.js:4-20; js/takeofftrack.js:15-46 | ENG-2 | |
| P-B06 | Phase words: roll, uncertain, climbing or descending beyond 300 fpm, level, on runway, taxiing from 3 kt, stopped | js/flight.js:35-55 | RES-1 | |
| P-B07 | Role and its basis | js/flight.js:71-85 | RES-1 | |
| P-B08 | Runway assignment: within 20° and 1,000 m, sticky once aligned, observed or likely | js/runways.js:39-84; js/flight.js:116-122 | ENG-1 | |
| P-B09 | Runways in use: aligned within 12 nm and below 4,500 ft above the field in the last 20 min, plus recorded landings; shown as "Landing 30L/30R" | js/runways.js:63-104 | ENG-1 | |
| P-B10 | Legs: 4 min turnaround, 5 min short gap, 40 min long gap, parked aircraft stay one track | js/legs.js:55-217 | HIS-4 | |
| P-B11 | Airline code table, regional carriers, leading zeros | js/board.js:7-20 | RES-2 | |
| P-B12 | Schedule matching: time windows, direction settled by track, only one, or class | js/board.js:28-74 | RES-3 | P |
| P-B13 | "Not yet updated" when the aircraft is past what the listing says | js/flight.js:88-96 | RES-1 | P |
| P-B14 | Listed both ways: say so, claim neither | js/flight.js:97-103 | RES-2 | P |
| P-B15 | Schedule older than 15 min not used, and the reason shown | js/flight.js:62-66 | RES-4 | P |
| P-B16 | Path against schedule shown as a conflict | js/flight.js:79-82 | RES-1 | P |
| P-B17 | Route line: scheduled, best effort, likely out of date, overflight, looking up, no callsign, not available | js/flight.js:105-114 | RES-5 | |
| P-B18 | "to MSP" or "from MSP" replaces a disproved route: 10 nm to 0.5 nm past the threshold, under 4,000 ft, climbing no faster than 100 fpm | js/routelabel.js:13-21; js/flightview.js:24-39 | RES-5 | |
| P-B19 | Wording of observed and unobserved landing and lift-off | js/flight.js:131-139 | CAM-2 | |
| P-B20 | Kinds: vehicle C1 and C2, helicopter A7, light A1, B1 and B4, else jet | js/traffic.js:58-63 | VIEW-1 | |
| P-B21 | A runway it only points at is shown, as "likely Rwy 30R", for an aircraft whose role as shown is arriving and for no other, also when only the flight listing says that it arrives | js/runways.js:66-90; js/flight.js:116-122 | RES-1 | |

## C. The 3D scene

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-C01 | Flat field at height 0; geometric height less 229 m, barometric less 256 m | js/config.js:5-8; js/traffic.js:71-84 | MOT-1 | |
| P-C02 | Native resolution, smoothing by FXAA, image detail reduced from far away, no depth-buffer picking | js/scene.js:22-40 | VIEW-14 | |
| P-C03 | Fixed afternoon light, shadows close up, haze, colour grading | js/scene.js:42-117 | VIEW-16 | |
| P-C04 | Icon for each kind, turned to the projected heading; the selected one 1.2 times as large | js/icons.js:9-33; js/motion.js:68-82 | VIEW-2 | |
| P-C05 | Icon to model where both are equally large, never under 26 px, to 12 km. The old one faded over from 40 to 26 px (C-140) | js/lod.js:8-36 | VIEW-5 | |
| P-C06 | 23 dedicated models and 10 generic shapes, scaled to real length and span | js/types.js:22-321; js/models.js:22-57 | MDL-3 | |
| P-C07 | Tail in the status colour, outline, thick yellow outline when selected | js/models.js:34-52,116-140 | VIEW-5 | |
| P-C08 | A late type correction swaps the model with no empty frame | js/models.js:59-108 | MDL-5 | |
| P-C09 | Gear up in cruise; rotors turn | js/pose.js:95-112; js/models.js:131-140 | MDL-3 | |
| P-C10 | Pulsing ring under surface aircraft drawn as a model, 2 s, radius 0.55 of the larger of length and span | js/models.js:142-156 | VIEW-5 | |
| P-C11 | Prediction from speed, track and recent acceleration; limits 10, 6 and 4 s plus up to 8 s lag | js/traffic.js:48-56; js/motion.js:175-205 | MOT-2 | |
| P-C12 | Corrections fade over 2 s; after an outage they ease in about 1 s | js/motion.js:155-162,175-250 | MOT-3 | |
| P-C13 | Touchdown on the main wheels, nose lowered after, rotation on take-off, flare below 9 m | js/pose.js:18-112; js/motion.js:205-300 | MOT-1 | |
| P-C14 | Trails, altitude stems, surface streaks | js/motion.js:31-54,282-332 | VIEW-8 | |
| P-C15 | Taxiways, gates, runway, taxiway and gate signs; gate names within 900 m | js/airport.js:11-71; js/labels.js:11-17; js/declutter.js:45-120 | VIEW-16 | |
| P-C16 | Range rings at 5, 10, 20 and 40 nm; dashed 10 nm centrelines | js/airport.js:51-71 | VIEW-16 | |
| P-C17 | Glow on runways in use, 8 nm long, hidden below 450 m camera height and in Arrival Cam | js/runways.js:87-114 | VIEW-16 | |
| P-C18 | Labels: priority order, checked every 120 ms, two agreeing checks before one returns, 150 ms fade | js/declutter.js:1-20,95-180 | VIEW-6 | |
| P-C19 | No label for vehicles, nameless aircraft, or parked ones beyond 5.5 km | js/declutter.js:32-46 | VIEW-6 | |
| P-C20 | "N on ground" badge in place of surface labels with the camera above 25 km; counts surface aircraft, no vehicles, nearer to the camera than 3 times its height | js/declutter.js:10-20,73-82 | VIEW-6 | |
| P-C21 | Night: automatic from the real sun (0 at sunset to 1 at -6°), or forced day or night. At full night: imagery brightness 0.26, saturation 0.35, contrast 1.2, gamma 1.15; label text and background darker; runway glow down from 0.75 to 0.3; moonlight from half night | js/sun.js:1-22; js/night.js:172-205 | VIEW-13 | |
| P-C22 | Runway edge, centre, threshold, approach and running lights; taxiway lights | js/night.js:75-160 | VIEW-13 | |
| P-C23 | Aircraft lights: red, green, white; beacon once a second for 110 ms; strobes in the air only, two flashes every 1.3 s; landing light in the air below 3,000 ft when arriving, departing or sinking faster than 2 m/s, and on the ground above 40 kt, its beam strongest from ahead and gone from the side; an aircraft drawn as an icon has a slow beacon only | js/night.js:1-15,125-170 | VIEW-13 | |
| P-C24 | Status colours: arriving green, departing pink, ground amber, passing blue, vehicle violet, selected yellow | js/config.js:16-20 | VIEW-1 | |

## D. Moving around

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-D01 | Views: Airport, Top-down, Airspace, Terminal 1, Close-up, and one per runway end | js/camera.js:40-70 | VIEW-10 | |
| P-D02 | Close-up steps through surface aircraft, moving ones first, vehicles last, and follows; terminal if none | js/camera.js:46-52 | VIEW-10 | |
| P-D03 | The active view stays lit until the user moves the camera | js/camera.js:66-109 | VIEW-10 | |
| P-D04 | Follow, 150 m on the ground and 2,600 m in the air; Fly to | js/camera.js:13-32 | VIEW-3 | |
| P-D11 | The Follow camera eases to 3 m above the wheels between 45 m and 5 m on approach, then stays there through touchdown and rollout, with no step | js/pose.js:105-111; js/motion.js:270-273 | VIEW-3 | |
| P-D05 | Drag pans, wheel and right-drag zoom, middle or Ctrl-drag tilts | js/scene.js:5-40; js/ui/help.js:19-41 | VIEW-10 | |
| P-D06 | Compass resets to north; zoom buttons work on the centre of the free area | js/ui/compass.js:12-37 | VIEW-11 | |
| P-D07 | "Back to MSP" beyond 30 km or above 15 km, not in Airspace or Follow | js/ui/compass.js:39-53 | VIEW-10 | |
| P-D08 | The picture's centre sits in the free area, not under panels; picking still lines up | js/ui/layout.js:55-139 | VIEW-11 | |
| P-D09 | Links `#view=`, `#sel=` (callsign, registration or id; waits 60 s) and `&follow=1`; address updates itself | js/ui/deeplink.js:1-53 | VIEW-9 | |
| P-D10 | Last view remembered, never Close-up; night mode remembered; both survive blocked storage | js/ui/deeplink.js:9-11,51; js/night.js:22-25,197 | VIEW-9 | |
| P-D12 | Choosing in the list selects and flies there; a click on the map only selects. Selecting another aircraft, or none, ends Follow, except by `[` and `]`, which keep it and otherwise fly there. An aircraft that is removed is no longer selected | js/ui/panel.js:26-38; js/ui/list.js:100-136; js/main.js:51-100,164-175 | VIEW-10 | |
| P-D13 | With no address and nothing remembered: north up, 42° down, 7,500 m high, 0.075° south of the centre, no view button lit. Wheel zoom stops at 12 m and 2,500 km; the buttons change the distance by 0.55 and stop at 60 m and 2,000 km | js/camera.js:107-110; js/scene.js:39-40; js/ui/compass.js:12-37 | VIEW-10 | |

## E. Panels, list and filters

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-E01 | Click selects; click on empty map clears; pointer picking limited to one per 150 ms, once the camera has been still 80 ms and the pointer 40 ms. Hover tip: symbol, name, type, "go-around"; then group with speed, and height in the air; 16 px from the pointer, kept inside the window, gone when the camera moves | js/main.js:51-100; js/ui/panel.js:96-106 | VIEW-14 | |
| P-E02 | Panel: status first, route, then type, tail, operator, length, wingspan, altitude, speed, heading, rate, squawk, distance, age and how it was received | js/ui/panel.js:14-95 | VIEW-8 | |
| P-E03 | Panel shrinks to a chip on wide views and can be expanded | js/ui/panel.js:19-45 | VIEW-11 | |
| P-E04 | List: groups in order, nearest first, symbol, type and altitude; focus and scroll survive refresh | js/ui/list.js:41-110 | VIEW-8 | |
| P-E05 | Search by callsign, registration or type; affects the list only | js/ui/list.js:35-48 | VIEW-8 | |
| P-E06 | Largest and Smallest by real length in feet, "MSP ground only" on by default; old and unknown last; vehicles and helicopters unranked | js/plane-size.js:4-23; js/ui/list.js:15-48,80-95 | VIEW-8 | |
| P-E07 | Group switches; vehicles off at start | js/traffic.js:29; public/index.html:50-56 | VIEW-8 | |
| P-E08 | Type filter: 14 families, exact types, Unknown; any of the chosen; searchable with counts; exact code first | js/typefilter.js:1-65; js/ui/typepicker.js:20-89 | VIEW-8 | |
| P-E09 | One filter for map, labels, trails, list, replay and automatic camera choices; vehicles ignore the type filter | js/filters.js:1-29 | VIEW-8 | |
| P-E10 | The selected aircraft always shows, marked "filtered out"; "N of M shown" with Clear | js/ui/list.js:69-98; js/ui/panel.js:60-64; js/ui/typepicker.js:20-45 | VIEW-8 | |
| P-E11 | Empty list messages, each with one button that fixes it. "Show all" turns on the four aircraft groups and leaves vehicles as they were | js/ui/empty.js:11-35; js/ui/list.js:74-83 | VIEW-8 | |
| P-E12 | Layer switches: callsigns, trails, stems, taxiways and gates | public/index.html:72-79; js/main.js:115-119 | VIEW-8 | |
| P-E13 | With no arrivals or departures, at any hour: offer the busiest recent hour at 30x if it had 5 or more movements in 3 h. Otherwise, only 22:00 to 06:30: a quiet-hours chip offering a simulated rush at 10x | js/ui/status.js:24-60; js/ui/empty.js:51-60; js/replay.js:254-291 | VIEW-8 | |
| P-E14 | Hide HUD hides controls and map labels, keeps filters, replay and mode badges | js/main.js:126-147 | VIEW-10 | |
| P-E15 | Below 1,100 px wide the rail becomes icons with pop-ups; below 760 px high the list collapses. A press outside a pop-up closes it and leaves the focus there; opened from its button with the focus on it, it takes the focus, and closing gives it back | js/ui/layout.js:8-22; js/ui/toolbar.js:43-106 | VIEW-11 | |
| P-E16 | First-run card once; Help with all shortcuts | js/ui/help.js:1-74 | VIEW-9 | |
| P-E17 | Credits line and pop-up; "Not for navigation" | js/ui/toolbar.js:28-39; public/index.html:118-123 | PUB-5 | |
| P-E18 | Badge for simulated traffic that cannot be dismissed | js/ui/status.js:14-25,43-50 | API-5 | |
| P-E19 | Audio links open in a small window beside the map; "All channels" | js/main.js:206-225; public/atc.json:1-5 | GND-3 | P |
| P-E20 | Skip link; one Tab stop for each button group; selection announced | public/index.html:11; js/ui/roving.js:1-35; js/main.js:120-124 | VIEW-12 | |
| P-E21 | Hiding the HUD closes help and pop-up, moves the focus to "Show HUD", and hides labels, trails, stems, outlines, rings under aircraft, and airport lines and signs. While hidden, `Esc` `?` `/` `H` `C` `D` `R` first bring it back; `Esc` then stops there, the others go on. `U` ignores key repeat | js/main.js:126-160; js/motion.js:189,313-314 | VIEW-10 | |

## F. Keys

Off while typing or in a dialog, except Esc, and with Ctrl, Alt or Cmd held (js/ui/keyboard.js:25-39). All are proved by
VIEW-10.

| ID | Key | Does | Old code | Test | |
| --- | --- | --- | --- | --- | --- |
| P-F01 | `1` to `9` | Views in button order | js/main.js:176-177 | VIEW-10 | |
| P-F02 | `/` | Focus and select the search text | js/main.js:161 | VIEW-10 | |
| P-F03 | `F` | Follow on or off | js/main.js:162-163 | VIEW-10 | |
| P-F04 | `[` `]` | Previous or next in the list, wrapping, keeping Follow | js/main.js:164-175 | VIEW-10 | |
| P-F05 | `R` | Replay, or back to live | js/main.js:180-190 | VIEW-10 | |
| P-F06 | `T` `C` `D` | Tour, Arrival Cam, Takeoff Cam; again to stop or cancel a watch | js/main.js:192-204 | VIEW-10 | |
| P-F07 | `N` | Night: auto, day, night | js/main.js:195 | VIEW-10 | |
| P-F08 | `U` | Hide HUD, also during cameras | js/main.js:138-147 | VIEW-10 | |
| P-F09 | `H` | Flight search | js/ui/flightbook.js:98-99 | VIEW-10 | |
| P-F10 | `?` | Help | js/ui/help.js:72 | VIEW-10 | |
| P-F11 | `Esc` | First that applies: hidden HUD, help, pop-up, a search being typed (C-11), replay, Follow, selection, focus | js/main.js:140-160 | VIEW-10 | |
| P-F12 | List | Up, Down, Page Up and Down by 8, Home, End, Enter, Space; Down from the search box | js/ui/list.js:112-136 | VIEW-10 | |
| P-F13 | Button groups | Arrows, Home, End | js/ui/roving.js:4-34 | VIEW-10 | |
| P-F14 | Type picker | Up, Down, Home, End, Enter, Esc | js/ui/typepicker.js:64-79 | VIEW-10 | |
| P-F15 | Timeline | Left and Right 1 min, Page Up and Down 10 min, Space plays or pauses | js/replay.js:368-377 | VIEW-10 | |
| P-F16 | Flight search | Enter opens the first, arrows move, Esc closes | js/ui/flightbook.js:83-99 | VIEW-10 | |

## G. Replay and recorded flights

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-G01 | Speeds 1, 10, 30 and 60x; play, pause; stops at the end; play again starts 30 min back | js/replay.js:21-25,198-245 | RPL-1 | |
| P-G02 | Opens at the last 30 min, or the busiest hour when nothing is moving; at 30x, a clip or a camera's replay at 1x, the simulated rush at 10x | js/replay.js:190-200,254-270 | RPL-1 | |
| P-G03 | Timeline with arrivals and departures per 10 min; drag to seek; local time | js/replay.js:293-377 | RPL-1 | |
| P-G04 | Data fetched in 30 min pieces ahead of time; a seek rebuilds the last 2 min | js/history-frames.js:7-63 | RPL-1 | |
| P-G05 | Trails 15 min long that fade | js/replay.js:21,83-125 | RPL-1 | |
| P-G06 | Replay badge; no routes or gates in a replay | js/replay.js:342-356; js/routes.js:14-19 | RPL-1 | |
| P-G07 | Nothing recorded: say so and offer a simulated rush | js/main.js:180-188 | RPL-1 | |
| P-G08 | Flight search window: all, arrivals, departures; newest first; reset; counts | js/ui/flightbook.js:22-99 | HIS-5 | |
| P-G09 | All words must match, over callsigns, tail, id, type, family, runway, date and local time; ticket numbers marked "possible" | js/flightbook.js:16-39 | HIS-5 | |
| P-G10 | Clip plays at 1x followed close; starts 90 s before a landing, 33 s before a take-off; bounds 5 and 2 min | js/flightbook.js:12-15; js/ui/flightbook.js:100-128 | RPL-1 | |
| P-G11 | Clip bar: back to flights, camera, Copy link (with a fallback), messages | js/ui/flightbook.js:129-160 | RPL-1 | |
| P-G12 | `#flight=` link works on load, on change and after a restart; clear text when expired. The address is written when a clip plays and cleared on leaving it | js/ui/flightbook.js:15,42-71,222-225 | HIS-5 | |
| P-G13 | Partial clips: gap length shown, "movement unconfirmed", no camera, never counted | server/history.mjs:79-145,330-360; js/ui/flightbook.js:16-21 | HIS-4 | |
| P-G14 | Not enough footage for a camera: say so and continue | js/ui/flightbook.js:135-155 | CAM-8 | |
| P-G15 | Messages: import up to 2 MB and 2,000 rows; time zone required; ATC or ACARS; exact repeats dropped; source cut at 70 characters, text at 500, id and callsign at 12; kept in the tab only | js/flightbook.js:43-66; js/ui/flightbook.js:200-218 | COM-1 | |
| P-G16 | Messages matched by id or callsign and time; ambiguous ones withheld; newest 20 up to the replay clock; example marked fictional | js/flightbook.js:67-80; js/ui/flightbook.js:173-200 | COM-1 | |
| P-G17 | Server records while nobody watches, every 10 s after 60 s | server.mjs:28-40 | HIS-6 | |
| P-G18 | Simulated arrival (330 s), departure (150 s) and rush (1 h) as replays, always badged | server/http.mjs:66-80 | API-5 | |

## H. Cameras

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-H01 | Arrival Cam picks the nearest to its threshold: 0.6 to 25 nm, descending, report under 15 s old, not above 300 m plus 8% of distance; obeys filters | js/demo/chase.js:39-60 | CAM-1 | |
| P-H02 | Shots: chase to 2.5 nm, side to 0.35 nm, threshold to touchdown, rollout to 40 kt | js/demo/chase.js:1-36,115-145 | CAM-1 | |
| P-H03 | Lower third: flight, airline, type, route, runway, altitude, speed, distance, age or "estimated" | js/demo/chase.js:84-111 | CAM-1 | |
| P-H04 | Subject coasts up to 45 s when lined up or rolling out, onto the centreline, braking at 2.2 m/s² | js/motion.js:97-153 | CAM-2 | |
| P-H05 | Lost after 20 s when it cannot coast | js/demo/chase.js:113-120,155-166 | CAM-8 | |
| P-H06 | End card 4 s; "landed" only if reported | js/demo/chase.js:146-155 | CAM-2 | |
| P-H07 | No arrival: replay the last (under 3 h; from 300 s before it), simulated, or watch for the next, in that order. Gives up when 15 s have passed and the replay is past the landing | js/demo/chase.js:224-283 | CAM-8 | |
| P-H08 | Takeoff Cam ranks early roll, lineup, later roll, just airborne, low climb; says why an asked-for aircraft cannot be filmed | js/demo/takeoff.js:36-66 | CAM-3 | |
| P-H09 | Shots: lineup, roll, rotation from 95 kt, climb; ends at 330 m, 22 s or 3.5 nm | js/demo/takeoff.js:126-155 | CAM-3 | |
| P-H10 | Never coasts; ends for lost (20 s), rejected, abandoned, or holding over 4 min | js/demo/takeoff.js:122-142 | CAM-4 | |
| P-H11 | Lift-off given as between two reports; drawn rotation marked an estimate | js/demo/takeoff.js:104-120,160-172 | CAM-3 | |
| P-H12 | No departure: watch, last recorded (from 70 s before it), simulated, in that order. Gives up when 15 s have passed and the replay is 20 s past the take-off: "That replay did not show a take-off" | js/demo/takeoff.js:235-305 | CAM-8 | |
| P-H13 | Close shots hide other icons, rings and centrelines; Arrival Cam also the runway glow; nearby models stay | js/traffic.js:20-26; js/declutter.js:33-42 | CAM-1 | |
| P-H14 | Tour: seven beats in about two minutes, letterbox, evening light, real counts in captions | js/demo/tour.js:47-130,255-310 | CAM-6 | |
| P-H15 | Tour hero: live arrival, climbing departure, recorded arrival, taxiing aircraft, terminal | js/demo/tour.js:117-172; js/demo/director.js:30-60 | CAM-6 | |
| P-H16 | Tour surface shot avoids overlapping parked models | js/demo/director.js:14-24,50-72 | CAM-6 | |
| P-H17 | Tour time-lapse of the last hour when 20 min or more is recorded, else an orbit | js/demo/director.js:73-80; js/demo/tour.js:209-250 | CAM-6 | |
| P-H18 | Any key, click or wheel ends the Tour, except `U` and shortcuts with Ctrl, Alt or Cmd; when it plays to its end it finishes on Airport | js/demo/tour.js:259-308 | CAM-7 | |
| P-H19 | Cuts dip to dark for 250 ms; exit hint and mode badge shown | js/demo/shots.js:70-160; js/demo/captions.js:1-60 | CAM-1 | |
| P-H20 | While a camera runs: no trails (except the replay's in the Tour's time-lapse) or stems; the subject has no outline, does not dim while it coasts, and loses its label once it covers over 90 px; other labels only on airborne arrivals and departures, and in close shots only if drawn as a model | js/declutter.js:32-40; js/motion.js:276,312-331 | CAM-1 | |

## I. Ground map

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-I01 | North-up drawing of runways, taxiways, terminals; works on a phone | js/ground.js:17-56; public/ground.css:1-51 | GND-1 | |
| P-I02 | Only aircraft reported on the ground, inside the airport, no vehicles; old after 20 s, gone after 60 s | js/ground-data.mjs:7-31 | GND-1 | |
| P-I03 | Refuses simulated, delayed or future-dated data and says why | js/ground-data.mjs:7-14; js/ground.js:118-142 | GND-2 | |
| P-I04 | Trail of up to 100 points, reset after a 20 s gap or new callsign | js/ground-data.mjs:33-39 | GND-1 | |
| P-I05 | Nearest gate within 75 m, two if within 10 m of each other; else runway or taxiway within 45 m; else "airfield" | js/ground-data.mjs:46-64 | GND-1 | |
| P-I06 | Sort by speed, largest, smallest; picks the top one once, then keeps the user's choice | js/ground.js:74-103 | GND-1 | |
| P-I07 | Details with listing status and gate, withheld when unsure | js/ground.js:58-71,105-116 | RES-2 | P |
| P-I08 | "Follow in 3D" link | js/ground.js:105-116 | GND-1 | |
| P-I09 | Current airport broadcasts, under 90 min old, across midnight; sentences on metering, pushback or taxi pulled out | js/ground-data.mjs:66-76; js/ground.js:143-153 | GND-3 | P |
| P-I10 | Radio links with their caution notes | public/ground.html:12-21,46-53 | GND-3 | P |
| P-I11 | State words, first that applies: Last known position (old), Speed unknown, Stopped, Moving slowly under 3 kt, Taxiing under 30 kt, Moving on the ground. By speed, unknown comes last; old ones after all others | js/ground.js:105-116; js/ground-data.mjs:28-31 | GND-1 | |
| P-I12 | The 3D page links to the ground map, with or without audio links, and the ground map links back | public/index.html:82-92; public/ground.html:7-10 | GND-1 | |

## J. Server and tools

| ID | Behaviour and numbers | Old code | Test | |
| --- | --- | --- | --- | --- |
| P-J01 | `npm start` runs it with no account or key; prints the address | server.mjs:1-43; package.json:6-10 | VIEW-17 | |
| P-J02 | Compressed files, ETags, one-day cache for Cesium | server/http.mjs:13-55 | API-6 | |
| P-J03 | History written on a normal stop | server.mjs:29-31 | HIS-3 | |
| P-J04 | Demo of recorded flights on invented data: `npm run demo:flights` | scripts/preview-flights.mjs:1-42 | VIEW-17 | |
| P-J05 | Fill history with invented traffic for a set number of hours | scripts/seed-history.mjs:1-44 | HIS-6 | |
| P-J06 | Rebuild the models, and the airport geometry from OpenStreetMap (run by the owner, uses the internet) | scripts/build-models.mjs:1-20; scripts/fetch-osm.mjs:1-41 | MDL-3 | |
