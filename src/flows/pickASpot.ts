// Pick a spot, on the wire. docs/CONTEXT.md "Pick a spot and the wire" + "Pick a spot screens",
// Figma "'Pick a spot' Feature - Wire ON".
//   1 · Tap a zone on the Operate map (big zones on the zone map and middle zoom, small zones zoomed in).
//       It shows as Selected zone, Tapped, with the green destination dot on the wire. Action toast: Allow?
//   2 · Allow: the zone turns Confirming (solid teal). + and − lock and the map zooms to the route.
//       Loading toast "Push the joystick forward to move." (hold W).
//   3 · Machine descending (only if the machine is raised and has to fold: big zones, or a small zone in another big zone).
//   4 · Driving along the wire while the joystick is held.
//   5 · Arrived: the cab zone moves to the picked zone. Success toast "Done configuring."
// Not built yet (they need a moving boom): unfolding and telescoping the boom into the zone.
import { startStraight, straightTo, advanceStraight, straightWireS, clearStraight } from '../scene/straightRoute'
import { releaseJoystickFirst } from '../keys'
import { useSim, NO_PICK, type PickState, type ToastData } from '../store'
import { joystickHeld, joystickPicture, pushJoystickToast } from './tablet'
import { isDismounted } from '../store'
import { ROOF_OUTLINE } from '../scene/siteLayout'
import { isInside, edgeDistance } from '../scene/roofShape'
import { nearestOnWire, bestRoute, routeLength, poseOnWire, JUNCTION_S } from '../scene/wireTrack'
import { BRANCH, ROOF_ITEMS } from '../scene/siteLayout'
import { zoneAt, zoneCenterOnRoof, zoneRects, bigZoneOf, sameZone, BIG_ZONE_M, type Zone, type ZoneKind } from '../scene/zones'
import { foldStep } from './machineControl'
import { restrictions } from './alerts'
import joystick from '../assets/hmi/toast-joystick.svg'
import descending from '../assets/hmi/toast-machine-descending.svg'
import ascending from '../assets/hmi/toast-machine-ascending.svg'
import { askRetract, movementLocked, reverseOutriggers, setTabletCancel } from './outriggers'
import { cancelRun, runIsMoving } from './materialRun'
import { boomTarget, startBoomMove, boomStep, type BoomTarget } from './boomReach'
import { cabSpeed } from './alerts'
import { MACHINE_SCALE } from '../scene/machineSpec'

const TOAST = 'pick-a-spot'
/** How fast the machine drives itself along the wire, m/s (placeholder, about 6.5 mph). */
const PICK_SPEED = 3
/** How fast the cab moves when the boom moves itself, real m/s (the same as by hand). */
const BOOM_SPEED = 0.8
const CREEP_SPEED = 0.5
const PICK_ACCEL = 2
const PICK_BRAKE = 5
const DONE_TOAST_MS = 4000

let speed = 0 // m/s along the route
let lastTick = 0 // when the last frame ran (ms), so timing follows the real clock

const clearOwnToast = () => {
  useSim.getState().clearToast(TOAST)
}

/** Which zones can be picked at each Operate zoom level. */
// Big zones on the zone map, small zones at the middle zoom and zoomed in (Hanne, 2026-11-25).
export const zoneKindForZoom = (zoom: 1 | 2 | 3): ZoneKind => (zoom === 1 ? 'big' : 'small')

