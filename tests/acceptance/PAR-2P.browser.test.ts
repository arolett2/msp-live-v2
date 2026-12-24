// PAR-2P, private: every row of spec/PARITY.md that is marked P, once more with the owner's settings and private plugins,
// on saved replies. The public tests prove those rows with sample plugins. The parts are in plugins/tests/private-rows.ts,
// because they quote what the plugins read and link to; this file only runs them. tools/verify.ts sees which rows they prove.
import assert from 'node:assert/strict'
import { acceptance } from '../harness/index.ts'
import { kit, privateParts } from '../fixtures/owner.ts'

const parts = await privateParts()
for (const { claim, samples, timeoutMs = 170_000, run } of parts) acceptance('PAR-2P', claim, { browser: true, samples, timeoutMs }, (check) => run(check, kit))
if (parts.length === 0) acceptance('PAR-2P', 'the private parts are there', { browser: true, samples: 1 }, () => assert.fail('plugins/tests/private-rows.ts, in the owner\'s own repository, is missing or has no parts'))
