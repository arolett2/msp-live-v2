import { notBuilt } from '@msp-live/model'

// A new empty folder under test-results/tmp/, removed after the test file ends. It is inside the repository so that a
// plugin copied there can still import '@msp-live/source-kit'.
export const temporaryFolder = (name: string): string => notBuilt('temporaryFolder')
// The viewer's own pages, built once for each test process. From step 5.
export const builtPages = (): Promise<string> => notBuilt('builtPages')
export const repositoryRoot: string = decodeURIComponent(new URL('../../', import.meta.url).pathname)
