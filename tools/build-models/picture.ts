// A picture that is painted with shapes, and written as a PNG: the colour, gloss and metal of a model's skin.
import { crc32, deflateSync } from 'node:zlib'
import type { Colour } from './parts.ts'
import type { Vec2 } from './skin.ts'

export interface Paint { colour?: Colour /* linear, 0 to 1 */; rough?: number; metal?: number; opacity?: number }
const LAYERS = 5, FINE = 4 // red, green, blue, roughness, metal; steps in a pixel for smooth edges

export class Picture {
  readonly width: number
  readonly height: number
  readonly data: Float32Array
  constructor(width: number, height: number) { this.width = width; this.height = height; this.data = new Float32Array(width * height * LAYERS).fill(1) }

  /** Fills a shape. Its points are in pixels. */
  fill(points: Vec2[], paint: Paint): void {
    const ys = points.map(([, y]) => y), first = Math.max(0, Math.floor(Math.min(...ys))), last = Math.min(this.height - 1, Math.floor(Math.max(...ys))), covered = new Float32Array(this.width)
    for (let row = first; row <= last; row++) {
      covered.fill(0)
      let from = this.width, to = -1
      for (let k = 0; k < FINE; k++) {
        const y = row + (k + 0.5) / FINE, cuts: number[] = []
        points.forEach(([x1, y1], i) => { const [x2, y2] = points[(i + 1) % points.length]!; if (y1 <= y !== y2 <= y) cuts.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1)) })
        cuts.sort((a, b) => a - b)
        for (let i = 0; i + 1 < cuts.length; i += 2) {
          const left = Math.max(0, cuts[i]!), right = Math.min(this.width, cuts[i + 1]!)
          for (let x = Math.floor(left); x < right; x++) covered[x]! += (Math.min(right, x + 1) - Math.max(left, x)) / FINE
          if (right > left) { from = Math.min(from, Math.floor(left)); to = Math.max(to, Math.ceil(right) - 1) }
        }
      }
      for (let x = from; x <= to; x++) this.#blend(row * this.width + x, paint, covered[x]!)
    }
  }
  /** A line through points. Where two stretches meet it is no darker. */
  line(points: Vec2[], width: number, paint: Paint): void {
    const covered = new Map<number, number>(), reach = width / 2 + 0.5
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i - 1]!, [x2, y2] = points[i]!, dx = x2 - x1, dy = y2 - y1, square = dx * dx + dy * dy || 1
      for (let y = Math.max(0, Math.floor(Math.min(y1, y2) - reach)); y < Math.min(this.height, Math.max(y1, y2) + reach); y++) for (let x = Math.max(0, Math.floor(Math.min(x1, x2) - reach)); x < Math.min(this.width, Math.max(x1, x2) + reach); x++) {
        const px = x + 0.5 - x1, py = y + 0.5 - y1, t = Math.max(0, Math.min(1, (px * dx + py * dy) / square)), share = Math.min(1, width, reach - Math.hypot(px - t * dx, py - t * dy)), pixel = y * this.width + x
        if (share > (covered.get(pixel) ?? 0)) covered.set(pixel, share)
      }
    }
    for (const [pixel, share] of covered) this.#blend(pixel, paint, share)
  }
  box(x: number, y: number, width: number, height: number, paint: Paint): void { this.fill([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], paint) }

  #blend(pixel: number, { colour, rough, metal, opacity = 1 }: Paint, covered: number): void {
    const { data } = this, i = pixel * LAYERS, share = Math.min(1, covered) * opacity
    if (colour) for (let k = 0; k < 3; k++) data[i + k]! += (colour[k]! - data[i + k]!) * share
    if (rough !== undefined) data[i + 3]! += (rough - data[i + 3]!) * share
    if (metal !== undefined) data[i + 4]! += (metal - data[i + 4]!) * share
  }

  /** Smaller by a whole number of times. The simple model uses the same picture so, and has the same colours. */
  reduced(by: number): Picture {
    const small = new Picture(this.width / by, this.height / by)
    for (let y = 0; y < small.height; y++) for (let x = 0; x < small.width; x++) for (let k = 0; k < LAYERS; k++) {
      let sum = 0
      for (let j = 0; j < by; j++) for (let i = 0; i < by; i++) sum += this.data[((y * by + j) * this.width + x * by + i) * LAYERS + k]!
      small.data[(y * small.width + x) * LAYERS + k] = sum / by / by
    }
    return small
  }
  colourPng(): Buffer {
    // Most places have the colour of the one before, and a power takes long.
    const last = [NaN, NaN, NaN], made = [0, 0, 0]
    return this.#png((i, k) => {
      const v = this.data[i + k]!
      if (v !== last[k]) { last[k] = v; made[k] = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055 }
      return made[k]!
    })
  }
  /** As glTF wants it: green is roughness, blue is metal. */
  surfacePng(): Buffer { return this.#png((i, k) => (k === 0 ? 1 : this.data[i + 2 + k]!)) }

  #png(value: (at: number, channel: number) => number): Buffer {
    const row = this.width * 3, rows = Buffer.alloc((row + 1) * this.height), plain = Buffer.alloc(row * this.height)
    for (let p = 0; p < this.width * this.height; p++) for (let k = 0; k < 3; k++) plain[p * 3 + k] = Math.round(value(p * LAYERS, k) * 255)
    // Each row is written as its difference from the one above or the pixel before, whichever leaves less.
    const above = Buffer.alloc(row), before = Buffer.alloc(row)
    for (let y = 0; y < this.height; y++) {
      let aboves = 0, befores = 0
      for (let i = 0, at = y * row; i < row; i++, at++) {
        const v = plain[at]!
        above[i] = v - (y ? plain[at - row]! : 0)
        before[i] = v - (i >= 3 ? plain[at - 3]! : 0)
        if (above[i] !== (i >= 3 ? above[i - 3] : 0)) aboves++
        if (before[i] !== (i >= 3 ? before[i - 3] : 0)) befores++
      }
      const isAbove = aboves <= befores
      rows[y * (row + 1)] = isAbove ? 2 : 1
      ;(isAbove ? above : before).copy(rows, y * (row + 1) + 1)
    }
    const chunk = (kind: string, data: Buffer): Buffer => {
      const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]), length = Buffer.alloc(4), sum = Buffer.alloc(4)
      length.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body))
      return Buffer.concat([length, body, sum])
    }
    const header = Buffer.alloc(13)
    header.writeUInt32BE(this.width, 0); header.writeUInt32BE(this.height, 4); header.set([8, 2], 8) // 8 bits, RGB
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
  }
}
