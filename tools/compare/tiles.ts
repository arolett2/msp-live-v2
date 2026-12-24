// Made-up map tiles. The colour belongs to the place on Earth, so that a picture shows where the ground is, how large and
// which way round, whatever detail an app chose to load.
import { crc32, deflateSync } from 'node:zlib'

const SIZE = 64                        // px. The map counts a tile as 256 wide, so these are drawn four times as large
const WAVES = [5, 7, 9, 11, 13, 15, 17, 19, 21] // from 1/32 of the world to about 14 m long, at MSP
const SHORTEST_PX = 4                  // a wave that is shorter than this in the tile is left out

const made = new Map<string, Buffer>()
/** The same picture for the same place, from either app. */
export function tilePicture(z: number, x: number, y: number): Buffer {
  const key = `${z}/${x}/${y}`, known = made.get(key)
  if (known) return known
  const rows = Buffer.alloc(SIZE * (1 + SIZE * 3)), colourAt = groundColours(z)
  for (let row = 0; row < SIZE; row++) for (let column = 0; column < SIZE; column++) {
    rows.set(colourAt((x + (column + 0.5) / SIZE) / 2 ** z, (y + (row + 0.5) / SIZE) / 2 ** z), row * (1 + SIZE * 3) + 1 + column * 3)
  }
  const png = encodePng(SIZE, rows)
  made.set(key, png)
  return png
}

type Rgb = [number, number, number]
/** The colour of a place, with the detail that a zoom can show. `u` and `v`: Web Mercator, 0 to 1 east and south. */
export function groundColours(zoom: number): (u: number, v: number) => Rgb {
  const waves = WAVES.filter((k) => SIZE * 2 ** (zoom - k) >= SHORTEST_PX).map((k) => ({ k, east: 2 * Math.PI * Math.cos(k * 2.4) * 2 ** k, south: 2 * Math.PI * Math.sin(k * 2.4) * 2 ** k }))
  const scale = 1 / Math.sqrt(Math.max(1, waves.length))
  return (u, v) => {
    let light = 0, field = 0
    for (const { k, east, south } of waves) {
      light += scale * Math.sin(u * east + v * south + k)
      field += scale * Math.sin(v * east - u * south + 2 * k)
    }
    const mix = (base: number, byLight: number, byField: number): number => Math.max(0, Math.min(255, Math.round(base + byLight * light + byField * field)))
    return [mix(118, 24, 16), mix(120, 24, -6), mix(98, 20, -14)]
  }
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
