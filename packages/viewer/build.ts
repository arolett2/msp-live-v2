// Bundles the three pages into `outDir` with esbuild and copies public/ beside them. Under a second; the server runs it
// at start, so a fresh clone needs no build step. Reads and writes files, so it is not part of src/index.ts.
import { existsSync } from 'node:fs'
import { cp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = fileURLToPath(new URL('.', import.meta.url))
const ENTRIES = ['main', 'main-ground', 'main-models']

export async function buildViewer(outDir: string): Promise<void> {
  // What the pages share, and what they load on demand, gets a new name with each change; the old ones must go.
  await rm(join(outDir, 'chunks'), { recursive: true, force: true })
  await Promise.all([
    cp(join(here, 'public'), outDir, { recursive: true }),
    build({
      entryPoints: ENTRIES.map((name) => join(here, 'src', `${name}.ts`)).filter((file) => existsSync(file)),
      outdir: outDir, chunkNames: 'chunks/[name]-[hash]',
      bundle: true, format: 'esm', splitting: true, minify: true, target: 'es2022', logLevel: 'warning',
      // Where Cesium finds its workers and pictures, which the server gives from Cesium's own package.
      define: { CESIUM_BASE_URL: '"/cesium/"' },
    }),
  ])
}
