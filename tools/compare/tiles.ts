// Made-up map tiles. The colour belongs to the place on Earth, so that a picture shows where the ground is, how large and
// which way round, whatever detail an app chose to load.
import { crc32, deflateSync } from 'node:zlib'

const SIZE = 256, BLOCK = 4            // px; squares of one colour are enough and 16 times less work
const BROADEST = 5, FINEST = 21        // waves from 1/32 of the world to about 14 m long, at MSP
const SHORTEST_PX = 16                 // a wave that is shorter than this in the tile is left out

const made = new Map<string, Buffer>()
/** The same picture for the same place, from either app. */
export function tilePicture(z: number, x: number, y: number): Buffer {
  const key = `${z}/${x}/${y}`, known = made.get(key)
  if (known) return known
  const cells = SIZE / BLOCK, rows = Buffer.alloc(SIZE * (1 + SIZE * 3))
  for (let row = 0; row < cells; row++) {
    const top = row * BLOCK * (1 + SIZE * 3)
    for (let column = 0; column < cells; column++) {
      const [r, g, b] = groundColour((x + (column + 0.5) / cells) / 2 ** z, (y + (row + 0.5) / cells) / 2 ** z, z)
      for (let i = 0; i < BLOCK; i++) rows.set([r, g, b], top + 1 + (column * BLOCK + i) * 3)
    }
    for (let i = 1; i < BLOCK; i++) rows.copy(rows, top + i * (1 + SIZE * 3), top, top + 1 + SIZE * 3)
  }
  const png = encodePng(SIZE, rows)
  made.set(key, png)
  return png
}

type Rgb = [number, number, number]
// `u` and `v`: Web Mercator, 0 to 1 east and south.
export function groundColour(u: number, v: number, zoom: number): Rgb {
  let light = 0, field = 0, waves = 0
  for (let k = BROADEST; k <= FINEST && SIZE * 2 ** (zoom - k) >= SHORTEST_PX; k++) {
    const turn = k * 2.4, along = (u * Math.cos(turn) + v * Math.sin(turn)) * 2 ** k, across = (v * Math.cos(turn) - u * Math.sin(turn)) * 2 ** k
    light += Math.sin(2 * Math.PI * along + k)
    field += Math.sin(2 * Math.PI * across + 2 * k)
    waves++
  }
  const scale = 1 / Math.sqrt(Math.max(1, waves))
  light *= scale; field *= scale
  const mix = (base: number, byLight: number, byField: number): number => Math.max(0, Math.min(255, Math.round(base + byLight * light + byField * field)))
  return [mix(118, 24, 16), mix(120, 24, -6), mix(98, 20, -14)]
}

// 8 bits, RGB; `rows` has a filter byte of 0 before each row.
function encodePng(size: number, rows: Buffer): Buffer {
  const chunk = (kind: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]), length = Buffer.alloc(4), sum = Buffer.alloc(4)
    length.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4)
  header.set([8, 2], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
