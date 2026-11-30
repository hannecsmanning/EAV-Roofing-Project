// Moving the boom in Operate mode. The operator moves the cab in straight lines and the machine works out
// how to turn the turret, tip the two booms and telescope (doc: "Operate mode: WASD moves the cab forward,
// backward and side to side. Up and down arrows move the cab up and down").
//   W / S: cab forward / back (the way the forks point)   A / D: cab left / right   ↑ / ↓: cab up / down
// Rules (placeholders until the industrial designer confirms):
//   - The cab first lifts straight up off the deck before it can move forward or sideways, and comes back
//     over the deck before it can settle down onto it.
//   - The cab can rest on the roof but not go into it or the walls.
//   - Limits: turret a full 90° each way, telescope 7.5 m, reach 8 m, cab floor up to 12 m (the ridge).
//   - A / D at the edge of the boom's reach keep swinging the boom around in an arc, so the turnstile can turn all
//     the way to 90° by hand (Hanne, 2026-11-29).
//   - The cab always faces the truck's way; the jib swings it to the building side of the boom tip.
import { useSim, type Spot } from '../store'
import { isHeld } from '../keys'
import {
  MACHINE_SCALE, FOLDED, FOLDED_TIP, TURRET, BOOM_SIDE, LOWER_HINGE, LOWER_BOOM, UPPER_BOOM, CAB_HALF, LIMITS, cabFromTip, jibForYaw, jibDrop, JIB,
  type MachinePose,
} from '../scene/machineSpec'
import { groundHeight, houseHeightAt, HOUSE } from '../scene/siteLayout'
import { zoneAt, sameZone } from '../scene/zones'
import { cabSpeed } from './alerts'
import { lmiFrac, DEPLOY_FRAC, LIMIT_FRAC } from './lmi'
import { lmiAtLimit } from './lmiAlerts'
import { askDeploy, movementLocked } from './outriggers'

type Vec = { x: number; y: number; z: number }

/** How fast the cab moves, in real meters per second (placeholder). */
const CAB_SPEED = 0.8
const EPS = 0.02

/** Which way the turnstile has to face for the boom tip to be at (dx, dz) from its turning point, and how far forward
 *  along the boom the tip is. The boom lies BOOM_SIDE to the right of the turning point, so the two aren't in line. */
function aimTurret(dx: number, dz: number) {
  const r = Math.hypot(dx, dz)
  if (r <= BOOM_SIDE + 1e-6) return null
  const u = Math.sqrt(r * r - BOOM_SIDE * BOOM_SIDE)
  return { yaw: Math.atan2(-dx, -dz) + Math.atan2(BOOM_SIDE, u), u, r }
}

/**
 * Inverse kinematics: the pose that puts the boom tip at `tip` (model units), or null if the machine can't.
 * Z-fold (Figma "Machine References"): the lower boom tips up and back from its hinge to the elbow (up to about 60°),
 * and the upper boom reaches from the elbow forward to the tip, telescoping to make up the rest.
 */
