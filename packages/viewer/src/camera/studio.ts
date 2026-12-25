// What the three cameras share while they run: one film at a time, inside a CameraSession, with its shots, cuts, captions
// and record. A runner decides what is next; everything here only carries it out. This file also says what "back to
// how it was" means on this page.
import { Cartesian3, Matrix4 } from 'cesium'
import type { AircraftId, Flight, Ms } from '@msp-live/model'
import { createField, localTimeWords } from '@msp-live/model'
import type { DrawnPose, MotionFrame } from '@msp-live/motion'
import type { Parts } from '../parts.ts'
import type { OpenReplay, Replay, ReplayPlace } from '../replay/controller.ts'
import { lensOf, readPose } from '../scene/cesium.ts'
import type { FrameInfo } from '../scene/frame.ts'
import { nameOf } from '../state/list.ts'
import type { FilmState, Traffic } from '../state/store.ts'
import type { FilmReport } from '../testing/surface.ts'
import { createCaptions } from '../ui/captions.ts'
import type { Badge, LowerThird } from '../ui/captions.ts'
import { byId } from '../ui/elements.ts'
import type { Looker } from './by-hand.ts'
import type { CameraMoves } from './move.ts'
import type { CameraSubject, EndReason } from './pose.ts'
import { createCameraSession } from './session.ts'
import type { SessionHandle, SessionInput, ViewerSnapshot } from './session.ts'
import { createShots, filmedLength } from './shots.ts'
import type { ShotSubject, Shots } from './shots.ts'

/** Decides what a film shows. Both are called by the frame, from the first one after `run` until the film ends. */
export interface Runner {
  /** Every frame, when this frame's places are known and before the camera moves. */
  step(frame: FrameInfo): void
  /** The lower third: after each cut, and four times a second. Undefined for none. */
  words(): LowerThird | undefined
}

export interface Subject extends CameraSubject {
  /** As last reported. When the server lets it go, the last one it had. */
  readonly flight: Flight
  /** Undefined once motion has let it go too: 20 s after its last report, or 45 s when it may coast. */
  readonly pose: DrawnPose | undefined
}

export interface Shot {
  name: string                         // for the record and #demo[data-shot]
  close: boolean                       // as in FilmState
  inset?: string                       // 'shot 2/4 · side'
  branch?: string                      // the Tour's
  distanceM?(): number                 // to the threshold, for the record, at the moment of the cut
  noDip?: true                         // the picture goes on: no cut that has to be hidden
}

/** One camera while it runs. */
export interface Film {
  /** It has ended, or only its end card is still to be seen. A runner has nothing left to do. */
  readonly over: boolean
  readonly startedAt: Ms               // the shown clock at the first shot
  /** The shot on screen, '' before the first. */
  readonly shot: string
  readonly cutting: boolean
  readonly subject: Subject | undefined
  readonly shots: Shots
  /** Begins to call the runner. Another one takes the place of the last. */
  run(runner: Runner): void
  /** Whom it films from the next cut on. Only an arrival may coast through a gap in its reports. */
  aim(subject: { aircraftId: AircraftId; runway: string; mayCoast: boolean } | undefined): void
  /** For `Shots`: the subject in this frame. */
  who(): ShotSubject | undefined
  /** To the next shot, through a dip to dark. `place` begins it, at the darkest moment; not before, or the old picture
   * jumps. The first shot begins at once, out of the dark. Does nothing during a cut. */
  cut(shot: Shot, place: () => void): void
  /** The same dip within one shot: the camera goes elsewhere, and the record knows of nothing new. */
  dip(place: () => void): void
  caption(text: string): void
  /** Instead of the badge for made-up or replayed traffic, which is there by itself. */
  badge(badge: Badge | undefined): void
  /** A replay for this film alone. The viewer's own one comes back afterwards. */
  openReplay(options: OpenReplay): Promise<boolean | undefined>
  closeReplay(): void
  readonly inOwnReplay: boolean
  /** Its own end. The words stay for so long, over the last shot; then everything is as it was. */
  finish(reason: EndReason, words: string, forMs: Ms): void
  /** At once, without words. */
  end(reason: EndReason): Promise<void>
}

