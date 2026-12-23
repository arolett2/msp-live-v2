// Reads what a .glb says about itself, without drawing it. Used by the visuals check, model:add and model:check.
import { notBuilt } from '@msp-live/model'
import type { Vec3 } from '@msp-live/model'

export interface GlbFacts {
  bytes: number
  triangles: number
  min: Vec3; max: Vec3                 // in the file's own coordinates, node transforms applied
  lowPoints: Vec3[]                    // points within 5% of the height from the bottom, for guessing where wheels are
  nodes: string[]
  materials: string[]
}
export const readGlb = (file: Uint8Array): GlbFacts => notBuilt('readGlb') // throws BadPayload for anything it cannot read
