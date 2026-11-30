// Shows the physical controls in the cab while they're being used (Hanne, 2026-11-29), so a demo shows what the
// operator's hands are doing. It sits right of the Controls panel. Each control pops up only while it's in use and
// fades out about 1.5 s after it's let go; the panel is gone when nothing is in use. Hidden while walking outside the cab.
//   Joystick (seen from above): W / S push it forward / back, A / D left / right, Q / E lean it diagonally
//     (W + E = forward and a bit to the right).
//   Up / Down buttons: the arrow keys (cab up and down, or forks up and down in Fork operation).
//   Buttons: LMI (B), Outriggers (O), Start (P), Ascend (9), Retract (0), Wire (G), Speed (Tab), Load (L).
//     Each lights up while it's pressed.
import { useEffect, useRef, useState } from 'react'
import { useSim } from '../store'

const STICK_KEYS = ['w', 'a', 's', 'd', 'q', 'e']
const UP_DOWN = ['arrowup', 'arrowdown']
const BUTTONS: { key: string; label: string }[] = [
  { key: 'b', label: 'LMI' },
  { key: 'o', label: 'Outriggers' },
  { key: 'p', label: 'Start' },
  { key: '9', label: 'Ascend' },
  { key: '0', label: 'Retract' },
  { key: 'g', label: 'Wire' },
  { key: 'tab', label: 'Speed' },
  { key: 'l', label: 'Load' },
]
const WATCHED = new Set([...STICK_KEYS, ...UP_DOWN, ...BUTTONS.map((b) => b.key)])
const LINGER_MS = 1500

export function PhysicalControls() {
  const walking = useSim((s) => s.mode === 'walking')
  const [held, setHeld] = useState<Set<string>>(new Set())
  // When each control was last let go, so it can linger a moment before it fades out.
  const [released, setReleased] = useState<Record<string, number>>({})
  const [, setTick] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    const down = new Set<string>()
    const let_go: Record<string, number> = {}
    const update = () => {
      setHeld(new Set(down))
      setReleased({ ...let_go })
      // Redraw once the lingering controls are due to fade out.
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setTick((t) => t + 1), LINGER_MS + 20)
    }
    const onDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      if (!WATCHED.has(k) || down.has(k)) return
      down.add(k)
      update()
    }
    const onUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      if (!down.delete(k)) return
      let_go[k] = performance.now()
      update()
    }
    const clear = () => {
      for (const k of down) let_go[k] = performance.now()
      down.clear()
      update()
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', clear)
      clearTimeout(timer.current)
    }
  }, [])

  const now = performance.now()
  const on = (k: string) => held.has(k)
  // Shown while held, and for a moment after it's let go.
  const showing = (k: string) => held.has(k) || now - (released[k] ?? -Infinity) < LINGER_MS
  const stickShown = STICK_KEYS.some(showing)
  const upDownShown = UP_DOWN.filter(showing)
  const buttonsShown = BUTTONS.filter((b) => showing(b.key))
  const anything = !walking && (stickShown || upDownShown.length > 0 || buttonsShown.length > 0)

  // Where the stick leans: right (+x) and back (+y), as a fraction of how far it can go.
  let x = (on('d') ? 1 : 0) - (on('a') ? 1 : 0) + ((on('e') ? 1 : 0) - (on('q') ? 1 : 0)) * 0.6
  let y = (on('s') ? 1 : 0) - (on('w') ? 1 : 0)
  const len = Math.hypot(x, y)
  if (len > 1) {
    x /= len
    y /= len
  }
  const pushed = len > 0
  const R = 30 // how far the knob travels, in px
  const kx = 60 + x * R
  const ky = 60 + y * R

  return (
    <div className={`physical ${anything ? 'physical--shown' : ''}`} aria-hidden={!anything}>
      <div className="physical__row">
        {/* Joystick, seen from above: only while it's being used */}
        {stickShown && (
          <svg className="physical__stick" width={120} height={120} viewBox="0 0 120 120">
            <circle cx={60} cy={60} r={52} className="physical__base" />
            <line x1={60} y1={22} x2={60} y2={98} className="physical__gate" />
            <line x1={22} y1={60} x2={98} y2={60} className="physical__gate" />
            <line x1={60} y1={60} x2={kx} y2={ky} className={`physical__shaft ${pushed ? 'physical__shaft--on' : ''}`} />
            <circle cx={kx} cy={ky} r={17} className={`physical__knob ${pushed ? 'physical__knob--on' : ''}`} />
          </svg>
        )}
        {/* Up and Down buttons: only the one in use */}
        {upDownShown.length > 0 && (
          <div className="physical__updown">
            {upDownShown.map((k) => (
              <div key={k} className={`physical__btn physical__btn--arrow ${on(k) ? 'physical__btn--on' : ''}`}>
                {k === 'arrowup' ? '▲ Up' : '▼ Down'}
              </div>
            ))}
          </div>
        )}
        {/* The other buttons: only the ones pressed */}
        {buttonsShown.map((b) => (
          <div key={b.key} className={`physical__btn physical__btn--big ${on(b.key) ? 'physical__btn--on' : ''}`}>
            {b.label}
          </div>
        ))}
      </div>
    </div>
  )
}