export function solvePose(tip: Vec, prevYaw: number, jibPitch = 0): MachinePose | null {
  const aim = aimTurret(tip.x - TURRET.x, tip.z - TURRET.z)
  if (!aim) return null
  const turretYaw = aim.r > 0.2 ? aim.yaw : prevYaw
  // In the boom's own plane: u forward from the turning point, y up.
  const H = { u: LOWER_HINGE.u, y: LOWER_HINGE.y }
  const T = { u: aim.u, y: tip.y }
  const du = T.u - H.u
  const dy = T.y - H.y
  const d = Math.hypot(du, dy)
  if (d < 1e-9) return null
  // The lower boom can sit at many angles; the upper boom telescopes to make up the rest. Pick the angle that puts the
  // upper boom at the roof's own pitch, so telescoping slides the cab up along the roof (Hanne, 2026-11-29). When
  // that isn't possible (low down near the deck, say), take the workable angle that comes closest.
  const want = (HOUSE.pitchDeg * Math.PI) / 180
  const elbowAt = (t: number) => ({ u: H.u - LOWER_BOOM * Math.cos(t), y: H.y + LOWER_BOOM * Math.sin(t) })
  const angleOf = (e: { u: number; y: number }) => Math.atan2(e.y - H.y, H.u - e.u)
  const candidates: number[] = [LIMITS.lowerMin, LIMITS.lowerMax]
  // Upper boom exactly at the roof's pitch: the elbow is on a line back down from the tip at that slope.
  {
    const cu = Math.cos(want)
    const cy = Math.sin(want)
    // |T - t·(cu, cy) - H| = LOWER_BOOM, solved for t (how long the upper boom is).
    const b2 = -2 * (du * cu + dy * cy)
    const c2 = d * d - LOWER_BOOM ** 2
    const disc = b2 * b2 - 4 * c2
    if (disc >= 0) for (const t of [(-b2 + Math.sqrt(disc)) / 2, (-b2 - Math.sqrt(disc)) / 2]) if (t > 0) candidates.push(angleOf({ u: T.u - t * cu, y: T.y - t * cy }))
  }
  // The upper boom at its shortest (no telescope): where the elbow can be.
  if (d >= Math.abs(UPPER_BOOM - LOWER_BOOM) - 1e-9 && d <= LOWER_BOOM + UPPER_BOOM) {
    const a = (LOWER_BOOM ** 2 - UPPER_BOOM ** 2 + d * d) / (2 * d)
    const h = Math.sqrt(Math.max(0, LOWER_BOOM ** 2 - a * a))
    const pu = H.u + (a * du) / d
    const py = H.y + (a * dy) / d
    candidates.push(angleOf({ u: pu - (h * dy) / d, y: py + (h * du) / d }), angleOf({ u: pu + (h * dy) / d, y: py - (h * du) / d }))
  }
  let lower = NaN
  let best = Infinity
  for (const t of candidates) {
    if (!(t >= LIMITS.lowerMin - 1e-6 && t <= LIMITS.lowerMax + 1e-6)) continue
    const e = elbowAt(t)
    const len = Math.hypot(T.u - e.u, T.y - e.y)
    if (len < UPPER_BOOM - 1e-6 || len - UPPER_BOOM > LIMITS.extendMax) continue
    const pitch = Math.atan2(T.y - e.y, T.u - e.u)
    if (pitch < LIMITS.upperMin || pitch > LIMITS.upperMax) continue
    const score = Math.abs(pitch - want) + (len - UPPER_BOOM) * 1e-3
    if (score < best) [best, lower] = [score, Math.min(LIMITS.lowerMax, Math.max(LIMITS.lowerMin, t))]
  }
  if (Number.isNaN(lower)) return null
  const E = { u: H.u - LOWER_BOOM * Math.cos(lower), y: H.y + LOWER_BOOM * Math.sin(lower) }
  const upperLen = Math.hypot(T.u - E.u, T.y - E.y)
  const pose: MachinePose = {
    turretYaw,
    lowerPitch: lower,
    upperPitch: Math.atan2(T.y - E.y, T.u - E.u),
    extend: Math.max(0, upperLen - UPPER_BOOM),
    jib: jibForYaw(turretYaw),
    jibPitch: Math.min(JIB.maxPitch, Math.max(0, jibPitch)),
  }
  const ok =
    upperLen >= UPPER_BOOM - 1e-6 &&
    Math.abs(pose.turretYaw) <= LIMITS.turret + 1e-6 &&
    pose.lowerPitch >= LIMITS.lowerMin - 1e-6 &&
    pose.lowerPitch <= LIMITS.lowerMax + 1e-9 &&
    pose.upperPitch >= LIMITS.upperMin &&
    pose.upperPitch <= LIMITS.upperMax &&
    pose.extend <= LIMITS.extendMax &&
    aim.r <= LIMITS.reachMax
  return ok ? pose : null
}

