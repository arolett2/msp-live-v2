// What both pages say about listening. The player belongs to its provider: this page can neither start it nor hear it.
import type { ExternalLink } from '@msp-live/model'

const hostOf = (url: string): string => new URL(url).host.replace(/^www\./, '')

/** Browsers hold back the sound of a page that nobody has clicked in yet, so a player may open silent. And a provider
 * renames its channels, while a player with an old name looks the same and stays silent; its own list has the new names. */
export function listenAdvice(icao: string, links: ExternalLink[]): string {
  const hosts = links.filter(({ kind }) => kind === 'audio').map(({ url }) => hostOf(url))
  const list = links.find(({ kind, url }) => kind === 'page' && hosts.includes(hostOf(url)))
  return `Press Play there, and check that it shows ${icao}. Still silent? The channel may be quiet or gone; the app cannot tell which.${list ? ` "${list.label}" has the current ones.` : ''}`
}
