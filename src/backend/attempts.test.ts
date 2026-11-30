import { beforeEach, describe, expect, it } from 'vitest'
import { clearMisses, lockedFor, recordMiss, waitAfter } from './attempts'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) } as Storage })

describe('login attempt limit', () => {
  beforeEach(() => clearMisses())

  it('allows three tries, then makes you wait, doubling each time up to 30 minutes', () => {
    expect([1, 2].map(waitAfter)).toEqual([0, 0])
    expect([3, 4, 5].map(waitAfter)).toEqual([60_000, 120_000, 240_000])
    expect(waitAfter(30)).toBe(30 * 60_000)
  })

  it('locks after the third miss and unlocks when the wait is over', () => {
    recordMiss(1000); recordMiss(1000)
    expect(lockedFor(1000)).toBe(0)
    recordMiss(1000)
    expect(lockedFor(1000)).toBe(60_000)
    expect(lockedFor(61_000)).toBe(0)
    clearMisses()
    expect(lockedFor(1000)).toBe(0)
  })
})