/** The cab floor's middle for a boom tip, in model units. The cab never turns: it always faces the truck's way. */
export function cabCenter(tip: Vec, pose: MachinePose): Vec {
  const o = cabFromTip(pose.jib, tip.y, pose.jibPitch)
  return { x: tip.x + o.x, y: tip.y + o.y, z: tip.z + o.z }
}

/** Where the boom tip has to be for the cab floor's middle to be at `cab` (model units). The jib's swing depends on
 *  which way the boom turns, so this looks along the whole swing (left, in front, right) for the one that agrees. */
export function tipForCab(cab: Vec, pitch = 0): Vec {
  // The tip's height: the jib angles down more the lower the tip is, so find the height where it works out.
  let lo = cab.y
  let hi = cab.y + JIB.length + 0.1
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (mid - jibDrop(mid, pitch) < cab.y) lo = mid
    else hi = mid
  }
  const tipY = (lo + hi) / 2
  let best = { tip: cab, err: Infinity }
  for (let i = 0; i <= 100; i++) {
    const jib = -1 + i / 50
    const o = cabFromTip(jib, tipY, pitch)
    const tip = { x: cab.x - o.x, y: cab.y - o.y, z: cab.z - o.z }
    const aim = aimTurret(tip.x - TURRET.x, tip.z - TURRET.z)
    if (!aim) continue
    // Prefer the cab on its usual side (left) when both work.
    const err = Math.abs(jibForYaw(aim.yaw) - jib) + (jib + 1) * 1e-4
    if (err < best.err) best = { tip, err }
  }
  return best.tip
}

/** The tip and pose that put the cab floor's middle at `cab`, or null if the machine can't (checked: the cab really
 *  lands there, with the jib on the side the boom's turn gives it). */
export function poseForCab(cab: Vec, pitch = 0): { tip: Vec; pose: MachinePose } | null {
  const tip = tipForCab(cab, pitch)
  const pose = solvePose(tip, 0, pitch)
  if (!pose) return null
  const c = cabCenter(tip, pose)
  return Math.hypot(c.x - cab.x, c.y - cab.y, c.z - cab.z) < 0.03 ? { tip, pose } : null
}

/** The tip in the boom's own terms: which way the turnstile faces, how far forward along the boom, and how high. */
export function tipPolar(tip: Vec) {
  const aim = aimTurret(tip.x - TURRET.x, tip.z - TURRET.z)
  return aim ? { yaw: aim.yaw, u: aim.u, y: tip.y } : null
}
/** The tip for a turnstile angle, a distance forward along the boom, and a height. */
export function tipFromPolar(yaw: number, u: number, y: number): Vec {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return { x: TURRET.x + BOOM_SIDE * c - u * s, y, z: TURRET.z - BOOM_SIDE * s - u * c }
}

/**
 * Move the tip a step toward `target` by turning the turnstile, reaching in or out, and rising together, so the boom
 * swings around in an arc instead of cutting across. Returns true on arrival.
 */
export function arcToward(target: Vec, dist: number) {
  const { machineTip: tip, machinePose: pose } = useSim.getState()
  const a = tipPolar(tip)
  const b = tipPolar(target)
  if (!a || !b) return moveToward(target, dist)
  const len = Math.hypot(b.u - a.u, b.y - a.y, ((a.u + b.u) / 2) * (b.yaw - a.yaw))
  if (len <= dist) {
    const p = solvePose(target, pose.turretYaw, pose.jibPitch)
    if (p) setTip({ ...target }, p)
    return true
  }
  const f = dist / len
  const next = tipFromPolar(a.yaw + (b.yaw - a.yaw) * f, a.u + (b.u - a.u) * f, a.y + (b.y - a.y) * f)
  const p = solvePose(next, pose.turretYaw, pose.jibPitch)
  if (p) setTip(next, p)
  return false
}

