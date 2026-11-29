// Straightened routes along the wire (Hanne, 2026-11-29). On an automatic move (Pick a spot, a spot tapped on the wire,
// the material run), the truck doesn't trace every jog in the wire when it's only passing through: the route cuts
// straight wherever that stays safe, and only follows the wire exactly near the start and near the stop, so it still
// stops lined up with the zone. Driving the wire by hand (W and S) still follows every corner.
// "Safe": at least as far from the house as the wire is, clear of bushes and posts, and off the steep slope. Big corners
// around the ends of the house can't be cut that way, so they stay rounded.
// The truck stays connected the whole time; the maps draw this route.
import type { Spot } from '../store'
import { pointAt, routeLength, nearestOnWire } from './wireTrack'
import { ROOF_OUTLINE, WIRE_OFFSET, OBSTACLES, MAX_TILT_DEG, groundTiltDeg } from './siteLayout'
import { isInside, edgeDistance } from './roofShape'

const KEEP_START_M = 2 // follow the wire exactly for this long after starting
const KEEP_END_M = 4 // and for this long before stopping
const SAMPLE_M = 1 // the wire is looked at every meter when planning
const HOUSE_CLEAR_M = WIRE_OFFSET - 0.15 // at least about as far from the roof edge as the wire
const OBSTACLE_CLEAR_M = 1.3 // the truck's half width plus a little, around bushes and posts
const LOOK_AHEAD_M = 80 // the longest straight stretch it looks for
const HALF_WHEELBASE = 2 // the same rail-like pose as poseOnWire

type Route = { s0: number; s1: number; way: 1 | -1; pts: Spot[]; cum: number[]; total: number }

/** Is the straight line from a to b safe for the truck? */
function clear(a: Spot, b: Spot) {
  const len = Math.hypot(b.x - a.x, b.z - a.z)
  const n = Math.max(1, Math.ceil(len / 0.5))
  for (let i = 0; i <= n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n
    const z = a.z + ((b.z - a.z) * i) / n
    if (isInside(ROOF_OUTLINE, x, z) || edgeDistance(ROOF_OUTLINE, x, z) < HOUSE_CLEAR_M) return false
    if (OBSTACLES.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius + OBSTACLE_CLEAR_M)) return false
    if (groundTiltDeg(x, z) > MAX_TILT_DEG - 0.5) return false
  }
  return true
}

/** Plan the straightened route from s0 to s1 along the wire, going `way`. */
function plan(s0: number, s1: number, way: 1 | -1): Route {
  const length = routeLength(s0, s1, way)
  const count = Math.max(1, Math.ceil(length / SAMPLE_M))
  const wire = Array.from({ length: count + 1 }, (_, k) => pointAt(s0 + way * Math.min(k * SAMPLE_M, length)))
  const a = Math.min(count, Math.ceil(KEEP_START_M / SAMPLE_M))
  const b = Math.max(a, count - Math.ceil(KEEP_END_M / SAMPLE_M))
  const pts: Spot[] = wire.slice(0, a + 1)
  // In between: from each point, jump to the farthest later point it can reach in a straight, safe line.
  let i = a
  while (i < b) {
    let best = i + 1
    const far = Math.min(b, i + Math.ceil(LOOK_AHEAD_M / SAMPLE_M))
    for (let j = far; j > i + 1; j--) {
      if (clear(wire[i], wire[j])) {
        best = j
        break
      }
    }
    pts.push(wire[best])
    i = best
  }
  for (let k = b + 1; k <= count; k++) pts.push(wire[k])
  const cum = [0]
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z))
  return { s0, s1, way, pts, cum, total: cum[cum.length - 1] }
}

let active: { r: Route; d: number } | null = null

/** Plan a straightened route and start at its beginning. */
export function startStraight(s0: number, s1: number, way: 1 | -1) {
  active = { r: plan(s0, s1, way), d: 0 }
}
/** Is a straightened route going to `s1` already planned? */
export const straightTo = (s1: number) => !!active && Math.abs(active.r.s1 - s1) < 1e-6
export function clearStraight() {
  active = null
}

/** A point `t` meters along the route. Before the start and past the end it carries on along the wire. */
function pointAlong(r: Route, t: number): Spot {
  if (t <= 0) return pointAt(r.s0 + r.way * t)
  if (t >= r.total) return pointAt(r.s1 + r.way * (t - r.total))
  let k = 1
  while (k < r.cum.length - 1 && r.cum[k] < t) k++
  const a = r.pts[k - 1]
  const b = r.pts[k]
  const f = (t - r.cum[k - 1]) / (r.cum[k] - r.cum[k - 1] || 1)
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }
}

/** Move along the route. True once it has reached the end. */
export function advanceStraight(step: number) {
  if (!active) return true
  active.d = Math.min(active.r.total, active.d + step)
  return active.d >= active.r.total - 1e-6
}

/** Where the truck sits and faces on the route (the same rail-like pose as on the wire). `dir`: which way is forward. */
export function straightPose(dir: 1 | -1) {
  if (!active) return null
  const { r, d } = active
  // Forward along the wire is +s when dir = 1. The route runs `way` along the wire.
  const sign = dir === r.way ? 1 : -1
  const front = pointAlong(r, d + sign * HALF_WHEELBASE)
  const rear = pointAlong(r, d - sign * HALF_WHEELBASE)
  const fx = front.x - rear.x
  const fz = front.z - rear.z
  return { x: (front.x + rear.x) / 2, z: (front.z + rear.z) / 2, heading: Math.atan2(-fx, -fz) }
}

/** The nearest spot on the wire to where the truck is on the route (meters along the wire). */
export function straightWireS() {
  if (!active) return null
  const p = pointAlong(active.r, active.d)
  return nearestOnWire(p.x, p.z).s
}

/** The route for the maps: the part already driven and the part still ahead. */
export function straightParts() {
  if (!active) return null
  const { r, d } = active
  const here = pointAlong(r, d)
  let k = 1
  while (k < r.cum.length && r.cum[k] <= d) k++
  return { driven: r.pts.slice(0, k).concat([here]), ahead: [here].concat(r.pts.slice(k)) }
}
