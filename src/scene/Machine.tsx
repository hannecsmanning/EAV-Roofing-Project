// The roofing lift, in simple shapes. Based on the industrial designer's renders
// (Figma "Machine References"): Drive mode (boom folded) for now.
// Drawn at the renders' size (7.3 m long, 2.4 m wide, 3 m high), then scaled down by MACHINE_SCALE.
//
// The machine's own directions: forward = -z (the forks), right = +x, up = +y. Its middle (0, 0, 0)
// is halfway between the fork tips and the back bumper, on the ground.
//
// Moving parts are a chain, so the mechanics step can pose them (machineSpec.ts has the layout):
//   turnstile (turns 90° each way) → lower boom (hinges near the front of the turnstile, folds back to the elbow)
//   → upper boom (from the elbow forward, telescopes) → jib (keeps the cab level, facing forward, and swings it to the
//   building side of the tip) → cab, with the forks fixed to it.
// The chassis, big wheels and the deck with its small wheels stay on the ground. The rounded housing on the turnstile
// sits on the left; the folded boom lies along its right side, lower boom under upper (Figma "full folded" diagram).
import { RoundedBox } from '@react-three/drei'
import { color, scene } from '../tokens/tokens'
import { useSim, isDismounted } from '../store'
import { OperatorFigure } from './OperatorFigure'
import { LoadStack } from './Site'
import { FORK_REST, loadById } from '../flows/forks'

import {
  MACHINE_DESIGN as MACHINE, MACHINE_SCALE, FOLDED, type MachinePose,
  fromBack, TURRET, BOOM_SIDE, LOWER_HINGE, LOWER_BOOM, UPPER_BOOM, JIB, CAB_HALF, cabFromTip, tipHeight,
} from './machineSpec'

const BOOM = { w: 0.42, h: 0.38 }

const TEAL = color.interactiveAction
const DARK = scene.truckBoom

function Wheel({ x, y, z, r, w }: { x: number; y: number; z: number; r: number; w: number }) {
  return (
    <group position={[x, y, z]} rotation={[0, 0, Math.PI / 2]}>
      <mesh castShadow>
        <cylinderGeometry args={[r, r, w, 20]} />
        <meshStandardMaterial color={scene.tire} roughness={0.9} />
      </mesh>
      {/* Hub, on the outside face (the wheel is turned on its side, so outward is -y here) */}
      <mesh position={[0, -Math.sign(x) * (w / 2 + 0.01), 0]}>
        <cylinderGeometry args={[r * 0.5, r * 0.5, 0.02, 16]} />
        <meshStandardMaterial color={scene.rim} />
      </mesh>
    </group>
  )
}