/** The lower boom hinge, elbow and tip, seen from above (model units), for the map. */
export function boomPlan(tip: Vec, pose: MachinePose) {
  const c = Math.cos(pose.turretYaw)
  const s = Math.sin(pose.turretYaw)
  // A point `u` forward along the boom, in the turnstile's directions → the machine's.
  const at = (u: number) => ({ x: TURRET.x + BOOM_SIDE * c - u * s, z: TURRET.z - BOOM_SIDE * s - u * c })
  return { hinge: at(LOWER_HINGE.u), elbow: at(LOWER_HINGE.u - LOWER_BOOM * Math.cos(pose.lowerPitch)), tip: { x: tip.x, z: tip.z } }
}

/** A model point → the world, for a truck at `truck` facing `heading`. */
export function toWorld(p: Vec, truck: Spot, heading: number) {
  const c = Math.cos(heading)
  const s = Math.sin(heading)
  const x = p.x * MACHINE_SCALE
  const z = p.z * MACHINE_SCALE
  return { x: truck.x + x * c + z * s, y: groundHeight(truck.x, truck.z) + p.y * MACHINE_SCALE, z: truck.z - x * s + z * c }
}

/** Where the cab floor is in the world right now (middle point). */
export function cabWorld() {
  const { machineTip, machinePose, truck, truckHeading } = useSim.getState()
  return toWorld(cabCenter(machineTip, machinePose), truck, truckHeading)
}

// Folded only when the cab is really down on the deck. (Folding and lowering land on FOLDED_TIP exactly, so this can be
// tight. A loose check snapped the cab back down every frame on fast screens, where each frame lifts it less than 2 cm.)
const FOLD_EPS = 1e-3
const isFolded = (tip: Vec) =>
  Math.abs(tip.x - FOLDED_TIP.x) < FOLD_EPS && Math.abs(tip.y - FOLDED_TIP.y) < FOLD_EPS && Math.abs(tip.z - FOLDED_TIP.z) < FOLD_EPS
const overDeck = (tip: Vec) => Math.abs(tip.x - FOLDED_TIP.x) < EPS && Math.abs(tip.z - FOLDED_TIP.z) < EPS

/** How far the cab floor (middle or any corner) is below the roof surface, in meters. 0 = clear of the house. */
function roofDepth(tip: Vec, pose: MachinePose, truck: Spot, heading: number) {
  const center = cabCenter(tip, pose)
  let depth = 0
  for (const [ax, az] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const p = toWorld({ x: center.x + ax * CAB_HALF.x, y: center.y, z: center.z + az * CAB_HALF.z }, truck, heading)
    const roof = houseHeightAt(p.x, p.z)
    if (roof > 0) depth = Math.max(depth, roof - p.y) // only real roof counts (0 = open sky; the ground can dip below it)
  }
  return depth
}

/** Why the cab can't be at this tip position (null = it can). Checks the deck rule, the height limit, and the house. */
function blockedReason(tip: Vec, pose: MachinePose, truck: Spot, heading: number, depthNow: number): string | null {
  if (tip.y < FOLDED_TIP.y - EPS) return 'The cab is down on the deck.'
  // Low down, the cab can only move straight up and down over the deck.
  if (tip.y < FOLDED_TIP.y + LIMITS.liftFirst && !overDeck(tip)) return 'Raise the cab off the deck first.'
  const center = cabCenter(tip, pose)
  if (toWorld(center, truck, heading).y - groundHeight(truck.x, truck.z) > LIMITS.cabFloorMax) return 'The cab is at its highest.'
  // The cab can't go into the roof or the walls. If it starts out tucked under the roof overhang (the truck parked
  // tight to the house), it may still move out of it, just not further in.
  if (roofDepth(tip, pose, truck, heading) > Math.max(0.01, depthNow + 1e-4)) return 'The roof is in the way.'
  return null
}

