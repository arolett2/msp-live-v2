// The aircraft icons, seen from above, nose up. White, so that the status colour can be laid over them.
import type { AircraftKind } from '@msp-live/model'

const SIZE = 64
export const ICON_PX = 30              // the size a billboard of scale 1 is drawn at
export const ICON_ART = 0.9            // of that, the length of the shape

type Point = [x: number, y: number]
const HALF_LIGHT: Point[] = [[4, -12], [26, -8], [26, -1], [4, 0], [3, 16], [11, 20], [11, 24]]
const HALF_JET: Point[] = [[28, 8], [28, 14], [5, 7], [4, 20], [12, 26], [12, 30]]

const DRAW: Record<AircraftKind, (g: CanvasRenderingContext2D) => void> = {
  jet(g) {
    g.beginPath()
    g.moveTo(0, -29)
    g.quadraticCurveTo(5, -22, 5, -10)
    for (const [x, y] of HALF_JET) g.lineTo(x, y)
    g.lineTo(0, 27)
    for (const [x, y] of HALF_JET.toReversed()) g.lineTo(-x, y)
    g.lineTo(-5, -10)
    g.quadraticCurveTo(-5, -22, 0, -29)
    outlined(g)
  },
  light(g) {
    g.beginPath()
    g.moveTo(0, -24)
    for (const [x, y] of HALF_LIGHT) g.lineTo(x, y)
    for (const [x, y] of HALF_LIGHT.toReversed()) g.lineTo(-x, y)
    outlined(g)
  },
  heli(g) {
    g.beginPath()
    g.arc(0, -2, 9, 0, Math.PI * 2)
    g.rect(-2, 6, 4, 20)
    g.rect(-8, 24, 16, 3)
    outlined(g)
    g.lineWidth = 3
    g.strokeStyle = '#fff'
    g.beginPath()
    for (const side of [-1, 1]) { g.moveTo(24 * side, -26); g.lineTo(-24 * side, 22) } // the rotor
    g.stroke()
  },
  // A pickup: the windscreen is large and dark, so that also at 12 px it is plain which end is the front.
  vehicle(g) {
    g.lineWidth = 3
    g.strokeStyle = 'rgba(0,0,0,0.85)'
    g.beginPath()
    g.roundRect(-14, -28, 28, 56, [10, 10, 4, 4])
    outlined(g)
    g.fillStyle = 'rgba(0,0,0,0.8)'
    g.beginPath()
    for (const [x, y] of [[-11, -14], [11, -14], [9, -4], [-9, -4]] as Point[]) g.lineTo(x, y)
    g.fill()
    g.fillStyle = 'rgba(0,0,0,0.35)'
    g.fillRect(-9, 9, 18, 14)          // the bed
  },
}
function outlined(g: CanvasRenderingContext2D): void {
  g.closePath()
  g.stroke()
  g.fill()
}

export function drawIcon(kind: AircraftKind): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const g = canvas.getContext('2d')!
  g.translate(SIZE / 2, SIZE / 2)
  g.fillStyle = '#fff'
  g.strokeStyle = 'rgba(0,0,0,0.7)'
  g.lineWidth = 2.5
  g.lineJoin = 'round'
  DRAW[kind](g)
  return canvas
}