/** The cab: open roll-cage frame with a curved, slanted roof and low rails. Forks fixed to its front. */
function Cab() {
  const forks = useSim((s) => s.forks)
  const carried = useSim((s) => s.carried)
  // The operator rides in the cab whenever they're not out walking, facing the forks.
  const inCab = useSim((s) => s.mode !== 'walking')
  const holding = useSim((s) => isDismounted(s.tablet))
  const W = CAB_HALF.x * 2 // cab width
  const D = 2.4 // cab depth (front to back)
  const post = 0.09
  const roofY = 2.5 // above the cab floor
  return (
    <group>
      {inCab && (
        <group position={[0, 0.14, 0.35]} rotation={[0, Math.PI, 0]} scale={1 / MACHINE_SCALE}>
          <OperatorFigure tablet={holding} />
        </group>
      )}
      {/* Floor */}
      <mesh position={[0, 0.07, 0]} castShadow receiveShadow>
        <boxGeometry args={[W, 0.14, D]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      {/* Four corner posts of the roll cage */}
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[(sx * (W - post)) / 2, roofY / 2, (sz * (D - post)) / 2]} castShadow>
            <boxGeometry args={[post, roofY, post]} />
            <meshStandardMaterial color={TEAL} />
          </mesh>
        )),
      )}
      {/* Curved roof, slanted down toward the back for shade */}
      <RoundedBox args={[W + 0.15, 0.14, D + 0.2]} radius={0.06} position={[0, roofY + 0.05, -0.05]} rotation={[-0.05, 0, 0]} castShadow>
        <meshStandardMaterial color={TEAL} />
      </RoundedBox>
      {/* Low side rails (two bars each side) */}
      {[-1, 1].map((sx) =>
        [0.55, 1.05].map((y) => (
          <mesh key={`${sx}${y}`} position={[(sx * (W - post)) / 2, y, 0]} castShadow>
            <boxGeometry args={[0.06, 0.06, D]} />
            <meshStandardMaterial color={TEAL} />
          </mesh>
        )),
      )}
      {/* Front plate the forks hang from, with the detachable HMI spot behind it */}
      <mesh position={[0, 0.65, -D / 2 - 0.06]} castShadow>
        <boxGeometry args={[W, 1.1, 0.12]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      {/* Forks: they slide up and down the front plate and push out (Fork operation), carrying the load */}
      <group position={[0, forks.lift, -forks.extend]}>
        {[-0.4, 0.4].map((x) => (
          <mesh key={x} position={[x, FORK_REST.y, -D / 2 - 0.12 - 0.8]} castShadow>
            <boxGeometry args={[0.15, 0.08, 1.6]} />
            <meshStandardMaterial color={DARK} />
          </mesh>
        ))}
        {carried && (
          <group position={[0, FORK_REST.y + 0.04, FORK_REST.z]} scale={1 / MACHINE_SCALE}>
            <LoadStack load={loadById(carried)} tag={false} />
          </group>
        )}
      </group>
    </group>
  )
}