export function setTip(tip: Vec, pose: MachinePose) {
  const s = useSim.getState()
  const folded = isFolded(tip)
  useSim.setState({ machineTip: folded ? { ...FOLDED_TIP } : tip, machinePose: folded ? FOLDED : pose, machineRaised: !folded })
  // The green cab zone follows the real cab when it's over the roof.
  if (!folded) {
    const cab = cabWorld()
    const onRoof = houseHeightAt(cab.x, cab.z) > 0
    // Only store a new spot when the cab crosses into another small zone, so the map doesn't redraw every frame.
    const prev = s.cabSpot
    if (!onRoof) {
      if (prev) s.setCabSpot(null)
    } else if (!prev || !sameZone(zoneAt('small', cab.x, cab.z), zoneAt('small', prev.x, prev.z))) {
      s.setCabSpot({ x: cab.x, z: cab.z })
    }
  }
}

/** Try to move the tip by (dx, dy, dz) model units, one direction at a time so it slides along limits. */
function tryMove(dx: number, dy: number, dz: number) {
  const { machineTip: tip, machinePose: pose, truck, truckHeading, outriggers } = useSim.getState()
  const down = outriggers.state === 'down'
  let cur = tip
  let curPose = pose
  let reason: string | null = null
  let changed = false
  const depthNow = roofDepth(tip, pose, truck, truckHeading)
  /** Tilt the jib by `d` (radians, + = down) instead of moving the boom. True if it could. */
  const tiltJib = (d: number) => {
    const np = Math.min(JIB.maxPitch, Math.max(0, curPose.jibPitch + d))
    if (Math.abs(np - curPose.jibPitch) < 1e-6) return false
    const p2 = solvePose(cur, curPose.turretYaw, np)
    if (!p2 || blockedReason(cur, p2, truck, truckHeading, depthNow)) return false
    curPose = p2
    changed = true
    return true
  }
  for (const step of [{ x: dx, y: 0, z: 0 }, { x: 0, y: dy, z: 0 }, { x: 0, y: 0, z: dz }]) {
    if (!step.x && !step.y && !step.z) continue
    // Up with the jib angled down: the jib levels out first, then the boom rises (Hanne, 2026-11-29).
    if (step.y > 0 && curPose.jibPitch > 1e-6 && tiltJib(-step.y / (JIB.length * Math.cos(curPose.jibPitch)))) continue
    const next = { x: cur.x + step.x, y: cur.y + step.y, z: cur.z + step.z }
    // Coming down near the deck: line up over it, so the cab can settle back down.
    if (next.y < FOLDED_TIP.y + LIMITS.liftFirst && Math.abs(next.x - FOLDED_TIP.x) < 0.3 && Math.abs(next.z - FOLDED_TIP.z) < 0.3) {
      next.x = FOLDED_TIP.x
      next.z = FOLDED_TIP.z
    }
    if (next.y < FOLDED_TIP.y) next.y = FOLDED_TIP.y
    let p = solvePose(next, curPose.turretYaw, curPose.jibPitch)
    // Sideways at the edge of the boom's reach: swing around the turnstile instead, at the same distance, until it's
    // turned a full 90°.
    if (!p && step.x) {
      const arc = swingAround(cur, step.x)
      if (arc) {
        next.x = arc.x
        next.z = arc.z
        p = solvePose(next, curPose.turretYaw, curPose.jibPitch)
      }
    }
    const why = p ? blockedReason(next, p, truck, truckHeading, roofDepth(cur, curPose, truck, truckHeading)) : 'The boom can\'t reach any further.'
    // Down, and the boom can't go any lower: the jib angles down to let the cab hang lower, up to about 45°.
    if (why && step.y < 0 && cur.y > FOLDED_TIP.y + LIMITS.liftFirst && tiltJib(-step.y / (JIB.length * Math.cos(curPose.jibPitch)))) {
      reason = null
      continue
    }
    if (why) reason = why
    if (p && !why) {
      // Reaching past the set point with the outriggers up: the machine stops and asks for them (moving back in is fine).
      if (!down) {
        const after = lmiFrac(next, p, false)
        if (after > DEPLOY_FRAC && after > lmiFrac(cur, curPose, false)) {
          askDeploy()
          continue
        }
      }
      // Past the limit (the 6th light): the machine stops and the LMI at limit flow starts.
      const afterNow = lmiFrac(next, p, down)
      if (afterNow > LIMIT_FRAC && afterNow > lmiFrac(cur, curPose, down)) {
        lmiAtLimit()
        continue
      }
      cur = next
      curPose = p
      changed = true
    }
  }
  if (changed) setTip(cur, curPose)
  // Nothing moved: say why, so the boom never looks frozen.
  else if (reason) useSim.getState().showBlocked(reason)
}

