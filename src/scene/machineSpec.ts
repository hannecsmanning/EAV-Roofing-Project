// The roofing lift's size and pose. The 3D model is in Machine.tsx.

/** The model is drawn at the size of the industrial designer's renders, then scaled down so it sits well below the roof edge. */
export const MACHINE_SCALE = 0.8

/** The renders' size, in meters: 7.3 m (24 ft) long with the forks, 2.4 m (8 ft) wide, cab roof 3 m (10 ft) high. */
export const MACHINE_DESIGN = { length: 7.3, width: 2.4, height: 3 }

/** The machine's real size in the sim, in meters (about 19.5 ft long, 6.4 ft wide, 8 ft high). */
export const MACHINE = {
  length: MACHINE_DESIGN.length * MACHINE_SCALE,
  width: MACHINE_DESIGN.width * MACHINE_SCALE,
  height: MACHINE_DESIGN.height * MACHINE_SCALE,
}

/** How the moving parts are posed. Angles in radians, extend in meters (at design size). */
export type MachinePose = {
  turretYaw: number // turnstile turning left (+) or right (-)
  lowerPitch: number // lower boom tipping up from lying flat, pointing back (folded)
  upperPitch: number // upper boom's angle up from pointing forward flat (folded = 0)
  extend: number // how far the upper boom telescopes out
  jib: number // which side of the boom tip the cab hangs: -1 left (folded), +1 right, 0 straight in front
  jibPitch: number // how far the jib angles down from level (radians, 0 to JIB.maxPitch) while the boom is up
}

/** Drive mode: everything folded down, cab resting on the front of the deck at the left. */
export const FOLDED: MachinePose = { turretYaw: 0, lowerPitch: 0, upperPitch: 0, extend: 0, jib: -1, jibPitch: 0 }

// ---------- Boom chain (model units: the renders' size, before MACHINE_SCALE) ----------
// The machine's own directions: forward = -z (forks), right = +x, up = +y, middle of its length at z = 0.
// Figma "Machine References" (Hanne, 2026-11-29: the "extended" and "full folded" diagrams and the side view):
//   - The turnstile sits on the back of the chassis and turns 90° each way, carrying the boom.
//   - Z-fold boom along one side of the turnstile: the lower boom hinges near the front of the turnstile and, folded,
//     points back to the elbow at the back. The upper boom runs from the elbow forward, over the lower boom, to the
//     jib. Raised, the lower boom tips up and back, and the upper boom reaches up and forward over it.
//     The upper boom telescopes.
//   - The jib holds the cab level and always facing the same way as the truck (forks forward, parallel to the
//     building), and swings it to whichever side of the boom tip the building is on.
//   - Folded, the cab rests on the front of the deck on the left, beside the front end of the boom.

/** Distance along the machine from its back bumper, turned into the model's z. */
export const fromBack = (d: number) => MACHINE_DESIGN.length / 2 - d

/** The turnstile's turning point: in the middle of the housing, at its base. */
export const TURRET = { x: 0, y: 1.46, z: fromBack(1.7) }
/** The boom lies this far to the right of the turning point (in the turnstile's own directions). */
export const BOOM_SIDE = 0.85
/** The lower boom's hinge, in the turnstile's own directions: this far forward of the turning point, this high. */
export const LOWER_HINGE = { u: 1.45, y: 2.45 }
/** Boom lengths (the diagram: the upper boom is about 1.8 times the lower). */
export const LOWER_BOOM = 3.3 // longer (Hanne, 2026-11-29): the elbow sits further back on the longer turnstile
export const UPPER_BOOM = 4.85 // grew with the lower boom, so the folded tip (and the cab) stay where they were
/** The boom tip when folded: at the front end of the folded boom, beside the cab. */
export const FOLDED_TIP = {
  x: TURRET.x + BOOM_SIDE,
  y: LOWER_HINGE.y,
  z: TURRET.z - (LOWER_HINGE.u - LOWER_BOOM + UPPER_BOOM),
}
/** The cab's floor, half width and half depth. Narrower than the machine so the folded boom fits beside it. */
export const CAB_HALF = { x: 0.8, z: 1.2 }

