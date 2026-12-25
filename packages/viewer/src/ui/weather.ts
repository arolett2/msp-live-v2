// The wind in the top bar, with an arrow that shows on the map's own compass where it blows, and the whole report behind it.
import type { Parts } from '../parts.ts'
import { readPose } from '../scene/cesium.ts'
import { blowsToDeg, shortWeather, weatherLines, weatherOf, weatherSource } from '../state/weather.ts'
import { byId, make, setText, setTitle } from './elements.ts'

const REFRESH_MS = 1000

export function startWeather({ store, clock, widget, afterFrame }: Pick<Parts, 'store' | 'clock' | 'widget' | 'afterFrame'>): void {
  const button = byId('btnWeather'), text = byId('windText'), gusts = byId('gustText'), arrow = byId('windArrow'), rows = byId('weatherRows'), from = byId('weatherFrom')
  let toDeg: number | undefined, drawn = ''

  const draw = (): void => {
    const { state } = store, now = clock.now(), weather = weatherOf(state, now), sources = state.live?.sources ?? []
    toDeg = blowsToDeg(weather)
    arrow.toggleAttribute('hidden', toDeg === undefined)
    button.hidden = !weather
    if (!weather) {
      if (state.ui.popover === 'weather') store.setUi({ popover: undefined })
      return
    }
    const source = weatherSource(weather, sources, now), words = shortWeather(weather)
    // The arrow has the direction, and a narrow page has no room for the gusts. The whole is for the ear, and in the pop-up.
    const [speed, ...more] = words.replace(/^\d+° /, '').split(/(?=, )/)
    setText(text, speed!)
    setText(gusts, more.join(''))
    button.ariaLabel = `Weather: ${words}`
    setTitle(button, weather.state === 'known' ? `Weather at ${state.pack.shortName} · ${source}` : source)
    setText(from, source)
    const lines = weather.state === 'known' ? weatherLines(weather, state.pack, store.shown?.runwaysInUse ?? []) : [], key = JSON.stringify(lines)
    if (key === drawn) return          // so that a selection made to copy the report stays
    drawn = key
    rows.replaceChildren(...lines.flatMap(({ id, label, text, title }) => {
      const term = make('dt', 'w', label), value = make('dd', 'w', text)
      value.dataset['weather'] = id
      if (title !== undefined) value.title = title
      return [term, value]
    }))
  }

  let turned: string | undefined
  afterFrame.push(() => {
    if (toDeg === undefined) return
    const transform = `rotate(${(toDeg - readPose(widget.scene.camera).headingDeg).toFixed(1)} 12 12)`
    if (transform !== turned) arrow.setAttribute('transform', turned = transform)
  })

  store.on('info', draw)
  store.on('replay', draw)
  const refresh = (): void => {
    draw()
    clock.setTimer(refresh, REFRESH_MS)
  }
  refresh()
}
