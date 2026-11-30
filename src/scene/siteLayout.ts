// The job site layout, in meters. One place for every position and weight,
// so later steps (heat map, tilt and overweight alerts) read the same numbers the 3D world draws.
// x = right, z = toward the camera at the start, y = up.

import { roofOutline, insetOutline, wireLoop, isInside, squareDistance, edgeDistance, type Pt } from './roofShape'

// Placeholder limits until the industrial designer confirms (CLAUDE.md).
export const MAX_LOAD_LB = 1000
export const MAX_TILT_DEG = 9

// ---------- House ----------
// The footprint comes from the roof edge in Figma (see roofShape.ts). About 44 m x 34 m (144 ft x 113 ft).
export const HOUSE = {
  center: [0, -20] as [number, number], // x, z of the middle of the roof
  wallHeight: 6, // meters to the roof edge (about 19.5 ft)
  overhang: 0.5, // the roof ledge sticks out this far past the walls
  pitchDeg: 25, // hip roof: every side slopes up at this angle
}

/** The roof ledge (the roof edge seen from above), corner by corner. */
export const ROOF_OUTLINE: Pt[] = roofOutline(HOUSE.center[0], HOUSE.center[1])
/** The outside of the walls, corner by corner. */
export const WALL_OUTLINE: Pt[] = insetOutline(ROOF_OUTLINE, HOUSE.overhang)

// ---------- Wire ----------
// Runs a set distance outside the roof ledge, parallel to it everywhere, with rounded corners.
export const WIRE_OFFSET = 4.8 // meters (15.7 ft): far enough that the cab reaches the ledge with the turnstile fully sideways and the jib level, with a little margin (Hanne, 2026-11-29)

let wireCache: Pt[] | undefined
/** Points along the wire on the ground (x, z), about every 0.25 m, as a closed loop. */
export function wirePath(): Pt[] {
  wireCache ??= wireLoop(ROOF_OUTLINE, WIRE_OFFSET, 0.25)
  return wireCache
}

// ---------- Pond (dry for now) ----------
// A round, lumpy bowl in the ground just past the back east corner of the house (Hanne, 2026-11-29: the old long
// trench made shorter, rounder and more amorphous; water comes later). Its west bank runs over the wire there,
// steeper than the max tilt, so the truck still can't follow the wire through that stretch.
export const POND = {
  x: 32.8, // the middle of the bowl
  z: -28.5,
  radius: 7.5, // meters to the rim, before the wobble
  depth: 2.5, // meters down at the bottom
  bottom: 0.45, // the flat-ish bottom spans this much of the radius; the bank is the rest
  waterLevel: -0.45, // meters: the water surface sits a little below the grass, so a short bank shows
}

const smoothstep = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

/** The pond's rim distance from its middle in the direction `a` (radians): a few slow waves make it amorphous. */
const pondRim = (a: number) =>
  POND.radius * (1 + 0.11 * Math.sin(2 * a + 0.7) + 0.08 * Math.sin(3 * a + 2.1) + 0.04 * Math.sin(5 * a + 0.4))

// ---------- Uneven ground (Hanne, 2026-11-29) ----------
// Two layers on top of the pond:
//   Rolling: gentle swells, humps and dents of every size all over the yard, mostly 1-4°. The truck rocks a little, even on the wire.
//     It fades out next to the house walls, around the pond rim and along the material branch and pad, so the house,
//     the water and the loads sit level.
//   Steep spots: a handful of mounds and dips of different sizes and lumpy shapes, steeper than MAX_TILT_DEG at their sides. They fire the Uneven
//     ground alert and show on the HMI map as ground to avoid (traced from the real tilt in steepGround.ts). All of
//     them are kept off the wire, the branch, the material pad and the obstacles.
// Rolling: layered natural noise (Hanne, 2026-11-29: more amorphous, varying in size). Big soft swells, medium
// humps and small lumps on top of each other, with the pattern itself warped so nothing lines up in rows.
const NOISE_LAYERS = [
  // size (m), height (m)
  { size: 34, amp: 0.5 },
  { size: 15, amp: 0.2 },
  { size: 7, amp: 0.08 },
  { size: 3.2, amp: 0.02 },
]

