// Loaded with --import before every test: no socket may reach, and no name may be looked up, outside this computer.
// An attempt throws, and it also goes into the results file, so that the ID fails even when the code under test catches
// the error. The module puts itself into NODE_OPTIONS, and into the environment of any child that is given one of its
// own, so Node children are blocked too. Not covered: programs that are not Node (Chromium has its own walls, in
// browser.ts) and a worker thread made from a string of code instead of a file.
import { appendFileSync } from 'node:fs'
import childProcess from 'node:child_process'
import dgram from 'node:dgram'
import dns from 'node:dns'
import { syncBuiltinESMExports } from 'node:module'
import net from 'node:net'

type AnyFunction = (this: unknown, ...args: any[]) => any
type Methods = Record<string, AnyFunction>

const LOCAL = new Set(['127.0.0.1', '::1', '[::1]', 'localhost'])
let attempts = 0

function block(what: string): never {
  attempts++
  const { MSP_RESULTS } = process.env
  if (MSP_RESULTS) appendFileSync(MSP_RESULTS, `${JSON.stringify({ blocked: what })}\n`)
  console.error(`outgoing connection blocked: ${what}`)
  throw new Error(`outgoing connection blocked: ${what}`)
}
process.on('exit', () => { if (attempts > 0) process.exitCode = 1 })

function wrap(target: object, name: string, before: (args: any[]) => void): void {
  const methods = target as Methods
  const original = methods[name]!
  methods[name] = function (...args) { before(args); return original.apply(this, args) }
}
// The same for a function that promises: the caller expects a rejection.
function wrapAsync(target: object, name: string, before: (args: any[]) => void): void {
  const methods = target as Methods
  const original = methods[name]!
  methods[name] = async function (...args) { before(args); return original.apply(this, args) }
}

// ---- sockets. http, https, http2, tls, fetch and WebSocket all end in Socket.connect.
wrap(net.Socket.prototype, 'connect', (args) => {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0] // net.connect passes its arguments on as one list
  if (typeof first === 'object' && first !== null) {
    if (!first.path && first.host && !LOCAL.has(first.host)) block(`${first.host}:${first.port}`)
  } else if (typeof args[1] === 'string' && !LOCAL.has(args[1])) block(`${args[1]}:${first}`)
})
wrap(dgram.Socket.prototype, 'connect', ([port, address]) => {
  if (typeof address === 'string' && !LOCAL.has(address)) block(`udp ${address}:${port}`)
})
// send(message, [offset, length,] [port] [, address] [, callback]): the address is the only text after the message.
wrap(dgram.Socket.prototype, 'send', ([, ...rest]) => {
  const address = rest.find((arg) => typeof arg === 'string')
  if (address !== undefined && !LOCAL.has(address)) block(`udp ${address}`)
})

// ---- names. resolve, reverse and lookupService always ask a name server, so even 'localhost' is refused there. Looking
// up a number asks nobody: a server does it with the address it listens on.
const lookup = ([host]: any[]): void => { if (host && !net.isIP(host) && !LOCAL.has(host)) block(`lookup of ${host}`) }
const resolve = ([host]: any[]): void => block(`lookup of ${host}`)
for (const [target, wrapper] of [
  [dns, wrap], [dns.Resolver.prototype, wrap], [dns.promises, wrapAsync], [dns.promises.Resolver.prototype, wrapAsync],
] as const) {
  // Resolver's methods sit on a parent class, so the names come from `in`, not from its own keys.
  for (const name in target) if (/^(resolve|reverse|lookupService)/.test(name)) wrapper(target, name, resolve)
  if ('lookup' in target) wrapper(target, 'lookup', lookup)
}

// ---- children
const importMe = `--import=${import.meta.url}`
type Env = Record<string, string | undefined>
function guarded(env: Env): Env {
  const options = env.NODE_OPTIONS ?? ''
  return {
    ...env,
    NODE_OPTIONS: options.includes(importMe) ? options : `${options} ${importMe}`.trim(),
    MSP_RESULTS: env.MSP_RESULTS ?? process.env.MSP_RESULTS,
  }
}
process.env.NODE_OPTIONS = guarded(process.env).NODE_OPTIONS

// spawn, exec, execFile and fork all end here, with the environment as a list of 'NAME=value'.
wrap(childProcess.ChildProcess.prototype, 'spawn', ([options]) => {
  if (!options.envPairs) return
  const env = Object.fromEntries((options.envPairs as string[]).map((pair) => {
    const at = pair.indexOf('=', 1)
    return [pair.slice(0, at), pair.slice(at + 1)]
  }))
  options.envPairs = Object.entries(guarded(env)).filter(([, value]) => value !== undefined).map(([name, value]) => `${name}=${value}`)
})
for (const name of ['spawnSync', 'execFileSync', 'execSync']) {
  wrap(childProcess, name, (args) => {
    const at = args.findIndex((arg) => typeof arg === 'object' && arg !== null && !Array.isArray(arg))
    if (args[at]?.env) args[at] = { ...args[at], env: guarded(args[at].env) }
  })
}
syncBuiltinESMExports()
