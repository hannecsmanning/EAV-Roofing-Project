// A review page with every toast type and content option, laid out like the Figma "Toast" component sheet.
// Open the site with ?toasts at the end of the address to see it.
import { Toast } from './Toast'
import type { ToastType, ToastData } from '../store'
import { pushJoystickToast } from '../flows/tablet'
import joystick from '../assets/hmi/toast-joystick.svg'
import descending from '../assets/hmi/toast-machine-descending.svg'
import ascending from '../assets/hmi/toast-machine-ascending.svg'
import './hmi.css'

const TYPES: ToastType[] = ['Action', 'Step', 'Loading', 'Success', 'Warning', 'Danger']
const SAMPLE = { title: 'Machine will configure to new spot.', message: 'Let go of joystick to stop action or cancel.' }
const CONTENTS = [
  { name: 'Message', title: undefined, message: SAMPLE.message },
  { name: 'Title + message', title: SAMPLE.title, message: SAMPLE.message },
  { name: 'Title', title: SAMPLE.title, message: undefined },
]

// The moving-machine toasts, in order (Figma "Pick a spot · On wire · Far small zone", 2026-11-29).
const FLOW: ToastData[] = [
  { type: 'Action', title: 'Machine will drive to new spot.', action: { label: 'Drive', onPress: () => {} } },
  pushJoystickToast(),
  { type: 'Loading', title: 'Machine descending...', picture: descending, picture2: joystick },
  { type: 'Loading', title: 'Machine driving to new placement...', picture: joystick },
  { type: 'Loading', title: 'Machine ascending...', picture: ascending, picture2: joystick },
]

export function ToastGallery() {
  return (
    <div className="toast-gallery">
      <h1>Toasts</h1>
      <div className="toast-gallery__grid">
        {CONTENTS.map((c) => (
          <p key={c.name} className="toast-gallery__label">{c.name}</p>
        ))}
        {TYPES.map((type) =>
          CONTENTS.map((c) => (
            <Toast
              key={type + c.name}
              type={type}
              title={c.title}
              message={c.message}
              action={type === 'Action' ? { label: 'Configure', onPress: () => {} } : undefined}
            />
          )),
        )}
      </div>
      <h1>Moving the machine</h1>
      <div className="toast-gallery__flow">
        {FLOW.map((t, i) => (
          <Toast key={i} {...t} />
        ))}
      </div>
    </div>
  )
}