/** A steady pseudo-random number from -1 to 1 for a grid corner. */
function hash(ix: number, iz: number, seed: number) {
  const n = Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453
  return (n - Math.floor(n)) * 2 - 1
}
/** Smooth value noise, about -1 to 1, with blobs about 1 unit across. */
function noise(x: number, z: number, seed: number) {
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const fx = x - ix
  const fz = z - iz
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10)
  const a = hash(ix, iz, seed)
  const b = hash(ix + 1, iz, seed)
  const c = hash(ix, iz + 1, seed)
  const d = hash(ix + 1, iz + 1, seed)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/**
 * Small mounds (height > 0) and dips (height < 0), steeper than MAX_TILT_DEG on their sides. Each has its own size,
 * a stretch in one direction (`stretch` along `angle`), and a wobbly outline (`wobble`), so none of them is a circle.
 */
export const STEEP_SPOTS = [
  { x: 2, z: 20, spread: 1.3, height: -0.75, stretch: 1.6, angle: 0.5, wobble: 0.3, seed: 1 }, // small dip, front yard
  { x: -24, z: 7, spread: 2.3, height: 1.3, stretch: 1.3, angle: 2.0, wobble: 0.25, seed: 2 }, // big mound, front left
  { x: 36, z: -4, spread: 1.1, height: -0.6, stretch: 1.2, angle: 1.0, wobble: 0.35, seed: 3 }, // little dip, front right
  { x: 21, z: 24, spread: 1.9, height: 1.0, stretch: 2.0, angle: 0.2, wobble: 0.3, seed: 4 }, // long mound out front
  { x: -4, z: -50, spread: 2.6, height: -1.3, stretch: 1.4, angle: 2.6, wobble: 0.3, seed: 5 }, // wide dip behind the house
  { x: -38, z: -40, spread: 1.5, height: 0.9, stretch: 1.7, angle: 1.4, wobble: 0.35, seed: 6 }, // mound, back left
  { x: 40, z: -46, spread: 2.0, height: -1.0, stretch: 1.5, angle: 0.9, wobble: 0.25, seed: 7 }, // dip, back right
]

/** How much a steep spot lifts or lowers the ground at (x, z). */
export function steepSpot(b: (typeof STEEP_SPOTS)[number], x: number, z: number) {
  const dx = x - b.x
  const dz = z - b.z
  const reach = b.spread * b.stretch * (1 + b.wobble) * 4
  if (dx * dx + dz * dz > reach * reach) return 0
  // Stretch along its angle, then wobble the outline with the direction around the middle.
  const c = Math.cos(b.angle)
  const s = Math.sin(b.angle)
  const along = (dx * c + dz * s) / b.stretch
  const across = -dx * s + dz * c
  const dir = Math.atan2(across, along)
  const edge = 1 + b.wobble * (0.6 * Math.sin(2 * dir + b.seed) + 0.4 * Math.sin(3 * dir + b.seed * 2.3))
  const r2 = (along * along + across * across) / (edge * edge)
  return b.height * Math.exp(-r2 / (2 * b.spread * b.spread))
}

/** Distance from (x, z) to the line from a to b. */
function segDistance(x: number, z: number, a: { x: number; z: number }, b: { x: number; z: number }) {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)))
  return Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz))
}

/** The gentle swells, faded out where things need level ground. */
function rolling(x: number, z: number, dPond: number) {
  if (isInside(WALL_OUTLINE, x, z)) return 0
  const fade =
    smoothstep(0.3, 6.5, edgeDistance(WALL_OUTLINE, x, z)) *
    smoothstep(POND.radius * 1.15, POND.radius * 1.9, dPond) *
    smoothstep(4, 10, segDistance(x, z, BRANCH.start, MATERIAL_SPOT))
  if (fade === 0) return 0
  // Warp where the noise is read with another, slower noise, so the swells come out lumpy and uneven.
  const wx = x + noise(x / 23, z / 23, 11) * 6
  const wz = z + noise(x / 23, z / 23, 12) * 6
  let h = 0
  NOISE_LAYERS.forEach((l, i) => (h += l.amp * noise(wx / l.size, wz / l.size, i + 1)))
  return h * fade
}

