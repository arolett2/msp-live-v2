// The status colours of the map. style.css has the same ones for the page.
import { Color } from 'cesium'
import type { Role } from '@msp-live/model'

// Frozen, because Cesium keeps colours by reference: whoever writes into one would repaint every aircraft that has it.
const shared = (css: string): Color => Object.freeze(Color.fromCssColorString(css))
export const ROLE_COLOURS: Readonly<Record<Role, Color>> = {
  arriving: shared('#5fe08a'), departing: shared('#ff7ad9'), ground: shared('#ffb14a'), passing: shared('#9fc4e8'), vehicle: shared('#c9b8ff'),
}
export const SELECTED_COLOUR = shared('#ffe04a')

/** '#rrggbb', without the opacity. */
export const hexOf = ({ red, green, blue }: { red: number; green: number; blue: number }): string => new Color(red, green, blue).toCssHexString()
