# Decisions

| # | Decision | Why | What would change it |
| --- | --- | --- | --- |
| 1 | TypeScript 5.9.3, not 7 | The schema generator needs the 5.x compiler interface, and one version is simpler than two | The generator supporting 7 |
| 2 | Commits use a GitHub no-reply address and account name | Nothing private enters the history, which PUB-1 scans | The owner choosing another identity before publishing |
| 3 | Screenshots of the old app are kept in `plugins/`, never in `docs/` | They show imagery and data we may not share | Nothing |
| 4 | Simulated time runs timers in order and waits two event-loop turns after each | Ten minutes take seconds, and results do not depend on the speed of the computer | Core code that must wait for something other than the injected fetch, a plugin or a timer |
| 5 | Disk access in the server is synchronous | Files are small and written once a minute; it keeps simulated time exact and a write cannot overlap another | A measured pause that delays the stream |
| 6 | `asOf` is when a value was established, not last confirmed | Deltas and history store a status once; age of evidence is in the position | A page that needs the confirmation time |
| 7 | Two merges and engines run only when a positions source may not be recorded | Such a source must not influence what is recorded, and the usual case pays nothing | Nothing |
| 8 | Every flight is resolved again on each batch and each second, then compared | No list of what depends on what, so nothing can be forgotten | PERF-1 showing it is too slow |
| 9 | A test gets the truth from a second scenario made with the same arguments | The server cannot leak it and needs no hook for it | Nothing |
| 10 | One comparison with the truth, with 15 s of grace after a change, a first report or a gap | Rules need a few reports; every test then means the same thing by "right" | The lead choosing another limit |
| 11 | Scenario values stay away from rule limits | The truth must not depend on rounding | A test of a limit itself, which belongs in a unit test |
| 12 | One test file per ID, in its own process, reporting parts, samples and parity rows as JSON lines | A crash, an empty test or an unproven row cannot look like a pass | Nothing |
| 13 | A deliberate fault counts as caught only by an assertion | A patch that merely breaks the program proves nothing about the test | Nothing |
| 14 | Pages are built by `npm start` through a function passed to `start()` | No separate build step, and the server does not depend on the viewer | Building becoming slow |
| 15 | The server reads folders for visuals; tools reuse that code | One set of checks | Nothing |
| 16 | Cesium is bundled from `cesium`; `CesiumWidget`, not `Viewer` | The ready-made file needs `unsafe-eval`. Smaller too | Cesium shipping a file that needs neither |
| 17 | Old ids are the page contract, plus `data-` values; no `data-testid` | The style sheet uses them already; one name for each thing | Nothing |
| 18 | Follow keeps Cesium's tracked entity, moved again after motion | Its orbiting is what users have; the only fault was the order | A Cesium upgrade that removes the private part |
| 19 | The page's time is the server's time | One clock to hold in tests; ages cannot depend on a wrong computer clock | Nothing |
| 20 | Motion knows a type's shape name, never its model | A new model must not change how an aircraft flies | Nothing |
| 21 | Icon and model are drawn by one layer | They hand over to each other at every zoom | A second way to draw aircraft |
| 22 | The camera's rules are functions that say what is next | Every ending can be tested in Node | Nothing |
| 23 | All endings are in `#endCard` with a reason | The old split between two elements meant nothing to the viewer | The owner missing the old place |
| 24 | Copying a link that is not allowed shows the text in the page, not a prompt window | A prompt blocks the page and its tests | Nothing |
| 25 | `Rwy` views are sorted by name; the "Back to" chip asks how far the active view itself is, not its name | No view name in code except Close-up | Nothing |
| 26 | The test surface is switched on by `visualsVersion`, not by a setting of its own | Development mode already says so; one switch is easier to trust | A production page that needs `visualsVersion` |
| 27 | Test tiles are answered in the browser harness, not by editing map folders | The real public map folder is what gets tested | Nothing |
| 28 | **Contract addition:** `clockHeld` in a snapshot | A page opened on a held server ran on by itself, so two equal runs differed | Nothing |
| 29 | **Contract addition:** `DevClockReply` with `epoch` and `seq`; `/dev/clock` works with any traffic in development mode | The page drew before the server's message had arrived, so a report was sometimes a frame late. Ground map and camera tests need live-shaped traffic on a held clock | Nothing |
| 30 | **Contract addition:** `realNow` and `realElapsedMs` in the layer frame | With the shown clock alone, a beacon stops in a paused replay and a label fades in one frame at 60x | Nothing |
| 31 | **Contract comments, no new field:** `baseUrl` holds a hash of the model's files; a plugin's own `standby` field sets its default, as `partial` does | A changed model kept its address, so a cached copy hid the change. adsb-lol must be a standby without a settings file and without its id in core | Nothing |
| 32 | History frames are at least 5 s apart, so every 6 s with an update every 2 s | SPEC section 9 says "at most one frame every 5 s", and the spec outranks the old app, which allowed 4 s | The owner preferring the old spacing |
| 33 | Tests that need Chromium are in files of their own, and a parity row the page shows is proved there | A server test must run without Chromium, and a row such as the go-around badge is not proved by the server alone | Nothing |
| 34 | A development POST without an `Origin` is refused | The spec asks for a same-origin POST, and a browser always sends one | A tool of ours that needs those addresses |
| 35 | Made-up positions are never written to disk, also when switched on in the settings; their history is in memory, at most 40 MB | The two ways of simulating should not differ, and a long simulated run must not fill memory | Nothing |
| 36 | Movements made while reading back recorded frames are thrown away | The history has them; keeping both gave two entries and double counts | Nothing |
| 37 | The truth can list other right answers for a moment (`also`) | A slow aircraft below 500 ft, or one whose ground flag is late, cannot be told by any rule. Named moments are stricter than a longer grace for all | A rule that can tell |
| 38 | The comparison with the truth has memory | Its rules on first reports, gaps and unreported rolls cannot be applied to one flight alone | Nothing |
| 39 | No Cesium flights; moves between views are our own easing | Cesium's run on its own clock, so a held page never arrives | Nothing |
| 40 | Quick easing after an outage starts at 10 s without good positions, not 5 | The old app's limit, and the moment the banner appears. Shorter gaps glide as usual | The owner disliking the look after a short gap |
| 41 | A model or icon is hidden only in a frame that began with the next one ready | Otherwise one frame shows nothing (MDL-5) | Nothing |
| 42 | Trail points are in the store, not in the layer | Swapping a layer must not lose them. Live trails last 8 min: the old 240 points at 2 s | Nothing |
| 43 | The ground map link is always on the page | It sat in the audio block, which a public copy does not have | Nothing |
| 44 | Cameras are framed on the whole canvas | The old app did; with the controls away there is nothing to avoid | Nothing |
| 45 | Runway widths at MSP are 61 m for 12R/30L and 46 m for the others | The old 45 m was the fetch script's stand-in for "not recorded". 200 ft and 150 ft are what public airport directories give; the FAA's own page could not be read | An official FAA figure that differs |
| 46 | The pack check compares each runway end with its opposite (2 degrees, 2%), wants every threshold within 6 nm of the centre, and the climb table to start at 0 nm | A slip there gives wrong runways and roles without any message. Real packs agree far more closely | An airport larger than 6 nm |
| 47 | After a pause the simulated traffic goes on by at most 5 min, with its times moved to now | The old limit was 30 s. Working out 8 h of rush blocked the server for 34 s; 5 min takes 0.3 s, and a 3-minute outage still plays in full | Nothing |
| 48 | A skipped, unfinished or empty unit test fails the run, and unit tests run behind the network guard | "Not run" is never a pass | Nothing |
| 49 | A partial clip must name no runway and lie within 60 s of the wheels | Otherwise a clip of another moment could pass. The scenarios' gaps are 30 s | A scenario with a longer gap |
| 50 | A receiver's row with neither latitude nor longitude is left out and not counted as bad | It is how receivers list aircraft they hear but cannot place; counting it would keep the bad-row notice on. A row with one of the two, or an unusable one, is bad | Nothing |
| 51 | The merge, as the MRG tests read SPEC section 7: identity is taken from every valid report, also one that does not win the position, newest by report time; 10 s of good reports start again after a silence of 60 s; the clock flag clears after 20 normal replies in a row; the 10 min limit on held aircraft applies only while a partial source or a stream works; the 30 s countdown continues after an outage where it stopped | Each is the plain reading, and the tests need one | The owner's live day |
| 52 | A preferred source wins an aircraft back only with a report that is not older than the last one accepted | Rule 2 comes before rule 3, and time never goes back | Nothing |
| 53 | PUB-3 also enforces what the comments in the code say: only `storage.ts` writes to disk, only `http.ts` opens the server's port, only the viewer's `api.ts` and main files use the browser's fetch, no airport values in `tools/` | They are the agreements the design rests on | A tool that needs one |
| 54 | `verify:install` clones and runs `npm ci` from the tool itself, outside the guarded test processes | The one command that needs the internet then needs no opening in the network guard | Nothing |
| 55 | A drawn or reported touchdown ends only with a climb (1.5 m/s above 80 kt, 500 fpm at any speed, or 60 ft gained on the same kind of altitude), or above 60 kt where there is no runway below | Airborne reports come up to 10 s after the wheels touch, with a pressure altitude tens of metres too high; each began the touchdown again | Recorded go-arounds that are drawn on the ground too long |
| 56 | The "known delay" that lengthens prediction is the longest of the aircraft's last 10 reports, except when taxiing under 30 kt, where it is the last report's own | With reports 5 s apart and 0.5 to 4.5 s late the rollout stopped and leapt. The price: a silent aircraft is carried on up to 8 s longer, never beyond the old limit of 18 s | Drift seen on real feeds |
| 57 | The filmed arrival starts to coast where prediction ends, on the ground after 6 s and not 10 | The old rollout stood still for 4 s and then hurried | Nothing |
| 58 | A readsb-format reply without a usable `now` is refused as `bad-payload` | The age of its rows is unknown, and age is never understated (C-24) | Nothing |
| 59 | Requests: redirects are not followed, so one is `http-error`; a 429, or any refusal with a Retry-After, ends the attempt whatever the plugin returns; back-off applies to lookups too, also in the middle of one; a failed source is tried again after the back-off though its interval is longer; a request whose daily count cannot be saved is not made | fetch would follow a redirect with a request nobody counted. The rest is the strict reading of "obeyed" and "every attempt counts" | A provider that redirects |
| 60 | The same report means the same source, the same place and report times less than 500 ms apart | Feeds round the age to 0.1 s: in the 11 December recording 14,500 of 54,000 repeats were off by up to that, and as new reports they could confirm a jump | A feed with real reports closer together |
| 61 | When a batch has `readAt`, the provider's clock is compared at `readAt`, not at `receivedAt` | A plugin may answer from its own copy, whose waiting time is not a wrong clock | Nothing |
| 62 | The 10 s of good reports start again when a source changes between direct and other reception, unless it ranks higher either way | A source received directly only now and then would win and lose the aircraft again and again | Nothing |
| 63 | A Retry-After shorter than the usual rhythm is kept to the end, and then the wait goes on to the back-off or, for a poll, to one interval, whichever is shorter | "1 s" repeated for ever made a refusing source be asked more often than a healthy one | Nothing |
| 64 | A Retry-After date is measured by the reply's own Date header too; the longer answer counts | With a provider clock 90 s slow we asked during the wait it had named | Nothing |
| 65 | Requests of an attempt that is over never settle, and a request that cannot be made (no address, a bad header) ends the attempt | A rejection at once let a plugin that tries again on every error freeze the whole server; one nobody waited for ended the process | Nothing |
| 66 | `npm start` logs a rejected promise nobody waited for, by kind and place without its message, and goes on. An exception thrown in a timer of a plugin's own still ends it | SPEC section 6, Containment. After such an exception Node cannot promise that the process is sound, and nothing says whose it was | A plugin that needs timers |
| 67 | Daily request counts of the eight days used last are kept | A computer clock that was a day wrong for a minute threw today's count away, and the limit was exceeded | Nothing |
| 68 | Known limit: when the computer's clock is set back by more than a few seconds, positions, history and status stand still until it has caught up, or until a restart. Polling goes on | Correcting it in the merge alone would hand the engine and history times that go back. Saved state from the future is already refused, so a restart is clean | It being seen on a real computer |
| 69 | `systemClock` keeps counting a wait in pieces and does not reread the time | It matters only for one timer over 24.8 days, and nothing sets one: the scheduler wakes each minute and looks at the clock | A caller that sets one |