/** Ground height in meters at (x, z): the pond, the rolling swells and the steep spots. */
export function groundHeight(x: number, z: number): number {
  const dx = x - POND.x
  const dz = z - POND.z
  const d = Math.hypot(dx, dz)
  let h = rolling(x, z, d)
  for (const b of STEEP_SPOTS) h += steepSpot(b, x, z)
  return h + pondBowl(x, z)
}

/** How far the pond bowl lowers the ground at (x, z): 0 outside it, -POND.depth at the bottom. */
export function pondBowl(x: number, z: number) {
  const dx = x - POND.x
  const dz = z - POND.z
  const d = Math.hypot(dx, dz)
  if (d > POND.radius * 1.3) return 0
  const u = d / pondRim(Math.atan2(dz, dx)) // 0 in the middle, 1 at the rim
  return -POND.depth * (1 - smoothstep(POND.bottom, 1, u))
}

/** How steep the ground is at (x, z), in degrees. Looks at the ground about a meter around the spot. */
export function groundTiltDeg(x: number, z: number): number {
  const d = 1
  const dx = (groundHeight(x + d, z) - groundHeight(x - d, z)) / (2 * d)
  const dz = (groundHeight(x, z + d) - groundHeight(x, z - d)) / (2 * d)
  return (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI
}

// ---------- Obstacles ----------
// Bushes are lumpy clusters, posts are small and round, like the heat map reference in Figma.
export type Obstacle = { id: string; kind: 'bush' | 'post'; x: number; z: number; radius: number; height: number }

export const OBSTACLES: Obstacle[] = [
  // Along the front of the house, just outside the wire
  { id: 'bush-front-1', kind: 'bush', x: -13.3, z: -0.7, radius: 1.0, height: 1.3 },
  { id: 'bush-front-2', kind: 'bush', x: 13.3, z: 2, radius: 0.9, height: 1.1 },
  // West side, behind the material branch
  { id: 'bush-west-1', kind: 'bush', x: -33.3, z: -22.5, radius: 1.2, height: 1.6 }, // clear of the material branch
  { id: 'bush-west-2', kind: 'bush', x: -29.3, z: -26.3, radius: 1.0, height: 1.3 },
  // Back of the house
  { id: 'bush-back-1', kind: 'bush', x: -1.6, z: -44.9, radius: 1.1, height: 1.4 },
  // Out in the yard
  { id: 'bush-yard-1', kind: 'bush', x: 29.7, z: 9.7, radius: 1.4, height: 1.8 },
  // Posts: a mailbox, a lamp post, a fence post
  { id: 'post-mailbox', kind: 'post', x: 10.9, z: 12.9, radius: 0.12, height: 1.1 },
  { id: 'post-lamp', kind: 'post', x: -15.2, z: 0.2, radius: 0.1, height: 2.2 },
  { id: 'post-fence', kind: 'post', x: 28.9, z: 0.8, radius: 0.12, height: 1.2 },
]

// ---------- Material spot ----------
// Where the loads wait. One is normal, one is over MAX_LOAD_LB to trigger the Overweight load flow.
// ---------- Material run (Figma "Material Run Flow") ----------
// The material spot sits left of the house, joined to the house wire by a short straight branch. The truck rides
// the branch out to it, forks first, and stops with the forks just short of the normal load. The overweight load
// is beside it. (Set beforehand in other software, doc "Material run".)
// Where the branch leaves the wire: the wire point nearest this spot, on the house's left side.
const BRANCH_TOWARD = { x: -40, z: -11 }
const BRANCH_DIR = { x: -1, z: 0 } // straight out to the left
export const BRANCH_LENGTH = 9 // meters, junction to where the truck's middle stops
const FORKS_AHEAD = 2.54 // meters from the truck's middle to the middle of its forks (folded)

function branchJunction(): Pt {
  const w = wirePath()
  let best: Pt = w[0]
  let bestD = Infinity
  for (const p of w) {
    const d = Math.hypot(p[0] - BRANCH_TOWARD.x, p[1] - BRANCH_TOWARD.z)
    if (d < bestD) [best, bestD] = [p, d]
  }
  return best
}
const J = branchJunction()
/** The wire branch to the materials: from the junction on the house wire to where the truck stops. */
export const BRANCH = {
  start: { x: J[0], z: J[1] },
  end: { x: J[0] + BRANCH_DIR.x * BRANCH_LENGTH, z: J[1] + BRANCH_DIR.z * BRANCH_LENGTH },
  dir: BRANCH_DIR,
  length: BRANCH_LENGTH,
  // Facing out along the branch (the truck faces (-sin h, -cos h)).
  heading: Math.atan2(-BRANCH_DIR.x, -BRANCH_DIR.z),
}
const loadX = BRANCH.end.x + BRANCH_DIR.x * (FORKS_AHEAD + 1)
const loadZ = BRANCH.end.z + BRANCH_DIR.z * (FORKS_AHEAD + 1)
/** The gravel pad the loads sit on, and the map pin. */
export const MATERIAL_SPOT = { x: loadX, z: loadZ - 1.4, width: 3, depth: 6 }
/** Where the Material spot pin sits on the map: at the end of the branch, on the normal load. */
export const MATERIAL_PIN = { x: loadX, z: loadZ }

export type Load = { id: string; label: string; weightLb: number; x: number; z: number; bundles: number }

export const LOADS: Load[] = [
  { id: 'load-normal', label: 'Normal load', weightLb: 800, x: loadX, z: loadZ, bundles: 4 },
  { id: 'load-overweight', label: 'Overweight load', weightLb: 1400, x: loadX, z: loadZ - 2.8, bundles: 7 },
]

export const TRUCK_START: [number, number, number] = [-6, 0, 9]

/** The roof surface at (x, z), ignoring what sits on it. */
function roofSurface(x: number, z: number) {
  return HOUSE.wallHeight + squareDistance(ROOF_OUTLINE, x, z) * Math.tan((HOUSE.pitchDeg * Math.PI) / 180)
}

// ---------- Things on the roof (Hanne): a chimney and two vents. The cab and the operator have to go around them. ----------
// Like the chimney and round vents in the Figma roof render. Placed well inside the roof, away from the edges where
// the cab usually lands. Each is a square footprint (half = half its width) standing `height` above the roof.
export type RoofItem = { id: string; kind: 'chimney' | 'vent'; x: number; z: number; half: number; height: number }
export const ROOF_ITEMS: RoofItem[] = [
  { id: 'chimney', kind: 'chimney', x: 12, z: -28, half: 0.6, height: 1.6 },
  { id: 'vent-1', kind: 'vent', x: -8, z: -26, half: 0.25, height: 0.45 },
  { id: 'vent-2', kind: 'vent', x: 3, z: -15, half: 0.25, height: 0.45 },
]
/** The roof item at (x, z), counting `margin` meters around it, or null. */
export function roofItemAt(x: number, z: number, margin = 0): RoofItem | null {
  return ROOF_ITEMS.find((i) => Math.abs(x - i.x) <= i.half + margin && Math.abs(z - i.z) <= i.half + margin) ?? null
}
/** The top of a roof item (its base is the roof under its middle). */
export const roofItemTop = (i: RoofItem) => roofSurface(i.x, i.z) + i.height

/** How high the house is at (x, z), in meters: the roof surface (or a chimney or vent on it) over the roof, 0 elsewhere. */
export function houseHeightAt(x: number, z: number): number {
  if (!isInside(ROOF_OUTLINE, x, z)) return 0
  const r = roofSurface(x, z)
  const item = roofItemAt(x, z)
  return item ? Math.max(r, roofItemTop(item)) : r
}