export function Machine({ pose = FOLDED }: { pose?: MachinePose }) {
  const W = MACHINE.width
  const bodyFront = fromBack(3.5) // where the body ends and the rear deck begins
  const bodyLen = 3.5 - 0.05
  const legs = useSim((s) => s.outriggers.t)
  return (
    <group scale={MACHINE_SCALE}>
      {/* ---------- Stays on the ground ---------- */}
      {/* Chassis: darker side panels with a step along them */}
      <mesh position={[0, 0.95, fromBack(0.05 + bodyLen / 2)]} castShadow receiveShadow>
        <boxGeometry args={[W - 0.1, 0.9, bodyLen]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[(sx * W) / 2, 0.62, fromBack(1.8)]} castShadow>
          <boxGeometry args={[0.12, 0.08, 2.6]} />
          <meshStandardMaterial color={TEAL} />
        </mesh>
      ))}
      {/* Turntable ring on top of the chassis, under the housing */}
      <mesh position={[0, 1.43, TURRET.z]} castShadow receiveShadow>
        <cylinderGeometry args={[1.05, 1.1, 0.06, 32]} />
        <meshStandardMaterial color={scene.tire} />
      </mesh>
      {/* Four big off-road wheels */}
      {[-1, 1].map((sx) =>
        [0.66, 2.9].map((d) => <Wheel key={`${sx}${d}`} x={sx * (W / 2 - 0.1)} y={0.53} z={fromBack(d)} r={0.53} w={0.42} />),
      )}
      {/* Rear deck the cab rests on, with low walls, and two pairs of small wheels under it */}
      <mesh position={[0, 0.37, fromBack(4.7)]} castShadow receiveShadow>
        <boxGeometry args={[W - 0.3, 0.16, 2.4]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      {[-1, 1].map((sx) =>
        [4.97, 5.5].map((d) => <Wheel key={`${sx}${d}`} x={sx * 0.95} y={0.28} z={fromBack(d)} r={0.28} w={0.24} />),
      )}
      <mesh position={[0, 0.65, bodyFront + 0.05]} castShadow>
        <boxGeometry args={[W - 0.3, 0.5, 0.1]} />
        <meshStandardMaterial color={DARK} />
      </mesh>

      {/* Four outriggers on the body's corners: stowed upright along the sides, swung out and down onto pads */}
      {[-1, 1].map((sx) => [0.35, 3.15].map((d) => <Outrigger key={`${sx}${d}`} side={sx} z={fromBack(d)} t={legs} />))}

      {/* ---------- The boom chain ---------- */}
      <group position={[TURRET.x, TURRET.y, TURRET.z]} rotation={[0, pose.turretYaw, 0]}>
        <Housing />
        {/* Lower boom hinge, near the front of the turnstile on its right side */}
        <group position={[BOOM_SIDE, LOWER_HINGE.y - TURRET.y, -LOWER_HINGE.u]}>
          <mesh position={[0, -STACK, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.24, 0.24, BOOM.w + 0.16, 16]} />
            <meshStandardMaterial color={DARK} />
          </mesh>
          {/* Lower boom: folded, it points back (+z) to the elbow; raised, it tips up and back */}
          <group rotation={[-pose.lowerPitch, 0, 0]}>
            <mesh position={[0, -STACK, LOWER_BOOM / 2]} castShadow>
              <boxGeometry args={[BOOM.w, BOOM.h, LOWER_BOOM]} />
              <meshStandardMaterial color={TEAL} />
            </mesh>
            {/* Elbow ("Hinges here"): joins the lower boom to the upper boom above it */}
            <group position={[0, 0, LOWER_BOOM]} rotation={[pose.lowerPitch, 0, 0]}>
              <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                <cylinderGeometry args={[0.26, 0.26, BOOM.w + 0.2, 16]} />
                <meshStandardMaterial color={DARK} />
              </mesh>
              <mesh castShadow>
                <boxGeometry args={[BOOM.w + 0.04, STACK * 2 + 0.2, 0.36]} />
                <meshStandardMaterial color={DARK} />
              </mesh>
              {/* Upper boom: from the elbow forward (-z), tipping up by its own angle */}
              <group rotation={[pose.upperPitch, 0, 0]}>
                <mesh position={[0, STACK, -UPPER_BOOM / 2]} castShadow>
                  <boxGeometry args={[BOOM.w, BOOM.h, UPPER_BOOM]} />
                  <meshStandardMaterial color={TEAL} />
                </mesh>
                {/* Inner section: always reaches back into the outer one, from its middle to the tip */}
                <mesh position={[0, STACK, -(UPPER_BOOM / 2 + UPPER_BOOM + pose.extend) / 2]} castShadow>
                  <boxGeometry args={[BOOM.w * 0.8, BOOM.h * 0.8, UPPER_BOOM / 2 + pose.extend]} />
                  <meshStandardMaterial color={DARK} />
                </mesh>
                {/* Boom tip → jib. Undo the boom's tilt and the turnstile's turn, so the cab stays level and faces
                    the same way as the truck. */}
                <group position={[0, 0, -UPPER_BOOM - pose.extend]} rotation={[-pose.upperPitch, 0, 0]}>
                  <group rotation={[0, -pose.turretYaw, 0]}>
                    <Jib jib={pose.jib} tipY={tipHeight(pose)} pitch={pose.jibPitch} />
                  </group>
                </group>
              </group>
            </group>
          </group>
        </group>
      </group>
    </group>
  )
}

// ---------- Jib ----------
// Figma "Close ups of cab and jib": a shaft with a universal joint at each end, from the boom tip to a bracket low on
// the cab's side, at floor level. Raised it's level, with the cab beside the tip; folded it angles down to the cab on
// the deck. It swings the cab to either side of the tip (or in front of it on the way), and holds it level.
const STACK = BOOM.h / 2 + 0.03 // the lower boom sits this far under the boom line, the upper this far over it
function UJoint() {
  return (
    <group>
      <mesh castShadow>
        <boxGeometry args={[0.34, 0.34, 0.34]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.08, 0.08, 0.46, 10]} />
        <meshStandardMaterial color={scene.tire} />
      </mesh>
      <mesh castShadow>
        <cylinderGeometry args={[0.08, 0.08, 0.46, 10]} />
        <meshStandardMaterial color={scene.tire} />
      </mesh>
    </group>
  )
}
function Jib({ jib, tipY, pitch }: { jib: number; tipY: number; pitch: number }) {
  const off = cabFromTip(jib, tipY, pitch)
  const turn = Math.atan2(off.x, off.z) // which way the jib points, on the ground plan
  const drop = -off.y
  const tilt = Math.asin(Math.min(1, drop / JIB.length)) // how far it angles down
  return (
    <group>
      {/* Mount at the boom tip */}
      <mesh castShadow>
        <cylinderGeometry args={[0.2, 0.2, BOOM.h + STACK * 2, 16]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      <group rotation={[0, turn, 0]}>
        <group rotation={[tilt, 0, 0]}>
          <UJoint />
          {/* The shaft */}
          <mesh position={[0, 0, JIB.length / 2]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.13, 0.13, JIB.length - 0.3, 14]} />
            <meshStandardMaterial color={DARK} />
          </mesh>
          <group position={[0, 0, JIB.length]}>
            <UJoint />
          </group>
        </group>
      </group>
      <group position={[off.x, off.y, off.z]}>
        <Cab />
      </group>
    </group>
  )
}

