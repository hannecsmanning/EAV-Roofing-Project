// The pond's water (Hanne, 2026-11-29): reflective and flowing. three.js's Water2 mirrors the sky, house and trees,
// lets the pond floor show through, and slides two ripple patterns across the surface so it looks like it moves.
// The surface is a flat disc a little bigger than the pond at the water level. The grass around the pond is higher
// than the water, so it hides the disc everywhere except inside the bowl, and the shoreline follows the bank.
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { Water } from 'three/examples/jsm/objects/Water2.js'
import { scene } from '../tokens/tokens'
import { POND } from './siteLayout'
import { seeded, toonGradient } from './look'

/** A tiling ripple texture: a few soft waves at random angles, turned into surface normals (which way the water tilts). */
function rippleNormals(seed: number) {
  const size = 256
  const rand = seeded(seed)
  // Whole-number wave counts across the tile, so the pattern repeats with no seam.
  const waves = Array.from({ length: 7 }, () => ({
    fx: Math.round((rand() - 0.5) * 7),
    fz: Math.round((rand() - 0.5) * 7),
    phase: rand() * Math.PI * 2,
    amp: 0.4 + rand() * 0.6,
  }))
  const height = (x: number, z: number) =>
    waves.reduce((h, w) => h + w.amp * Math.sin(((w.fx * x + w.fz * z) / size) * Math.PI * 2 + w.phase), 0)
  const data = new Uint8Array(size * size * 4)
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      const dx = height(x + 1, z) - height(x - 1, z)
      const dz = height(x, z + 1) - height(x, z - 1)
      const n = new THREE.Vector3(-dx * 2, -dz * 2, 1).normalize()
      const i = (z * size + x) * 4
      data[i] = (n.x * 0.5 + 0.5) * 255
      data[i + 1] = (n.y * 0.5 + 0.5) * 255
      data[i + 2] = (n.z * 0.5 + 0.5) * 255
      data[i + 3] = 255
    }
  const t = new THREE.DataTexture(data, size, size)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.needsUpdate = true
  return t
}

export function Pond() {
  const water = useMemo(() => {
    const w = new Water(new THREE.CircleGeometry(POND.radius * 1.3, 96), {
      color: scene.water,
      scale: 2, // the ripple pattern repeats about this many times across the pond
      flowDirection: new THREE.Vector2(0.8, 0.6),
      flowSpeed: 0.04,
      reflectivity: 0.35,
      textureWidth: 512,
      textureHeight: 512,
      normalMap0: rippleNormals(5),
      normalMap1: rippleNormals(9),
    })
    w.rotation.x = -Math.PI / 2
    w.position.set(POND.x, POND.waterLevel, POND.z)
    return w
  }, [])
  return (
    <>
      <primitive object={water} />
      {LILY_CLUSTERS.map((c, i) => (
        <LilyCluster key={i} {...c} seed={i + 1} />
      ))}
      {KOI.map((k, i) => (
        <Koi key={i} {...k} />
      ))}
    </>
  )
}

const Toon = ({ c, side }: { c: string; side?: THREE.Side }) => (
  <meshToonMaterial color={c} gradientMap={toonGradient} side={side} />
)

// ---------- Lily pads and lotus flowers (Hanne, 2026-11-29) ----------
// A few clusters floating on the water: round pads with the little notch cut out, some with a pink lotus on top.
// Positions are meters from the middle of the pond, all well inside the water.
const LILY_CLUSTERS = [
  { x: -2.6, z: 1.8, pads: 7, lotus: 2 },
  { x: 2.9, z: -1.6, pads: 6, lotus: 1 },
  { x: 0.6, z: 3.4, pads: 4, lotus: 1 },
]
const SURFACE = POND.waterLevel + 0.015

/** One lily pad: a flat disc with a wedge-shaped notch, like the real ones. */
const padGeometry = (() => {
  const g = new THREE.CircleGeometry(1, 28, 0.22, Math.PI * 2 - 0.44)
  g.rotateX(-Math.PI / 2)
  return g
})()

function LilyCluster({ x, z, pads, lotus, seed }: { x: number; z: number; pads: number; lotus: number; seed: number }) {
  const group = useRef<THREE.Group>(null)
  const items = useMemo(() => {
    const rand = seeded(seed * 17)
    return Array.from({ length: pads }, (_, i) => {
      const a = rand() * Math.PI * 2
      const r = i === 0 ? 0 : 0.45 + rand() * 0.8
      return {
        x: Math.cos(a) * r,
        z: Math.sin(a) * r,
        size: 0.3 + rand() * 0.2,
        turn: rand() * Math.PI * 2,
        dark: rand() < 0.4,
        flower: i < lotus,
      }
    })
  }, [pads, lotus, seed])
  // The pads drift and turn very slowly, as if the water is moving them.
  useFrame(({ clock }) => {
    if (!group.current) return
    const t = clock.elapsedTime * 0.15 + seed
    group.current.position.set(POND.x + x + Math.sin(t) * 0.12, SURFACE, POND.z + z + Math.cos(t * 0.8) * 0.12)
    group.current.rotation.y = Math.sin(t * 0.5) * 0.15
  })
  return (
    <group ref={group} position={[POND.x + x, SURFACE, POND.z + z]}>
      {items.map((p, i) => (
        <group key={i} position={[p.x, i * 0.002, p.z]} rotation={[0, p.turn, 0]}>
          <mesh geometry={padGeometry} scale={p.size} receiveShadow>
            <Toon c={p.dark ? scene.lilyPadDark : scene.lilyPad} side={THREE.DoubleSide} />
          </mesh>
          {p.flower && <Lotus />}
        </group>
      ))}
    </group>
  )
}