/** A tap on the Operate map at world point (x, z). */
export function tapMap(x: number, z: number, zoom: 1 | 2 | 3) {
  if (movementLocked()) return
  const s = useSim.getState()
  if (runIsMoving(s.run.phase)) return
  if (s.pick.phase !== 'idle' && s.pick.phase !== 'tapped') return
  if (!isInside(ROOF_OUTLINE, x, z)) return
  const onWire = s.wire === 'connected'

  // Off the wire, the zone map can't send the machine anywhere: only the boom moves, to small zones (zoomed in).
  if (!onWire && zoom === 1) {
    s.showToast({ id: TOAST, type: 'Step', title: 'Pick a spot needs the wire.', message: 'Zoom in to move the boom instead.' })
    return
  }
  cancelRun() // a zone is picked instead of the Material spot

  const zone = zoneAt(zoneKindForZoom(zoom), x, z)
  // A small zone with the chimney or a vent in it: the cab can't land there.
  if (zone.kind === 'small' && ROOF_ITEMS.some((i) => sameZone(zoneAt('small', i.x, i.z), zone))) {
    return s.showBlocked('Something on the roof is in the way.')
  }
  const cab = s.cabSpot
  if (cab && sameZone(zone, zoneAt(zone.kind, cab.x, cab.z))) return

  // Off the wire: the boom angles or telescopes to the zone, and the truck never moves.
  if (!onWire) {
    if (!boomTarget(zone, s.truck, s.truckHeading)) return s.showBlocked("The boom can't reach that zone from here.")
    return offerPick({ zone, destS: s.wireS, startS: s.wireS, way: 1, length: 0, folds: false, drives: false })
  }

  // On the wire, the truck stops level with the zone.
  const target = zoneCenterOnRoof(zone)
  const dest = nearestOnWire(target.x, target.z).s
  // A small zone the boom can reach from where the truck already is: only the boom moves, angling and telescoping
  // (no fold, no driving). The truck only slides along the wire when the zone is out of reach (Hanne, 2026-11-24).
  if (zone.kind === 'small' && boomTarget(zone, s.truck, s.truckHeading)) {
    return offerPick({ zone, destS: s.wireS, startS: s.wireS, way: 1, length: 0, folds: false, drives: false })
  }
  const route = bestRoute(s.wireS, dest, s.wireDir)
  // Can't reach it: the stop point is on (or only reachable through) the steep slope.
  if (!route) return s.showBlocked("The wire to that zone is blocked.")
  // A small zone has to be in the boom's reach from the stop point, since the cab rises into it at the end.
  if (zone.kind === 'small') {
    const stop = poseOnWire(dest, s.wireDir)
    if (!boomTarget(zone, stop, stop.heading)) return s.showBlocked("The boom can't reach that zone from the wire.")
  }

  // Dismounted tablet, big zone: the operator is up on the roof, so the cab comes to them. After driving under the
  // big zone, the cab rises into it, at the small zone on its edge nearest the truck (Hanne, 2026-11-25).
  // The cab tablet keeps the rule that a big zone move ends folded at the stop point.
  let land: Zone | null = null
  if (zone.kind === 'big' && isDismounted(s.tablet)) {
    const stop = poseOnWire(dest, s.wireDir)
    land = nearestReachable(zone, stop)
    if (!land) return s.showBlocked("The boom can't reach that zone from the wire.")
  }

  // The machine folds ("Machine descending...") only if it is raised and has to drive somewhere far. Raised, it can
  // drive (at creep speed) only within the cab's big zone or up to halfway into the next one (Hanne, 2026-11-29);
  // a big zone, or a small zone further than that, folds first. Already folded on the ground, it just drives.
  const far = zone.kind === 'big' || !cab || !withinSlideRange(zone, cab)
  const folds = s.machineRaised && far
  offerPick({ zone, destS: dest, startS: s.wireS, way: route.way, length: route.length, folds, drives: true, land })
}

/** Can the machine drive there with the boom up? Yes if the small zone is in the cab's big zone, or no more than half
 *  a big zone into a neighboring one. */
function withinSlideRange(zone: Zone, cab: { x: number; z: number }) {
  const home = zoneAt('big', cab.x, cab.z)
  if (sameZone(bigZoneOf(zone), home)) return true
  const c = zoneCenterOnRoof(zone)
  // How far the zone's middle is past the edge of the cab's big zone.
  let gap = Infinity
  for (const r of zoneRects(home)) {
    const dx = Math.max(r.x - c.x, 0, c.x - (r.x + r.size))
    const dz = Math.max(r.z - c.z, 0, c.z - (r.z + r.size))
    gap = Math.min(gap, Math.hypot(dx, dz))
  }
  return gap <= BIG_ZONE_M / 2
}