export interface Studio {
  readonly film: Film | undefined      // the one on screen, its end card included
  /** `replay`: where the viewer's replay was, if it has been moved for this film already. */
  begin(camera: FilmState['camera'], options: { letterbox: boolean; replay?: ReplayPlace | undefined }): Promise<Film>
  /** In the 'camera' step of a frame, after the moves between views. */
  step(frame: FrameInfo): void
  handleInput(input: SessionInput): boolean
  /** The viewer's hand in Arrival and Takeoff Cam. The film goes on meanwhile: its shots, words and end card. */
  readonly looker: Looker
  /** For motion, before this frame's places are worked out. */
  readonly filmed: MotionFrame['filmed']
  /** For the layers: the traffic with the subject in it, also after the server has let that go. */
  shown(): Traffic | undefined
  /** Of the last film, until the next one starts. For tests. */
  readonly report: FilmReport | undefined
  readonly restoring: boolean
  settled(): Promise<void>             // see CameraSession
}

export type StudioParts = Pick<Parts, 'store' | 'clock' | 'shown' | 'widget' | 'motion'> & {
  moves: Pick<CameraMoves, 'moveTo' | 'openView' | 'moving'>
  replay: Replay
  firstView: string
}

const DIP_MS = 250, WORDS_MS = 250
const TURN_DEG_PER_PX = 0.25

