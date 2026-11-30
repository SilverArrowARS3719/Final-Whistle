import { beforeEach, describe, expect, it } from 'vitest'
import { localStore, switchSlot } from './persist'

// a storage whose own keys are the saved keys, like the browser's (the methods sit on the prototype)
const store = Object.create({
  getItem(k: string) { return k in store ? store[k] : null },
  setItem(k: string, v: string) { store[k] = String(v) },
  removeItem(k: string) { delete store[k] },
})
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store })

describe('each account keeps its own saved data on a shared device', () => {
  beforeEach(() => { for (const k of Object.keys(store)) delete store[k] })

  it('a new account starts empty and nobody sees anyone else’s progress', () => {
    store['fw-progress'] = '{"xp":500}' // played before accounts were kept apart
    store['fw-sound'] = '{"music":false}' // a device setting
    switchSlot('ana')
    expect(store['fw-progress']).toBeUndefined()
    expect(store['fw-sound']).toBe('{"music":false}') // device settings stay shared

    localStore.set('screen', 'draft') // Ana's game in progress
    store['fw-progress'] = '{"xp":20}'
    switchSlot('ben')
    expect(store['fw-progress']).toBeUndefined()
    expect(localStore.get('screen')).toBeUndefined()

    switchSlot('ana') // Ana comes back: all hers, none of Ben's
    expect(store['fw-progress']).toBe('{"xp":20}')
    expect(localStore.get('screen')).toBe('draft')

    switchSlot('guest') // signed out: the old offline progress, not Ana's
    expect(store['fw-progress']).toBe('{"xp":500}')
  })

  it('someone who didn\'t stay logged in leaves nothing behind on a shared computer', () => {
    switchSlot('cara', false) // logged in without "Keep me logged in"
    store['fw-progress'] = '{"xp":77}'
    switchSlot('guest') // their tab closed: the next person gets the device
    expect(Object.values(store).some((v) => String(v).includes('77'))).toBe(false)
    switchSlot('cara', false)
    expect(store['fw-progress']).toBeUndefined() // it comes back from their account's cloud save instead
  })

  it('does nothing when the same player is already in', () => {
    store['fw-progress'] = '{"xp":1}'
    switchSlot('ana')
    expect(switchSlot('ana')).toBe(false)
  })
})
