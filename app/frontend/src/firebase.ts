import { initializeApp, getApps, type FirebaseApp } from 'firebase/app'
import { getFirestore, connectFirestoreEmulator, type Firestore } from 'firebase/firestore'

export type FirestoreTarget = 'local' | 'prod'
type Env = Record<string, string | boolean | undefined>
type FirebaseConfig = { apiKey: string; projectId: string; appId: string }

const TARGET_KEY = 'pixelwar_firestore'

// Dev servers only: VITE_PROD_FIREBASE_* lets the local frontend read the prod Firestore instead of the emulator.
export function pickFirestore(env: Env, stored: string | null) {
  const local: FirebaseConfig = {
    apiKey: String(env.VITE_FIREBASE_API_KEY || 'demo-api-key'),
    projectId: String(env.VITE_FIREBASE_PROJECT_ID || 'local-project'),
    appId: String(env.VITE_FIREBASE_APP_ID || 'demo-app-id'),
  }
  const prod = {
    apiKey: String(env.VITE_PROD_FIREBASE_API_KEY ?? ''),
    projectId: String(env.VITE_PROD_FIREBASE_PROJECT_ID ?? ''),
    appId: String(env.VITE_PROD_FIREBASE_APP_ID ?? ''),
  }
  const prodAvailable = Boolean(env.DEV && prod.apiKey && prod.projectId && prod.appId)
  const target: FirestoreTarget = prodAvailable && stored === 'prod' ? 'prod' : 'local'
  const emulatorHost = target === 'local' ? String(env.VITE_FIRESTORE_EMULATOR_HOST ?? '') : ''
  return { target, prodAvailable, config: target === 'prod' ? prod : local, emulatorHost }
}

function storedTarget() {
  try {
    return localStorage.getItem(TARGET_KEY)
  } catch {
    return null
  }
}

const picked = pickFirestore(import.meta.env, storedTarget())

const app: FirebaseApp = getApps().length > 0 ? getApps()[0]! : initializeApp(picked.config)
const db: Firestore = getFirestore(app)

if (picked.emulatorHost) {
  const [host = 'localhost', portStr = '8088'] = picked.emulatorHost.split(':')
  connectFirestoreEmulator(db, host, Number(portStr))
}

// The SDK cannot switch databases in place, so the choice applies on reload.
function setFirestoreTarget(target: FirestoreTarget) {
  try {
    localStorage.setItem(TARGET_KEY, target)
  } catch {
    return
  }
  window.location.reload()
}

export const firestoreSwitch = { target: picked.target, prodAvailable: picked.prodAvailable, setTarget: setFirestoreTarget }
export { app, db }