export function createStudio({ store, clock, shown, widget, motion, moves, replay, firstView }: StudioParts): Studio {
  const { camera, screenSpaceCameraController: hand } = widget.scene, { pack } = store.state
  const captions = createCaptions(), shots = createShots(camera, createField(pack.center))
  let film: ReturnType<typeof createFilm> | undefined, report: FilmReport | undefined
  let dip: { passedMs: number; atDark?: (() => void) | undefined } | undefined

  // ---------------------------------------------------------------- how it was, and back to it

  let ownReplay = false                // what plays now, or is on its way, belongs to the film
  let replayBefore: ReplayPlace | undefined
  // Round whom Follow turned, seen from the aircraft: it goes on moving meanwhile.
  const followedFrom = new WeakMap<ViewerSnapshot, Cartesian3>()
  let followFrom: Cartesian3 | undefined
  let restoring = false

  function capture(): ViewerSnapshot {
    const { hovered: _, ...ui } = store.state.ui, place = replayBefore ?? replay.place(), focus = document.activeElement?.id
    const snapshot: ViewerSnapshot = { camera: readPose(camera), ui, address: location.hash, ...(place ? { replay: place } : {}), ...(focus ? { focus } : {}) }
    if (ui.following && isTied()) followedFrom.set(snapshot, camera.position.clone())
    return snapshot
  }
  const isTied = (): boolean => !Matrix4.equals(camera.transform, Matrix4.IDENTITY)
  const isSame = (a: ReplayPlace | undefined, b: ReplayPlace | undefined): boolean =>
    a?.at === b?.at && a?.rate === b?.rate && a?.playing === b?.playing && a?.simulation === b?.simulation && a?.flight?.id === b?.flight?.id

  async function restore(snapshot: ViewerSnapshot, { toFirstView, durationMs }: { toFirstView: boolean; durationMs: number }): Promise<void> {
    restoring = true
    try {
      if (!snapshot.replay) replay.close()
      else if (ownReplay || !isSame(snapshot.replay, replay.place())) {
        // Without it the traffic on screen would be the film's. Live is better, and the page says that it is live.
        if (!await replay.open(snapshot.replay).catch(() => false)) replay.close()
      }
      ownReplay = false
      const { ui } = snapshot, selected = ui.selected !== undefined && store.shown?.flights.has(ui.selected) ? ui.selected : undefined
      store.setUi({
        ...ui, selected, following: selected !== undefined && !toFirstView && ui.following, activeView: ui.activeView,
        popover: ui.popover === 'offer' ? undefined : ui.popover,
        hudHidden: store.state.ui.hudHidden, // no camera touches it, and U and 'Hide HUD' work during one
      })
      if (location.hash !== snapshot.address) history.replaceState(null, '', snapshot.address || location.pathname + location.search)
      const focus = snapshot.focus === undefined ? undefined : document.getElementById(snapshot.focus)
      if (focus && focus !== document.activeElement) focus.focus({ preventScroll: true })
      if (toFirstView) {
        moves.openView(firstView)
        store.setUi({ panelSmall: ui.panelSmall }) // which opening a view makes small
      } else {
        lensOf(camera).fov = (snapshot.camera.fovDeg * Math.PI) / 180
        if (store.state.ui.following) followFrom = followedFrom.get(snapshot)
        else moves.moveTo(snapshot.camera, durationMs) // the lit view stays lit
      }
      // Follow is back within two frames. A turn of the wheel before that would zoom from where the film has left the camera.
      const latest = clock.now() + durationMs
      while (moves.moving || (followFrom && clock.now() < latest)) await new Promise<void>((resolve) => clock.setTimer(resolve, 50))
    } finally { restoring = false }
  }

  const session = createCameraSession({
    capture, restore,
    setFilm(state, look) {
      store.set({ film: state })
      captions.film(state, look?.letterbox)
      hand.enableInputs = state === undefined
      if (state) return
      film?.leave('left')
      film = undefined
      shots.stop()
      // The controls and the middle of the picture come back in one frame: out of the dark, as at the start.
      dip = { passedMs: DIP_MS / 2 }
    },
  })

  // ---------------------------------------------------------------- one film

  function createFilm(name: FilmState['camera'], handle: SessionHandle) {
    let over = false, startedAt = shown.now(), shot = '', wordsIn = 0
    let looking = false, inset = '', placeShot = (): void => {} // the viewer's hand has the camera; what the film would show
    let stays: EndReason | undefined   // it is over, but the viewer goes on looking
    let runner: Runner | undefined, badge: Badge | undefined
    let subject: { aircraftId: AircraftId; name: string; runway: string; mayCoast: boolean; flight: Flight } | undefined
    const wait: { cancel(): void } = { cancel() {} }

    const drawBadge = (): void => {
      const { replay: open } = store.state, simulated = store.shown?.simulated === true
      captions.badge(badge ?? (open ? { text: `${simulated ? 'SIMULATED ' : ''}REPLAY ${localTimeWords(shown.now(), pack.timeZone, 'clock')}`, simulated } : simulated ? { text: 'SIMULATED', simulated } : undefined))
    }
    const write = (): void => {
      wordsIn = WORDS_MS
      if (!over || stays) captions.lowerThird(runner?.words())
      drawBadge()
    }
    const drawInset = (): void => captions.inset(!over && looking ? 'your view' : over ? '' : inset)
    const self = {
      get over() { return over || handle.ended },
      get startedAt() { return startedAt },
      get shot() { return shot },
      get cutting() { return dip !== undefined },
      get subject(): Subject | undefined { return subject && { ...subject, pose: motion.drawn.get(subject.aircraftId) } },
      shots,
      run(next: Runner) { runner = next },
      aim(next: { aircraftId: AircraftId; runway: string; mayCoast: boolean } | undefined) {
        const flight = next && store.shown?.flights.get(next.aircraftId)
        subject = next && flight && { ...next, name: nameOf(flight), flight }
      },
      who(): ShotSubject | undefined {
        const pose = subject && motion.drawn.get(subject.aircraftId)
        return subject && pose && { pose, lengthM: filmedLength(store.state.catalog.info(subject.flight.typeCode?.value, subject.flight.category?.value)) }
      },
      cut(next: Shot, place: () => void) {
        if (self.over || (dip && shot)) return
        const first = !shot, change = (): void => {
          if (self.over) return
          const at = shown.now()
          if (first) report = { camera: name, shot: next.name, cutting: false, startedAt: startedAt = at, shots: [] }
          shot = next.name
          report = {
            ...report!, shot, shots: [...report!.shots, { name: shot, at, ...(next.branch ? { branch: next.branch } : {}), ...(next.distanceM ? { distanceM: next.distanceM() } : {}) }],
          }
          delete report.subject
          if (subject) report.subject = subject.aircraftId
          handle.setShot({ camera: name, shot, close: next.close, ...(subject ? { subject: subject.aircraftId } : {}) })
          inset = next.inset ?? ''
          drawInset()
          placeShot = place
          if (!looking) place()
          write()
        }
        if (!first && !next.noDip && !looking) { dip = { passedMs: 0, atDark: change }; return }
        if (first) dip = { passedMs: DIP_MS / 2 }
        change()
      },
      dip(place: () => void) {
        if (!self.over && !dip) dip = { passedMs: 0, atDark: () => { if (!self.over) place() } }
      },
      // The overlay may be another film's by now.
      caption(text: string) { if (!self.over) captions.caption(text) },
      badge(next: Badge | undefined) {
        if (self.over) return
        badge = next
        drawBadge()
      },
      openReplay(options: OpenReplay) {
        ownReplay = true
        return replay.open(options)
      },
      closeReplay: () => replay.close(),
      get inOwnReplay() { return ownReplay },
      finish(reason: EndReason, words: string, forMs: Ms) {
        if (self.over) return
        over = true
        report = { ...(shot ? report! : { camera: name, shot, cutting: false, startedAt, shots: [] }), ended: { reason, at: shown.now(), card: words } }
        captions.lowerThird(undefined)
        drawInset()
        if (reason === 'nothing-shown') captions.caption(words)
        else { captions.caption(''); captions.endCard(words, reason) }
        wait.cancel = clock.setTimer(() => {
          if (!looking || !self.subject?.pose) return void self.end(reason)
          stays = reason               // whoever looks around is not sent away. Esc or a button, or when it is gone
          captions.endCard('')
          write()
        }, forMs)
      },
      end: (reason: EndReason) => handle.end(reason),

      get canLook() { return name !== 'tour' && shot !== '' && !handle.ended },
      get looking() { return looking },
      look(): boolean {
        if (looking) return true
        if (!self.canLook || !shots.hold(self.who)) return false
        looking = true
        captions.byHand(true)
        drawInset()
        return true
      },
      backToFilm(): void {
        if (!looking) return
        if (stays) return void self.end(stays)
        const before = dip?.atDark, back = (): void => {
          before?.()
          if (handle.ended || !looking) return
          looking = false
          shots.letGo()
          placeShot()
          captions.byHand(false)
          drawInset()
        }
        if (before) dip!.atDark = back
        else dip = { passedMs: 0, atDark: back }
      },

      /** It is gone, by whatever way. The record is this film's only from its first shot on. */
      leave(reason: 'left' | 'replaced') {
        wait.cancel()
        if (shot && report && !report.ended) report = { ...report, ended: { reason, at: shown.now() } }
      },
      step(frame: FrameInfo) {
        if (subject) subject = { ...subject, flight: store.shown?.flights.get(subject.aircraftId) ?? subject.flight }
        if (!over) runner?.step(frame)
        if (stays && !self.subject?.pose) return void self.end(stays)
        if ((wordsIn -= frame.realElapsedMs) <= 0) write()
      },
      get filmed(): MotionFrame['filmed'] { return subject && { aircraftId: subject.aircraftId, mayCoast: subject.mayCoast, runway: subject.runway } },
    }
    return self
  }

  function stepDip(realElapsedMs: number): void {
    if (!dip) return
    dip.passedMs += realElapsedMs
    const share = dip.passedMs / DIP_MS, { atDark } = dip
    if (share >= 0.5 && atDark) {
      dip.atDark = undefined
      atDark()
    }
    captions.dip(share < 0.5 ? share * 2 : Math.max(0, 2 - share * 2))
    if (share >= 1) dip = undefined
  }

  byId('filmView').addEventListener('click', () => film?.backToFilm())
  byId('filmExit').addEventListener('click', () => void film?.end('left'))

  let withSubject: { traffic: Traffic; flight: Flight; both: Traffic } | undefined
  return {
    get film() { return film },
    async begin(camera, { letterbox, replay: place }) {
      replayBefore = place
      try {
        const handle = await session.begin({ camera, shot: 'waiting', close: false }, { letterbox })
        film?.leave('replaced')
        shots.stop()
        return film = createFilm(camera, handle)
      } finally { replayBefore = undefined }
    },
    step(frame) {
      if (followFrom && (isTied() || !store.state.ui.following)) {
        if (isTied()) camera.lookAtTransform(camera.transform, followFrom)
        followFrom = undefined
      }
      stepDip(frame.realElapsedMs)
      if (!film) return
      hand.enableInputs = false        // a move between views that ends would give it back
      film.step(frame)
      shots.step(frame.realElapsedMs)
    },
    handleInput: (input) => session.handleInput(input),
    looker: {
      get active() { return film?.canLook === true },
      turn(rightPx, downPx) { if (film?.look()) shots.turn(rightPx * TURN_DEG_PER_PX, downPx * TURN_DEG_PER_PX) },
      zoom(factor) { if (film?.look()) shots.zoom(factor) },
    },
    get filmed() { return film?.filmed },
    shown() {
      const traffic = store.shown, flight = film?.subject?.flight
      if (!traffic || !flight || traffic.flights.has(flight.aircraftId)) return traffic
      if (withSubject?.traffic !== traffic || withSubject.flight !== flight) {
        withSubject = { traffic, flight, both: { ...traffic, flights: new Map(traffic.flights).set(flight.aircraftId, flight) } }
      }
      return withSubject.both
    },
    get report() { return report && { ...report, cutting: dip !== undefined && !report.ended, ...(film?.looking ? { byHand: true as const } : {}) } },
    get restoring() { return restoring },
    settled: () => session.settled(),
  }
}