/** A lotus flower: an outer ring of blush petals, a paler inner ring, and a yellow middle. */
function Lotus() {
  const ring = (n: number, r: number, tilt: number, y: number, len: number, color: string, offset = 0) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 + offset
      return (
        <group key={`${color}${i}`} rotation={[0, -a, 0]}>
          <mesh position={[r, y, 0]} rotation={[0, 0, -tilt]} scale={[len, 0.035, 0.07]} castShadow>
            <sphereGeometry args={[1, 10, 8]} />
            <Toon c={color} />
          </mesh>
        </group>
      )
    })
  return (
    <group position={[0, 0.02, 0]} scale={1.4}>
      {ring(8, 0.1, 0.5, 0.05, 0.12, scene.lotusPetal)}
      {ring(6, 0.06, 1.0, 0.09, 0.09, scene.lotusPetalInner, 0.3)}
      <mesh position={[0, 0.09, 0]} scale={[1, 0.6, 1]}>
        <sphereGeometry args={[0.045, 12, 8]} />
        <Toon c={scene.lotusCenter} />
      </mesh>
    </group>
  )
}

// ---------- Koi (Hanne, 2026-11-29) ----------
// A few koi swimming slow, wandering loops just under the surface. Orange with white patches, or white with orange.
// Each loop is a circle with a wobble, so the paths look natural and never reach the shallow edge.
const KOI = [
  { r: 3.2, wobble: 0.7, speed: 0.22, phase: 0, main: scene.koiOrange, patch: scene.koiWhite },
  { r: 2.4, wobble: 0.5, speed: -0.28, phase: 2.1, main: scene.koiWhite, patch: scene.koiOrange },
  { r: 3.7, wobble: 0.4, speed: 0.18, phase: 4.0, main: scene.koiOrange, patch: scene.koiOrange },
  { r: 1.6, wobble: 0.6, speed: -0.33, phase: 5.2, main: scene.koiOrange, patch: scene.koiWhite },
]
const KOI_DEPTH = 0.06 // meters under the surface: just under, so they show through the water
const KOI_SIZE = 1.5 // big, well-fed koi, about 0.8 m long

type KoiPath = (typeof KOI)[number]
/** Where a koi is at time t, in meters from the middle of the pond. */
function koiAt(k: KoiPath, t: number) {
  const a = k.phase + t * k.speed
  const r = k.r + Math.sin(a * 3 + k.phase) * k.wobble
  return { x: Math.cos(a) * r, z: Math.sin(a) * r * 0.85 }
}

function Koi(k: KoiPath) {
  const body = useRef<THREE.Group>(null)
  const tail = useRef<THREE.Group>(null)
  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const p = koiAt(k, t)
    const ahead = koiAt(k, t + 0.1)
    if (body.current) {
      body.current.position.set(POND.x + p.x, POND.waterLevel - KOI_DEPTH, POND.z + p.z)
      // Face the way it's swimming, with a little side-to-side sway.
      body.current.rotation.y = Math.atan2(ahead.x - p.x, ahead.z - p.z) + Math.sin(t * 6 + k.phase) * 0.08
    }
    if (tail.current) tail.current.rotation.y = Math.sin(t * 6 + k.phase) * 0.5
  })
  return (
    <group ref={body} scale={KOI_SIZE}>
      {/* Body: a long, soft oval, nose forward (+z) */}
      <mesh scale={[0.1, 0.07, 0.28]}>
        <sphereGeometry args={[1, 16, 12]} />
        <Toon c={k.main} />
      </mesh>
      {/* Patches on the back */}
      <mesh position={[0, 0.035, 0.08]} scale={[0.07, 0.04, 0.1]}>
        <sphereGeometry args={[1, 12, 8]} />
        <Toon c={k.patch} />
      </mesh>
      <mesh position={[0.01, 0.03, -0.1]} scale={[0.06, 0.035, 0.07]}>
        <sphereGeometry args={[1, 12, 8]} />
        <Toon c={k.patch} />
      </mesh>
      {/* Side fins */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.1, -0.02, 0.07]} rotation={[0, side * 0.6, side * 0.4]} scale={[0.08, 0.01, 0.05]}>
          <sphereGeometry args={[1, 8, 6]} />
          <Toon c={k.main} />
        </mesh>
      ))}
      {/* Tail: a flat fan that swishes side to side */}
      <group ref={tail} position={[0, 0, -0.26]}>
        <mesh position={[0, 0, -0.1]} scale={[0.1, 0.012, 0.12]}>
          <sphereGeometry args={[1, 10, 6]} />
          <Toon c={k.main} />
        </mesh>
      </group>
    </group>
  )
}
