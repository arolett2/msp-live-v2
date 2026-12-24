// Takeoff Cam running. Lane 7B writes it; until then its button says that it is not built.
import { notBuilt } from '@msp-live/model'
import type { SubjectCameraRules } from './subject-camera.ts'
import { chooseDeparture, takeoffOffers, takeoffReplayStart } from './takeoff.ts'

export const takeoffRules: SubjectCameraRules = {
  camera: 'takeoff', direction: 'departure', button: 'btnTakeoff', prefersSelected: true,
  waitsFor: 'Waiting for the next aircraft to line up on a runway', nothingShown: 'That replay did not show a take-off',
  choose: chooseDeparture, offers: takeoffOffers, replayFrom: takeoffReplayStart,
  replayUntil: ({ t }) => t + 20_000,
  clipFrom: ({ t }) => t - 16_000,
  nobody: () => notBuilt('takeoffRules.nobody'),
  run: () => notBuilt('takeoffRules.run'),
}
