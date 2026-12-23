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
