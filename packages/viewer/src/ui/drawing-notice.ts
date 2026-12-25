// Says in plain words that there is no 3D picture, or that it stands still: that one looks as if it were live. Cesium's own
// panel for this is written for programmers.
import { byId, setText } from './elements.ts'

const WORDS = {
  none: ['The 3D picture could not start', 'The usual reason is that graphics acceleration (WebGL) is off or missing in this browser. Turn it on in the browser’s settings, or try another browser. The ground map works without it.'],
  stopped: ['The 3D picture has stopped', 'What it shows is no longer up to date. Reload the page to start it again. If it keeps stopping, try another browser.'],
} as const

export function sayDrawing(state: keyof typeof WORDS): void {
  const [title, text] = WORDS[state]
  setText(byId('drawingTitle'), title)
  setText(byId('drawingText'), text)
  byId('drawing').hidden = false
  byId('drawingReload').onclick = () => location.reload()
}
