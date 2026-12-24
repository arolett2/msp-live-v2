// Runs one of this repository's tools as a person would, for a test of what it writes.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { repositoryRoot } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'

export interface Ran { code: number | null; output: string }
// Ends with the test at the latest. The tool leads a process group, so its browsers and servers end with it.
export const runTool = (check: Check, args: string[], withinMs: number): Promise<Ran> => new Promise((resolve) => {
  const child = spawn(process.execPath, args.map((arg, i) => i === 0 ? join(repositoryRoot, arg) : arg), { cwd: repositoryRoot, env: process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const stop = (): void => { try { if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL') } catch { /* it has ended */ } }
  const late = setTimeout(() => { output += `\nnot done in ${withinMs / 1000} s`; stop() }, withinMs)
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { output += String(part) })
  child.on('error', (error) => { output += String(error) })
  child.on('close', (code) => { clearTimeout(late); resolve({ code, output: output.trim().slice(-3000) }) })
  check.after(() => { clearTimeout(late); if (child.exitCode === null) stop() })
})
