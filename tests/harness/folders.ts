import { notBuilt } from '@msp-live/model'

// A new empty folder under test-results/tmp/, removed after the test file ends. It is inside the repository so that a
// plugin copied there can still import '@msp-live/source-kit'.
export const temporaryFolder = (name: string): string => notBuilt('temporaryFolder')
export const repositoryRoot: string = decodeURIComponent(new URL('../../', import.meta.url).pathname)
