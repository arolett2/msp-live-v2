// The Tour running. Lane 7C writes it; until then its button says that it is not built.
import { notBuilt } from '@msp-live/model'
import type { Film, Runner, StudioParts } from './studio.ts'

export function runTour(film: Film, parts: StudioParts): Runner { return notBuilt('runTour') }
