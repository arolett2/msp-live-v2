// Bundles the three pages into `outDir` with esbuild and copies public/ beside them. Under a second; the server runs it
// at start, so a fresh clone needs no build step. Reads and writes files, so it is not part of src/index.ts.
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = fileURLToPath(new URL('.', import.meta.url))
const ENTRIES = ['main', 'main-ground', 'main-models']

export async function buildViewer(outDir: string): Promise<void> {
  await mkdir(outDir, { recursive: true }) // else both of the parts below make it, and one may fail with EEXIST
  const [{ metafile }] = await Promise.all([
    build({
      entryPoints: ENTRIES.map((name) => join(here, 'src', `${name}.ts`)).filter((file) => existsSync(file)),
      outdir: outDir, chunkNames: 'chunks/[name]-[hash]',
      bundle: true, format: 'esm', splitting: true, minify: true, target: 'es2022', logLevel: 'warning',
      // Where Cesium finds its workers and pictures, which the server gives from Cesium's own package.
      define: { CESIUM_BASE_URL: '"/cesium/"' },
      metafile: true,
    }),
    cp(join(here, 'public'), outDir, { recursive: true }),
  ])
  // What the pages share, and what they load on demand, has a new name after each change. The old ones go now and not
  // before, so that two servers which start together do not take each other's away.
  const made = new Set(Object.keys(metafile.outputs).map((file) => basename(file))), chunks = join(outDir, 'chunks')
  for (const file of await readdir(chunks)) if (!made.has(file)) await rm(join(chunks, file), { force: true })
}