/** The tip moved `dx` (model units, + = right) along a circle around the turnstile, keeping its distance. Null if
 *  that would turn the turnstile past its limit. */
function swingAround(tip: Vec, dx: number): Vec | null {
  const ox = tip.x - TURRET.x
  const oz = tip.z - TURRET.z
  const r = Math.hypot(ox, oz)
  if (r < 0.5) return null
  // Turning left (+ yaw) moves a tip in front of the machine to the left.
  const a = Math.atan2(-ox, -oz) - dx / r
  const next = { x: TURRET.x - r * Math.sin(a), y: tip.y, z: TURRET.z - r * Math.cos(a) }
  const aim = solvePose(next, 0)
  return aim ? next : null
}

/** Move the tip straight toward a target point (used to fold the machine on its own). Returns true on arrival. */
export function moveToward(target: Vec, dist: number) {
  const { machineTip: tip, machinePose: pose } = useSim.getState()
  const d = { x: target.x - tip.x, y: target.y - tip.y, z: target.z - tip.z }
  const len = Math.hypot(d.x, d.y, d.z)
  if (len <= dist) {
    const p = solvePose(target, pose.turretYaw, pose.jibPitch)
    if (p) setTip({ ...target }, p)
    return true
  }
  const next = { x: tip.x + (d.x / len) * dist, y: tip.y + (d.y / len) * dist, z: tip.z + (d.z / len) * dist }
  const p = solvePose(next, pose.turretYaw, pose.jibPitch)
  if (p) setTip(next, p)
  return false
}

/** Fold the machine a step: back over the deck at a safe height, then down onto it. Returns true once folded. */
export function foldStep(dt: number): boolean {
  const { machineRaised, machineTip: tip } = useSim.getState()
  if (!machineRaised) return true
  const dist = (cabSpeed(CAB_SPEED) / MACHINE_SCALE) * dt
  const safeY = Math.max(tip.y, FOLDED_TIP.y + LIMITS.liftFirst + 0.1)
  if (!overDeck(tip)) {
    // Swing back around over the deck in an arc (a straight line could cut through where the boom can't reach).
    arcToward({ x: FOLDED_TIP.x, y: safeY, z: FOLDED_TIP.z }, dist)
    return false
  }
  return moveToward({ ...FOLDED_TIP }, dist) && !useSim.getState().machineRaised
}

/** Called every frame: Operate mode keys move the cab. */
export function tickMachine(dt: number) {
  const s = useSim.getState()
  if (s.mode !== 'operate' || (s.pick.phase !== 'idle' && s.pick.phase !== 'tapped')) return
  if (movementLocked()) return
  // Ascend or Retract is moving the boom.
  if (s.lift.flow !== 'none' && !['tooFar', 'canceled', 'done'].includes(s.lift.phase)) return
  const step = (cabSpeed(CAB_SPEED) / MACHINE_SCALE) * Math.min(dt, 0.1)
  // In the machine's own directions: forward is -z, right is +x.
  const fwd = (isHeld('w') ? 1 : 0) - (isHeld('s') ? 1 : 0)
  const side = (isHeld('d') ? 1 : 0) - (isHeld('a') ? 1 : 0)
  const up = (isHeld('arrowup') ? 1 : 0) - (isHeld('arrowdown') ? 1 : 0)
  if (fwd || side || up) tryMove(side * step, up * step, -fwd * step)
}
