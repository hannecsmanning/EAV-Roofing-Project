// Moving the boom by itself so the cab sits in a picked zone (Pick a spot: "Machine ascending...",
// "Configuring machine to new placement..."). docs/CONTEXT.md "Pick a spot and the wire".
// The cab ends up resting on the roof, in the middle of the zone, facing out along the boom.
// The path: the jib levels out, the boom goes up to travel height, across at that height, then the jib angles down to
// set the cab onto the roof, so it never cuts through the roof. It obeys the same limits as moving the boom by hand, including the outriggers and LMI.
import { useSim, type Spot } from '../store'
import { MACHINE_SCALE, FOLDED_TIP, CAB_HALF, LIMITS, JIB } from '../scene/machineSpec'
import { groundHeight, houseHeightAt, roofItemAt } from '../scene/siteLayout'
import { zoneCenterOnRoof, type Zone } from '../scene/zones'
import { solvePose, setTip, poseForCab } from './machineControl'
import { lmiFrac, DEPLOY_FRAC, LIMIT_FRAC } from './lmi'
import { askDeploy } from './outriggers'
import { lmiAtLimit } from './lmiAlerts'

type Vec = { x: number; y: number; z: number }
/** Where the boom tip goes, and how far the jib angles down there to set the cab onto the roof. */
export type BoomTarget = Vec & { pitch: number }

const ABOVE_ROOF = 0.4 // model units of clearance while travelling over the roof

/** World point → the machine's own (model) coordinates, for a truck at `truck` facing `heading`. */
function toModel(x: number, z: number, truck: Spot, heading: number) {
  const dx = x - truck.x
  const dz = z - truck.z
  const c = Math.cos(heading)
  const s = Math.sin(heading)
  return { x: (dx * c - dz * s) / MACHINE_SCALE, z: (dx * s + dz * c) / MACHINE_SCALE }
}

/**
 * Where the boom tip has to be for the cab to rest in the middle of `zone`, with the truck at `truck` facing
 * `heading`. Null if the boom can't get it there (too far, too high, or past the turret's swing).
 */
export function boomTarget(zone: Zone, truck: Spot, heading: number): BoomTarget | null {
  const c = zoneCenterOnRoof(zone)
  const cab = toModel(c.x, c.z, truck, heading)
  // Rest the cab floor on the highest bit of roof under it. (The cab always faces the truck's way.)
  const hc = Math.cos(heading)
  const hs = Math.sin(heading)
  let roof = 0
  for (const [ax, az] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const mx = cab.x + ax * CAB_HALF.x
    const mz = cab.z + az * CAB_HALF.z
    const wx = truck.x + (mx * hc + mz * hs) * MACHINE_SCALE
    const wz = truck.z + (-mx * hs + mz * hc) * MACHINE_SCALE
    // The cab can't rest on a chimney or vent: pick somewhere else.
    if (roofItemAt(wx, wz, 0.15)) return null
    roof = Math.max(roof, houseHeightAt(wx, wz))
  }
  const floorM = roof + 0.05 - groundHeight(truck.x, truck.z) // cab floor above the truck's ground, meters
  if (floorM > LIMITS.cabFloorMax) return null
  const floorY = floorM / MACHINE_SCALE
  // The cab travels across with the jib level, a little above the roof, then the jib angles down to set it onto the
  // roof (Hanne, 2026-11-29). If the boom can't get the tip low enough for that, the jib angles further down (up to
  // about 45°) so the cab hangs lower.
  for (let pitch = SET_DOWN_PITCH; pitch <= JIB.maxPitch + 1e-6; pitch += (2 * Math.PI) / 180) {
    const found = poseForCab({ x: cab.x, y: floorY, z: cab.z }, pitch)
    if (!found) continue
    const { tip } = found
    const yaw = found.pose.turretYaw
    // Check the whole path can be travelled at the tip's height with the jib level (the boom can't always reach the
    // points in between).
    let ok = true
    for (let k = 0; k <= 1 && ok; k += 0.1) {
      const p = { x: FOLDED_TIP.x + (tip.x - FOLDED_TIP.x) * k, y: tip.y, z: FOLDED_TIP.z + (tip.z - FOLDED_TIP.z) * k }
      if (!solvePose(p, yaw)) ok = false
    }
    if (ok) return { ...tip, pitch: found.pose.jibPitch }
  }
  return null
}

/** How far the jib angles down to set the cab onto the roof: enough to drop it the travel clearance. */
const SET_DOWN_PITCH = Math.asin(Math.min(1, (ABOVE_ROOF + JIB.raisedDrop) / JIB.length))

/** How high the boom tip travels on its way to the zone (set when the move starts). */
let travelY = 0
export function startBoomMove(target: BoomTarget) {
  const { machineTip } = useSim.getState()
  travelY = Math.max(machineTip.y, target.y, FOLDED_TIP.y + LIMITS.liftFirst + 0.1)
}

/**
 * One step of the boom toward `target` (model units, `dist` long). Returns 'done' on arrival, 'moving', or
 * 'stopped' when the outriggers or LMI stopped it (their own flow takes over, then the move carries on).
 * The jib levels out first, the boom goes up, across and down to the target height, then the jib angles down to set
 * the cab onto the roof.
 */
export function boomStep(target: BoomTarget, dist: number): 'done' | 'moving' | 'stopped' {
  const s = useSim.getState()
  const tip = s.machineTip
  const pitchNow = s.machinePose.jibPitch
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3
  const overTarget = near(tip.x, target.x) && near(tip.z, target.z)
  const atTarget = overTarget && near(tip.y, target.y)
  // The jib moves on its own: levelling out before the boom moves, and angling down at the end.
  const tilt = (to: number) => {
    const step = dist / JIB.length
    const np = pitchNow + Math.max(-step, Math.min(step, to - pitchNow))
    const pose = solvePose(tip, s.machinePose.turretYaw, np)
    if (!pose) return 'done' as const
    setTip({ ...tip }, pose)
    return near(np, to) ? ('done' as const) : ('moving' as const)
  }
  if (!atTarget && pitchNow > 1e-4) {
    tilt(0)
    return 'moving'
  }
  if (atTarget) return tilt(target.pitch)
  // Up first (straight up over the deck when folded), then across, then down to the target height.
  const way: Vec = !overTarget && tip.y < travelY - 1e-3
    ? { x: tip.x, y: travelY, z: tip.z }
    : !overTarget
      ? { x: target.x, y: travelY, z: target.z }
      : { x: target.x, y: target.y, z: target.z }
  const d = { x: way.x - tip.x, y: way.y - tip.y, z: way.z - tip.z }
  const len = Math.hypot(d.x, d.y, d.z)
  const k = len <= dist ? 1 : dist / len
  const next = { x: tip.x + d.x * k, y: tip.y + d.y * k, z: tip.z + d.z * k }
  const pose = solvePose(next, s.machinePose.turretYaw, 0)
  if (!pose) return 'done' // can't go any further: stop where it is
  // Same rules as moving the boom by hand.
  const down = s.outriggers.state === 'down'
  if (!down && lmiFrac(next, pose, false) > DEPLOY_FRAC && lmiFrac(next, pose, false) > lmiFrac(tip, s.machinePose, false)) {
    askDeploy()
    return 'stopped'
  }
  if (lmiFrac(next, pose, down) > LIMIT_FRAC && lmiFrac(next, pose, down) > lmiFrac(tip, s.machinePose, down)) {
    lmiAtLimit()
    return 'stopped'
  }
  setTip(next, pose)
  return 'moving'
}
