// Marks a function whose types are final and whose body is still to come. No call may be left at step 9.
export function notBuilt(name: string): never {
  throw new Error(`not built yet: ${name}`)
}
