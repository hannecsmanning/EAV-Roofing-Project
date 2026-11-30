// "Ground to avoid" (Figma "alert flows"): parts of the ground too steep for the machine, as outlines on the map.
// Traced from the real ground (the same tilt the Uneven ground alert uses), so the map and the alert always agree.
import { groundTiltDeg, MAX_TILT_DEG, STEEP_SPOTS, POND, steepSpot, pondBowl } from './siteLayout'
import { terrain } from '../tokens/tokens'
import { isInside, type Pt } from './roofShape'

const AREA = { minX: -70, maxX: 70, minZ: -80, maxZ: 60 } // the part of the site to check, in meters
const CELL = 0.5

/** Outlines (closed loops of [x, z] points) around every patch of ground at or over the max tilt. */
export function steepPatches(): Pt[][] {
  const cols = Math.ceil((AREA.maxX - AREA.minX) / CELL)
  const rows = Math.ceil((AREA.maxZ - AREA.minZ) / CELL)
  // Inside a patch where the value is >= 0.
  const f: number[] = new Array((cols + 1) * (rows + 1))
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) f[r * (cols + 1) + c] = groundTiltDeg(AREA.minX + c * CELL, AREA.minZ + r * CELL) - MAX_TILT_DEG
  const val = (c: number, r: number) => f[r * (cols + 1) + c]
  const inside = (c: number, r: number) => val(c, r) >= 0

  // Marching squares: line pieces where the edge of a patch crosses each cell, joined up by shared grid lines.
  type Cross = { id: string; p: Pt }
  const cross = (c1: number, r1: number, c2: number, r2: number): Cross => {
    if (c2 < c1 || r2 < r1) [c1, r1, c2, r2] = [c2, r2, c1, r1]
    const a = val(c1, r1)
    const t = a / (a - val(c2, r2))
    return { id: `${r1 === r2 ? 'h' : 'v'}${c1},${r1}`, p: [AREA.minX + (c1 + (c2 - c1) * t) * CELL, AREA.minZ + (r1 + (r2 - r1) * t) * CELL] }
  }
  const links = new Map<string, string[]>()
  const pointOf = new Map<string, Pt>()
  const link = (a: Cross, b: Cross) => {
    for (const [p, q] of [[a, b], [b, a]]) {
      pointOf.set(p.id, p.p)
      if (!links.has(p.id)) links.set(p.id, [])
      links.get(p.id)!.push(q.id)
    }
  }
  const crosses = (c1: number, r1: number, c2: number, r2: number) => inside(c1, r1) !== inside(c2, r2)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const e: Cross[] = []
      if (crosses(c, r, c + 1, r)) e.push(cross(c, r, c + 1, r))
      if (crosses(c + 1, r, c + 1, r + 1)) e.push(cross(c + 1, r, c + 1, r + 1))
      if (crosses(c + 1, r + 1, c, r + 1)) e.push(cross(c + 1, r + 1, c, r + 1))
      if (crosses(c, r + 1, c, r)) e.push(cross(c, r + 1, c, r))
      if (e.length === 2) link(e[0], e[1])
      else if (e.length === 4) {
        link(e[0], e[1])
        link(e[2], e[3])
      }
    }
  }

  const used = new Set<string>()
  const loops: Pt[][] = []
  for (const start of links.keys()) {
    if (used.has(start)) continue
    const loop: Pt[] = []
    let k: string | undefined = start
    while (k && !used.has(k)) {
      used.add(k)
      loop.push(pointOf.get(k)!)
      k = links.get(k)!.find((n) => !used.has(n))
    }
    if (loop.length > 8) loops.push(smooth(loop))
  }
  // A mound or dip is steep only around its sides, so it traces as a ring with a flat middle. The middle is part of
  // the hazard too: drop any loop that sits inside another, so each spot shows as one solid patch.
  return loops.filter((l, i) => !loops.some((o, j) => j !== i && isInside(o, l[0][0], l[0][1])))
}