/** The small zone inside `big` that the boom can reach from `stop`, closest to the truck there. */
function nearestReachable(big: Zone, stop: { x: number; z: number; heading: number }): Zone | null {
  let best: Zone | null = null
  let bestD = Infinity
  for (const r of zoneRects(big)) {
    const step = r.size / 4
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const small = zoneAt('small', r.x + (i + 0.5) * step, r.z + (j + 0.5) * step)
        if (!sameZone(bigZoneOf(small), big)) continue
        const c = zoneCenterOnRoof(small)
        const d = Math.hypot(c.x - stop.x, c.z - stop.z)
        if (d < bestD && boomTarget(small, stop, stop.heading)) {
          best = small
          bestD = d
        }
      }
    }
  }
  return best
}

/**
 * Drive mode, on the wire: a tap on (or near) the wire picks that spot on it, like Pick a spot (Hanne, 2026-11-26).
 * `reach` is how far from the wire a tap still counts, in meters (about a finger's width on the tablet).
 * The branch out to the materials counts too. The truck drives there folded and stops; nothing rises.
 */
export function tapWire(x: number, z: number, reach: number) {
  if (movementLocked()) return
  const s = useSim.getState()
  if (s.wire !== 'connected' || runIsMoving(s.run.phase)) return
  if (s.pick.phase !== 'idle' && s.pick.phase !== 'tapped') return
  const house = nearestOnWire(x, z)
  // The nearest point on the branch, and how far out along it.
  const bx = BRANCH.end.x - BRANCH.start.x
  const bz = BRANCH.end.z - BRANCH.start.z
  const k = Math.max(0, Math.min(1, ((x - BRANCH.start.x) * bx + (z - BRANCH.start.z) * bz) / (bx * bx + bz * bz)))
  const branchDist = Math.hypot(x - (BRANCH.start.x + bx * k), z - (BRANCH.start.z + bz * k))
  const onBranch = branchDist < house.dist && k > 0.02
  if (Math.min(house.dist, branchDist) > reach) return
  cancelRun()

  if (onBranch) {
    const to = k * BRANCH.length
    // Already on the branch: just ride it in or out. Otherwise ride the house wire to the junction first.
    if (s.branchT !== null) {
      if (Math.abs(to - s.branchT) < 0.5) return
      return offerPick({ zone: null, destS: JUNCTION_S, startS: s.wireS, way: 1, length: 0, folds: false, drives: true, branchTo: to })
    }
    const route = bestRoute(s.wireS, JUNCTION_S, s.wireDir)
    if (!route) return s.showBlocked('The wire to that spot is blocked.')
    return offerPick({ zone: null, destS: JUNCTION_S, startS: s.wireS, way: route.way, length: route.length, folds: false, drives: true, branchTo: to })
  }
  // A spot on the house wire (from the branch, the truck backs down it to the junction first).
  const from = s.branchT !== null ? JUNCTION_S : s.wireS
  if (s.branchT === null && Math.min(routeLength(from, house.s, 1), routeLength(from, house.s, -1)) < 0.5) return
  const route = bestRoute(from, house.s, s.wireDir)
  if (!route) return s.showBlocked('The wire to that spot is blocked.')
  offerPick({ zone: null, destS: house.s, startS: from, way: route.way, length: route.length, folds: false, drives: true })
}

/** Show the picked zone and ask to go. The wording and the button say whether the truck drives or only the boom moves
 * (Figma 2026-11-29: no "Allow?", the button names the action). */
