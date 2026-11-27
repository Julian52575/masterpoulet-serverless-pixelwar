import { pickFirestore } from './firebase'

const prod = {
  VITE_PROD_FIREBASE_API_KEY: 'prod-key',
  VITE_PROD_FIREBASE_PROJECT_ID: 'prod-project',
  VITE_PROD_FIREBASE_APP_ID: 'prod-app',
}
const local = { VITE_FIREBASE_PROJECT_ID: 'local-project', VITE_FIRESTORE_EMULATOR_HOST: 'localhost:8088' }

describe('pickFirestore', () => {
  it('uses the prod project without the emulator once switched', () => {
    const picked = pickFirestore({ DEV: true, ...local, ...prod }, 'prod')
    expect(picked).toMatchObject({ target: 'prod', prodAvailable: true, emulatorHost: '' })
    expect(picked.config.projectId).toBe('prod-project')
  })

  it('stays on the emulator until switched', () => {
    const picked = pickFirestore({ DEV: true, ...local, ...prod }, null)
    expect(picked).toMatchObject({ target: 'local', prodAvailable: true, emulatorHost: 'localhost:8088' })
    expect(picked.config.projectId).toBe('local-project')
  })

  it('ignores a stored prod choice when the prod config is incomplete', () => {
    const picked = pickFirestore({ DEV: true, ...local, VITE_PROD_FIREBASE_API_KEY: 'prod-key' }, 'prod')
    expect(picked).toMatchObject({ target: 'local', prodAvailable: false })
  })

  it('never offers the switch outside the dev server', () => {
    expect(pickFirestore({ DEV: false, ...prod }, 'prod')).toMatchObject({ target: 'local', prodAvailable: false })
  })
})