/**
 * The jib (Figma "Close ups of cab and jib", Hanne 2026-11-29): a shaft with a universal joint at each end, from the
 * boom tip to a bracket low on the cab's side, at floor level. Raised, it's level and the cab sits beside the tip.
 * Folded, it angles down from the tip to the cab resting on the deck. It levels out as the cab lifts off the deck.
 */
export const JIB = {
  length: 2.05, // about 1.6 m
  foldedDrop: LOWER_HINGE.y - 0.45, // folded: from the boom tip down to the cab floor on the deck
  raisedDrop: 0.15, // raised: the bracket sits just under the tip
  levelOver: 1.5, // the jib is level once the tip is this far above its folded height
  maxPitch: (45 * Math.PI) / 180, // raised, it can angle down to about 45° from level, never up (Hanne, 2026-11-29)
}
/** How far the jib drops from the boom tip to the cab's bracket (model units), for a tip height and how far the jib is
 *  angled down. Near the deck it angles down to reach the cab resting there; raised it's level unless angled down. */
export function jibDrop(tipY: number, pitch = 0) {
  const k = Math.min(1, Math.max(0, (tipY - LOWER_HINGE.y) / JIB.levelOver))
  const t = k * k * (3 - 2 * k)
  const deck = JIB.foldedDrop + (JIB.raisedDrop - JIB.foldedDrop) * t
  return Math.max(deck, JIB.length * Math.sin(Math.min(JIB.maxPitch, Math.max(0, pitch))))
}
/** Where the cab floor's middle sits relative to the boom tip, in the truck's own directions (the cab never turns).
 *  `jib`: -1 cab to the left of the tip, 0 in front, +1 to the right. `tipY`: the tip's height. */
export function cabFromTip(jib: number, tipY: number, pitch = 0) {
  const a = Math.PI / 2 - (jib * Math.PI) / 2
  const c = Math.cos(a)
  const s = Math.sin(a)
  const drop = jibDrop(tipY, pitch)
  // The bracket is on the cab's side facing the tip: half the cab's width to the side, half its depth in front.
  const bracket = 1 / Math.hypot(c / CAB_HALF.x, s / CAB_HALF.z)
  const out = Math.sqrt(JIB.length ** 2 - drop ** 2) + bracket
  return { x: out * c, y: -drop, z: -out * s }
}
/** How high the boom tip is for a pose (model units), worked forward from the hinge. */
export function tipHeight(pose: MachinePose) {
  return LOWER_HINGE.y + LOWER_BOOM * Math.sin(pose.lowerPitch) + (UPPER_BOOM + pose.extend) * Math.sin(pose.upperPitch)
}
/** The cab's middle, out from the boom tip, when raised (the jib level). */
export const JIB_RAISED_OUT = Math.sqrt(JIB.length ** 2 - JIB.raisedDrop ** 2) + CAB_HALF.x
/** Which side the jib puts the cab for a turnstile angle: left (where it rests folded), swinging over to the right as
 *  the boom turns right past about 5°, all the way by about 15°. */
export function jibForYaw(yaw: number) {
  const t = Math.min(1, Math.max(0, (-yaw - 0.09) / 0.18))
  return -1 + 2 * t * t * (3 - 2 * t)
}
const deg = (d: number) => (d * Math.PI) / 180
/** Placeholder limits until the industrial designer confirms (real-world meters are converted to model units). */
export const LIMITS = {
  turret: deg(90), // 180° in total: a full 90° each way from forward (Hanne)
  lowerMin: 0,
  lowerMax: deg(60), // the lower boom tips up and back to about 60°; the telescope does the rest (Hanne, 2026-11-29)
  upperMin: deg(-75), // the upper boom can point down toward the cab...
  upperMax: deg(80), // ...or up
  extendMax: 7.5 / MACHINE_SCALE, // telescope: 7.5 m, enough for the 8 m reach up the roof (Hanne, 2026-11-29)
  reachMax: 8 / MACHINE_SCALE, // from the turnstile, sideways or forward: 8 m (Hanne, 2026-11-29)
  cabFloorMax: 12, // highest the cab floor goes above the ground, in real meters: up to the ridge (Hanne, 2026-11-29)
  liftFirst: 0.6, // the cab has to rise this far (model units) off the deck before it can move sideways or forward
}