function offerPick(p: Omit<PickState, 'phase' | 'descended' | 'land' | 'branchTo'> & { land?: Zone | null; branchTo?: number | null }) {
  const s = useSim.getState()
  s.setPick({ land: null, branchTo: null, ...p, phase: 'tapped', descended: 0 })
  s.showToast({
    id: TOAST,
    type: 'Action',
    title: p.drives ? 'Machine will drive to new spot.' : 'Machine will configure to new spot.',
    action: { label: p.drives ? 'Drive' : 'Configure', onPress: allow },
  })
}

/** Allow pressed: lock in the pick and wait for the joystick. */
function allow() {
  const s = useSim.getState()
  if (s.pick.phase !== 'tapped') return
  speed = 0
  stopped = false
  s.setPick({ phase: 'joystick', startS: s.wireS })
  // Plan the straightened route now, so the map shows it from the start (Hanne: straight through the jogs).
  const p = useSim.getState().pick
  if (p.drives) startStraight(p.startS, p.destS, p.way)
  // A dismounted tablet has no joystick: the machine just goes, and the next Loading toast shows right away.
  if (!isDismounted(s.tablet)) s.showToast({ id: TOAST, ...pushJoystickToast() })
}

/** Before Allow, zooming in or out drops the picked zone (doc: "goes back to the normal map"). */
export function cancelPick() {
  const s = useSim.getState()
  if (s.pick.phase === 'tapped') clearStraight()
  if (s.pick.phase !== 'tapped') return
  s.setPick(NO_PICK)
  clearOwnToast()
}

/** True from Allow until the move is done: + and − are locked and the map shows the route. */
export const pickIsMoving = (phase: string) =>
  phase === 'joystick' || phase === 'descending' || phase === 'driving' || phase === 'configuring'

// ---------- Letting go of the joystick mid-move (doc: "Letting go of the joystick stops the machine") ----------
let stopped = false
/** The joystick was let go during the move: the machine stops and asks. Pushing it again carries on. */
function joystickReleased(held: boolean) {
  const s = useSim.getState()
  if (!held && !stopped) {
    stopped = true
    s.showToast({
      id: TOAST,
      type: 'Action',
      title: 'Machine stopped.',
      message: 'Push the joystick to keep moving, or cancel to take full control.',
      action: { label: 'Cancel', onPress: cancelMove },
    })
  } else if (held && stopped) {
    stopped = false
    s.showToast({ id: TOAST, ...movingToast() })
  }
}
/** Cancel: the machine stays right where it is and the operator has full manual control. */
function cancelMove() {
  const s = useSim.getState()
  clearStraight()
  speed = 0
  stopped = false
  s.setPick(NO_PICK)
  clearOwnToast()
}

/**
 * Cancel from the dismounted tablet (Hanne, 2026-11-30): there's no joystick to let go of, so every toast during the
 * move has a Cancel button. One tap stops the machine right where it is. Outriggers that are moving go back to where
 * they were.
 */
function cancelFromTablet() {
  const s = useSim.getState()
  if (s.pick.phase === 'idle' || s.pick.phase === 'tapped') return
  cancelMove()
  const back = reverseOutriggers()
  s.showToast({
    id: TOAST,
    type: 'Step',
    title: 'Move canceled.',
    message: back ? 'The machine stopped. The outriggers are going back.' : 'The machine stopped here. Pick a spot to keep going.',
  })
  setTimeout(() => {
    if (useSim.getState().toast?.title === 'Move canceled.') useSim.getState().clearToast(TOAST)
  }, DONE_TOAST_MS)
}
setTabletCancel(cancelFromTablet)

/** On the dismounted tablet, the move's toasts carry a Cancel button. */
const withCancel = (t: ToastData): ToastData =>
  isDismounted(useSim.getState().tablet) ? { ...t, action: { label: 'Cancel', onPress: cancelFromTablet } } : t

/** The Loading toast for the part of the move happening now (Figma "Far small zone" row, 2026-11-29). Folding down
 * and rising up show the machine moving beside the joystick; the rest show just the joystick. */
