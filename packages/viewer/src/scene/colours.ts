// The status colours of the map. style.css has the same ones for the page.
import { Color } from 'cesium'
import type { Role } from '@msp-live/model'

export const ROLE_COLOURS: Readonly<Record<Role, Color>> = {
  arriving: Color.fromCssColorString('#5fe08a'), departing: Color.fromCssColorString('#ff7ad9'), ground: Color.fromCssColorString('#ffb14a'),
  passing: Color.fromCssColorString('#9fc4e8'), vehicle: Color.fromCssColorString('#c9b8ff'),
}
export const SELECTED_COLOUR = Color.fromCssColorString('#ffe04a')

/** '#rrggbb', without the opacity. */
export const hexOf = ({ red, green, blue }: { red: number; green: number; blue: number }): string => new Color(red, green, blue).toCssHexString()
