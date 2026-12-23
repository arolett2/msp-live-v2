import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { oldAppFile } from '../../../tests/harness/old-app.ts'

test('a file of the old app is found through OLD_APP, and without it the test is told why', (t) => {
  const before = process.env['OLD_APP']
  t.after(() => { if (before === undefined) delete process.env['OLD_APP']; else process.env['OLD_APP'] = before })
  process.env['OLD_APP'] = join('somewhere', 'old')
  assert.equal(oldAppFile('scripts/x.json'), join('somewhere', 'old', 'scripts', 'x.json'))
  delete process.env['OLD_APP']
  assert.throws(() => oldAppFile('scripts/x.json'), /OLD_APP is not set/)
})