function movingToast(): ToastData {
  return withCancel(movingToastPlain())
}
function movingToastPlain(): ToastData {
  const { pick, machineRaised } = useSim.getState()
  const joy = joystickPicture(joystick)
  if (pick.phase === 'descending') return { type: 'Loading', title: 'Machine descending...', picture: descending, picture2: joy }
  if (pick.phase === 'driving') return { type: 'Loading', title: 'Machine driving to new placement...', picture: joy }
  if (pick.phase === 'configuring' && pick.drives && !configFromRaised)
    return { type: 'Loading', title: 'Machine ascending...', picture: ascending, picture2: joy }
  if (pick.phase === 'configuring' || machineRaised) return { type: 'Loading', title: 'Configuring machine to new placement...', picture: joy }
  return pushJoystickToast()
}

/**
 * Called every frame while the truck is on the wire. Moves the machine while the joystick (W) is held.
 * Returns the new spot along the wire, or null when Pick a spot isn't moving the truck.
 */
export function tickPickASpot(): number | null {
  const s = useSim.getState()
  const { pick } = s
  const now = performance.now()
  const dt = lastTick ? Math.min(0.1, (now - lastTick) / 1000) : 0
  lastTick = now
  // Boom-only moves and the rise at the end are run by tickPickBoom.
  if (!pickIsMoving(pick.phase) || pick.phase === 'configuring' || !pick.drives) return null
  const held = joystickHeld()
  // Waiting on the outrigger switch: nothing moves.
  if (movementLocked()) return s.wireS
  // The truck can't drive with the outriggers down: the machine stops and asks to retract them first.
  const legsDown = s.outriggers.state !== 'up'

  if (pick.phase === 'joystick') {
    if (held && !pick.folds && legsDown) askRetract()
    else if (held) startNextStage(pick.folds ? 'descending' : 'driving')
    return s.wireS
  }
  joystickReleased(held)
  if (pick.phase === 'descending') {
    // The machine folds while the joystick is held, then drives.
    if (held && foldStep(dt)) {
      if (legsDown) askRetract()
      else startNextStage('driving')
    }
    return s.wireS
  }

  // Driving: speed up while held, slow down when let go.
  // Creep speed while an alert restricts it.
  const target = held ? (restrictions().creep ? CREEP_SPEED : PICK_SPEED) : 0
  const rate = target < speed ? PICK_BRAKE : PICK_ACCEL
  speed += Math.max(-rate * dt, Math.min(rate * dt, target - speed))
  // A spot on the branch, and the truck is on it: ride the branch in or out to the spot.
  if (pick.branchTo !== null && s.branchT !== null) {
    const d = pick.branchTo - s.branchT
    const step = speed * dt
    if (Math.abs(d) <= step) {
      useSim.setState({ branchT: pick.branchTo })
      arrivedAtStop()
      return null
    }
    useSim.setState({ branchT: s.branchT + Math.sign(d) * step })
    return null
  }
  // At the materials: back down the branch to the house wire first (forks still facing out), then ride the wire.
  if (s.branchT !== null) {
    const t = s.branchT - speed * dt
    if (t > 0) {
      useSim.setState({ branchT: t })
      return null
    }
    useSim.setState({ branchT: null })
    return s.wireS
  }
  // Along the house wire, on the straightened route (straight through jogs it's only passing through).
  if (!straightTo(pick.destS)) startStraight(s.wireS, pick.destS, pick.way)
  if (advanceStraight(speed * dt)) {
    clearStraight()
    // Headed out the branch: at the junction, turn onto it and keep going.
    if (pick.branchTo !== null) {
      useSim.setState({ branchT: 0 })
      return pick.destS
    }
    arrivedAtStop()
    return pick.destS
  }
  return straightWireS() ?? s.wireS
}

function startNextStage(phase: 'descending' | 'driving' | 'configuring') {
  const s = useSim.getState()
  s.setPick({ phase })
  s.showToast({ id: TOAST, ...movingToast() })
}

