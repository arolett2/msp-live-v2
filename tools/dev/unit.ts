// Runs every unit test: packages/*/test, sources/*/test and tools/test. Acceptance tests are run by tools/verify.ts.
// Node calls a run without tests, a skipped test and a failing `todo` a success. Here each of them is a failure, because
// something that was not run proves nothing. The last line says how many tests there were; verify.ts shows it.
import { globSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { run } from 'node:test'
import { dot } from 'node:test/reporters'

const files = globSync(['packages/*/test/**/*.test.ts', 'sources/*/test/**/*.test.ts', 'tools/test/**/*.test.ts']).map((file) => resolve(file))
const problems: string[] = []
if (files.length === 0) problems.push('there are no unit tests')
else {
  // The files run in processes of their own, which take this from the environment.
  const guard = `--import=${new URL('../../tests/harness/no-network.ts', import.meta.url).href}`
  const { NODE_OPTIONS = '' } = process.env
  if (!NODE_OPTIONS.includes(guard)) process.env.NODE_OPTIONS = `${NODE_OPTIONS} ${guard}`.trim()

  const withTests = new Set<string>()
  let passed = 0, complaints = ''
  const events = run({ files, concurrency: true })
  events.on('test:pass', ({ name, skip, todo }) => {
    if (skip !== undefined) problems.push(`skipped: ${name}`)
    else if (todo !== undefined) problems.push(`to do: ${name}`)
  })
  events.on('test:fail', ({ name, todo }) => { problems.push(`${todo === undefined ? 'failed' : 'to do'}: ${name}`) })
  // One for each file that has tests, and one without a file for them all.
  events.on('test:summary', ({ file, counts }) => {
    if (file === undefined) return
    if (counts.tests > 0) withTests.add(resolve(file))
    passed += counts.passed
  })
  events.on('test:stderr', ({ message }) => { complaints += message }) // shown only when something is wrong
  for await (const text of events.compose(dot)) process.stdout.write(text as string)
  for (const file of files) if (!withTests.has(file)) problems.push(`${relative('.', file)} has no test in it, or did not start`)
  const many = (count: number, what: string): string => `${count} ${what}${count === 1 ? '' : 's'}`
  if (problems.length > 0) console.log(complaints)
  else console.log(`\n${many(passed, 'test')} in ${many(files.length, 'file')}`)
}
if (problems.length > 0) {
  console.log(`\nUnit tests FAILED:\n${problems.join('\n')}`)
  process.exitCode = 1
}
