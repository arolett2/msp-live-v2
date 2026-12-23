// Bundles the three pages into `outDir` with esbuild and copies public/ beside them. Under a second; the server runs it
// at start, so a fresh clone needs no build step. Reads and writes files, so it is not part of src/index.ts.
import { notBuilt } from '@msp-live/model'

export function buildViewer(outDir: string): Promise<void> { return notBuilt('buildViewer') }