/** The truck reached its stop on the wire. A big zone ends here, folded. A small zone: the cab rises into it. */
function arrivedAtStop() {
  const s = useSim.getState()
  speed = 0
  // A big zone ends here, folded (on the dismounted tablet it rises into the near edge). A small zone: the cab moves into it. After driving folded it rises in; after a slide
  // with the boom up (same big zone), the boom adjusts into the zone (Hanne, 2026-11-25).
  if (s.pick.zone?.kind !== 'small' && !s.pick.land) return arrive()
  startConfiguring()
}

/** Where the boom is headed (model units), and whether it started raised. Set when configuring starts. */
let configTarget: BoomTarget | null = null
let configFromRaised = false
function startConfiguring() {
  const s = useSim.getState()
  // Dismounted big zone: the cab rises into the small zone on the big zone's near edge.
  const into = s.pick.land ?? s.pick.zone
  configTarget = into ? boomTarget(into, s.truck, s.truckHeading) : null
  if (!configTarget) return arrive()
  configFromRaised = s.machineRaised
  startBoomMove(configTarget)
  startNextStage('configuring')
}

/**
 * Called every frame, on or off the wire: boom-only moves (after Allow, while the joystick is held) and the rise
 * into a small zone at the end of a drive.
 */
export function tickPickBoom(dt: number) {
  const s = useSim.getState()
  const { pick } = s
  if (movementLocked()) return
  const held = joystickHeld()
  if (pick.phase === 'joystick' && !pick.drives) {
    if (held) startConfiguring()
    return
  }
  if (pick.phase !== 'configuring' || !configTarget) return
  joystickReleased(held)
  if (!held) return
  const step = (cabSpeed(BOOM_SPEED) / MACHINE_SCALE) * Math.min(dt, 0.1)
  if (boomStep(configTarget, step) === 'done') arrive()
}

function arrive() {
  const s = useSim.getState()
  clearStraight()
  // Done: a joystick still held from the move does nothing until it's let go (Hanne).
  releaseJoystickFirst()
  speed = 0
  stopped = false
  configTarget = null
  // A big zone: the truck stops folded, and the cab zone moves to the picked zone. A small zone: the cab is really
  // there now (the boom moved it in), so the cab zone already follows it.
  const zone = s.pick.zone
  if (zone && ((zone.kind === 'big' && !s.pick.land) || !s.cabSpot)) s.setCabSpot(zoneCenterOnRoof(zone))
  s.setPick(NO_PICK)
  s.showToast({ id: TOAST, type: 'Success', title: 'Arrived.', message: 'Done configuring.' })
  setTimeout(() => {
    if (useSim.getState().pick.phase === 'idle') useSim.getState().clearToast(TOAST)
  }, DONE_TOAST_MS)
}

/** When the wire connects: the cab zone is the big zone of the roof right in front of the truck (placeholder). */
export function setStartCabZone() {
  const s = useSim.getState()
  const p = poseOnWire(s.wireS, s.wireDir)
  // Walk from the truck toward the roof until we're a meter inside the roof edge.
  let best = { x: p.x, z: p.z }
  let bestD = Infinity
  for (let a = 0; a < 360; a += 5) {
    const r = (a * Math.PI) / 180
    for (let d = 0.5; d < 6; d += 0.25) {
      const x = p.x + Math.cos(r) * d
      const z = p.z + Math.sin(r) * d
      if (isInside(ROOF_OUTLINE, x, z) && edgeDistance(ROOF_OUTLINE, x, z) >= 1 && d < bestD) {
        best = { x, z }
        bestD = d
        break
      }
    }
  }
  s.setCabSpot(best)
}

/** When the wire disconnects: drop any pick and the cab zone. */
export function resetPickASpot() {
  const s = useSim.getState()
  clearStraight()
  speed = 0
  s.setPick(NO_PICK)
  s.setCabSpot(null)
  clearOwnToast()
}
