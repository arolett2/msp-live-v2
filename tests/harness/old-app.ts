import { notBuilt } from '@msp-live/model'

// Private tests only. Copies OLD_APP without its data folder and with a link to its installed packages, into a
// temporary folder outside the repository, and starts it there on a free port with BOARD=0, FEED_URLS set to
// `feedUrl` and HISTORY_DIR in the same temporary folder. Never runs it in place.
export interface OldApp { url: string; folder: string; close(): Promise<void> }
export const startOldApp = (options: { feedUrl: string }): Promise<OldApp> => notBuilt('startOldApp')
export const oldAppFile = (path: string): string => notBuilt('oldAppFile') // to read a recording; throws when OLD_APP is not set
