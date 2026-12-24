// The first half of `npm run verify:install`: what a new user does, by the words of the README alone. tools/verify.ts runs
// it outside the network guard, because `npm ci` needs the internet; PUB-4 looks at the result behind the guard.
import { execFileSync } from 'node:child_process'
import { delimiter, join, sep } from 'node:path'
import { runProgram } from './acceptance-run.ts'

// What PUB-4 reads from the file named in MSP_CLEAN_CLONE. `command` is as the README has it; `cd` is left out.
export interface CleanClone { folder: string; steps: { command: string; ms: number; code: number | null }[] }

const START = 'npm start -- --simulate rush'
const BLOCK = `git clone <address>\n  cd <folder>\n  npm ci\n  ${START}`
const STEP_LIMIT_MS = 10 * 60_000      // PUB-4 allows 5 minutes for everything; this only ends a step that hangs

// The first block of commands with `npm ci` in it. Any command but these is refused, not run: only `npm ci` may use the internet.
export function readPlan(readme: string): { clone: string; folder: string } {
  const blocks = [...readme.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map(([, body]) =>
    body!.split('\n').map((line) => line.replace(/\s+#.*$|^#.*$/, '').replace(/^\$\s+/, '').trim()).filter(Boolean))
  const lines = blocks.find((block) => block.includes('npm ci'))
  if (!lines) throw new Error(`README.md has no block of commands with "npm ci", so a new user cannot install the app. It needs:\n  ${BLOCK}`)
  const [clone = '', cd = '', install, start] = lines
  const address = /^git clone (\S+)(?: (\S+))?$/.exec(clone), folder = /^cd (\w[\w.-]*)$/.exec(cd)?.[1]
  if (!address || folder === undefined || install !== 'npm ci' || start !== START) throw new Error(`the commands in README.md are not the ones PUB-4 follows. They are:\n  ${lines.join('\n  ')}\nIt needs:\n  ${BLOCK}`)
  const made = address[2] ?? address[1]!.replace(/\/+$/, '').replace(/^.*[/:]/, '').replace(/\.git$/, '')
  if (made !== folder) throw new Error(`the commands in README.md clone into "${made}" and then go into "${folder}"`)
  return { clone, folder }
}

// A new user's shell: no OLD_APP, no setting of the app, and nothing that npm or git told the program that runs this.
// HOME holds the browser of Playwright and what npm has downloaded before.
export function newUser(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(['HOME', 'TMPDIR', 'LANG'].flatMap((name) => env[name] === undefined ? [] : [[name, env[name]]]))
  // `npm run` puts the programs of this copy's packages in front.
  const PATH = (env.PATH ?? '').split(delimiter).filter((folder) => !folder.split(sep).includes('node_modules')).join(delimiter)
  return {
    ...kept, PATH,
    GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
    // No package needs its install script (docs/DECISIONS.md, 96), and an audit would send the list of packages away.
    npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false',
  }
}

// Clones the current commit of `root` into `parent`, an empty folder that the caller made and removes, and installs it.
export async function makeCleanClone(root: string, parent: string): Promise<CleanClone> {
  // From the commit, for that is what is cloned.
  const { clone, folder: name } = readPlan(execFileSync('git', ['show', 'HEAD:README.md'], { cwd: root, encoding: 'utf8' }))
  const folder = join(parent, name), env = newUser(process.env), steps: CleanClone['steps'] = []
  for (const [command, program, args, cwd] of [
    [clone, 'git', ['clone', '--quiet', root, folder], parent],
    ['npm ci', 'npm', ['ci'], folder],
  ] as const) {
    const { code, output, late, ms } = await runProgram(program, [...args], { cwd, env, timeoutMs: STEP_LIMIT_MS })
    if (late) throw new Error(`"${command}" was stopped after ${STEP_LIMIT_MS / 60_000} minutes:\n${output.trimEnd()}`)
    if (code !== 0) throw new Error(`"${command}" ended with ${code}:\n${output.trimEnd()}`)
    steps.push({ command, ms, code })
  }
  return { folder, steps }
}