// ---------- Turnstile housing ----------
// The long rounded housing that turns with the boom. In turnstile coordinates: centered along its length on the
// turning point, its bottom on the turntable ring. It sits to the left; the folded boom lies along its right side.
// A little longer (Hanne, 2026-11-29): it reaches further back, so its tail sticks out past the back bumper a little
// when it turns, like a counterweight. The front end stays clear of the cab.
const HOUSING = { len: 4.1, back: 0.4, h: 1.5, left: -1.15, right: BOOM_SIDE - BOOM.w / 2 - 0.1 }
function Housing() {
  const w = HOUSING.right - HOUSING.left
  return (
    <group>
      <RoundedBox
        args={[w, HOUSING.h, HOUSING.len]}
        radius={0.4}
        smoothness={4}
        position={[(HOUSING.left + HOUSING.right) / 2, HOUSING.h / 2, HOUSING.back]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial color={TEAL} />
      </RoundedBox>
      {/* A low shelf on the right that the folded boom lies along */}
      <RoundedBox
        args={[BOOM.w + 0.3, 0.5, HOUSING.len - 0.1]}
        radius={0.12}
        position={[BOOM_SIDE, 0.25, HOUSING.back]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial color={DARK} />
      </RoundedBox>
    </group>
  )
}

// ---------- Outriggers (simple shapes until the real model) ----------
// Hanne, 2026-11-29: they eject out, then angle into the ground. Stowed, each beam sits inside the chassis with only
// its end cap showing at the side. Deploying, it first slides straight out sideways, then tips down at the chassis
// side until its pad plants flat on the ground. Retracting runs the same in reverse. t = 0 stowed, 1 down.
const OUT_PIVOT_Y = 1.15 // where the beam leaves the chassis side
const OUT_BEAM = 1.6 // how far the beam reaches out once ejected
const OUT_STOWED = 0.12 // the end cap that shows when it's stowed
const OUT_DOWN = Math.asin((OUT_PIVOT_Y - 0.08) / OUT_BEAM) // angle below flat that puts the pad on the ground
const ease = (a: number, b: number, t: number) => {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return k * k * (3 - 2 * k)
}
function Outrigger({ side, z, t }: { side: number; z: number; t: number }) {
  const out = OUT_STOWED + (OUT_BEAM - OUT_STOWED) * ease(0, 0.55, t) // eject out first...
  const a = OUT_DOWN * ease(0.5, 1, t) // ...then angle down into the ground
  return (
    <group position={[side * (MACHINE.width / 2 - 0.02), OUT_PIVOT_Y, z]} scale={[side, 1, 1]}>
      {/* Sleeve in the chassis side the beam slides out of */}
      <mesh castShadow>
        <boxGeometry args={[0.1, 0.3, 0.32]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      <group rotation={[0, 0, -a]}>
        <mesh position={[out / 2, 0, 0]} castShadow>
          <boxGeometry args={[out, 0.18, 0.22]} />
          <meshStandardMaterial color={TEAL} />
        </mesh>
        {/* Pad at the end, kept flat the whole way */}
        <group position={[out, 0, 0]} rotation={[0, 0, a]}>
          <mesh position={[0, -0.06, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.2, 0.22, 0.06, 20]} />
            <meshStandardMaterial color={DARK} />
          </mesh>
        </group>
      </group>
    </group>
  )
}
