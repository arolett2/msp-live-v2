import type { AcceptedPosition } from '@msp-live/model'
import { FT_M } from '@msp-live/model'

export const verticalMps = (position: Pick<AcceptedPosition, 'verticalRateFpm'>): number => ((position.verticalRateFpm ?? 0) * FT_M) / 60