/** Round off the stair-steps of the grid (Chaikin smoothing), for a soft, amorphous edge like the Figma shape. */
function smooth(pts: Pt[], passes = 3): Pt[] {
  let out = pts
  for (let i = 0; i < passes; i++) {
    const next: Pt[] = []
    for (let j = 0; j < out.length; j++) {
      const a = out[j]
      const b = out[(j + 1) % out.length]
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    out = next
  }
  return out
}

// ---------- Shading for the map (Hanne, 2026-11-29) ----------
// Each steep mound, dip and the pond as soft gray terrain shading, like the objects on the map: darker where the
// ground is lowest, lighter where it's highest, fading out into the plain ground with no outline. The whole bump or
// dent is shaded, not just the too-steep part. The gentle swells elsewhere aren't drawn.

const SHADE_CELL = 0.25 // meters per pixel

/** Each steep feature: how much it lifts or lowers the ground, its deepest or highest value, and its reach. */
const features = [
  ...STEEP_SPOTS.map((b) => ({
    at: (x: number, z: number) => steepSpot(b, x, z),
    peak: b.height,
    x: b.x,
    z: b.z,
    reach: b.spread * b.stretch * (1 + b.wobble) * 3,
  })),
  { at: pondBowl, peak: -POND.depth, x: POND.x, z: POND.z, reach: POND.radius * 1.3 },
]

const hexRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

let shadeCache: { x: number; z: number; w: number; h: number; shade: string; mask: string } | undefined
/**
 * Two pictures over the same area of the site: `shade` (the gray terrain shading) and `mask` (white wherever the
 * shading shows, for the heat glow to sit inside). x, z, w, h place them on the map in meters.
 */
export function steepShading() {
  if (shadeCache) return shadeCache
  const minX = Math.min(...features.map((f) => f.x - f.reach))
  const maxX = Math.max(...features.map((f) => f.x + f.reach))
  const minZ = Math.min(...features.map((f) => f.z - f.reach))
  const maxZ = Math.max(...features.map((f) => f.z + f.reach))
  const cols = Math.ceil((maxX - minX) / SHADE_CELL)
  const rows = Math.ceil((maxZ - minZ) / SHADE_CELL)
  const make = () => {
    const c = document.createElement('canvas')
    c.width = cols
    c.height = rows
    const ctx = c.getContext('2d')!
    return { c, ctx, img: ctx.createImageData(cols, rows) }
  }
  const shade = make()
  const mask = make()
  const low = hexRgb(terrain.low)
  const high = hexRgb(terrain.high)
  for (let r = 0; r < rows; r++)
    for (let col = 0; col < cols; col++) {
      const x = minX + (col + 0.5) * SHADE_CELL
      const z = minZ + (r + 0.5) * SHADE_CELL
      // The feature that shapes this spot most: how far along it is from plain ground (0) to its peak or bottom (1).
      let strength = 0
      let dip = false
      for (const f of features) {
        if (Math.abs(x - f.x) > f.reach || Math.abs(z - f.z) > f.reach) continue
        const k = f.at(x, z) / f.peak
        if (k > strength) [strength, dip] = [k, f.peak < 0]
      }
      if (strength < 0.02) continue
      // Lower is darker: a dip darkens toward its bottom, a mound lightens toward its top.
      const light = dip ? 1 - strength : 0.35 + 0.65 * strength
      const alpha = Math.min(1, strength / 0.35) ** 1.5 * 0.9 // soft fade at the outer edge
      const i = (r * cols + col) * 4
      for (let k = 0; k < 3; k++) shade.img.data[i + k] = low[k] + (high[k] - low[k]) * light
      shade.img.data[i + 3] = alpha * 255
      mask.img.data[i] = mask.img.data[i + 1] = mask.img.data[i + 2] = 255
      mask.img.data[i + 3] = alpha * 255
    }
  shade.ctx.putImageData(shade.img, 0, 0)
  mask.ctx.putImageData(mask.img, 0, 0)
  shadeCache = { x: minX, z: minZ, w: cols * SHADE_CELL, h: rows * SHADE_CELL, shade: shade.c.toDataURL(), mask: mask.c.toDataURL() }
  return shadeCache
}
