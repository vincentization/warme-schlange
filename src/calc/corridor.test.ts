import { describe, expect, test } from 'vitest'
import { freeRects } from './area'
import { returnCorridor } from './corridor'
import type { Rect } from './types'

const R = (u0: number, v0: number, u1: number, v1: number): Rect => ({ u0, v0, u1, v1 })

/**
 * The free rectangles of a 5 × 2.5 m wall at a 0.1 m margin, with a 1 × 2 m
 * door at u 2…3 — a left pier, the face over the lintel, and a right pier.
 * These are exactly what `freeRects` hands the planner for that wall.
 */
const withDoor = [R(0.1, 0.1, 1.9, 2.4), R(1.9, 2.1, 3.1, 2.4), R(3.1, 0.1, 4.9, 2.4)]

/** True when `rect` is entirely covered by `fields` — nothing of it is left over. */
const coveredBy = (rect: Rect, fields: Rect[]) => freeRects(rect, fields).length === 0

describe('returnCorridor', () => {
  test('an unbroken connection edge is one straight lane', () => {
    const corridor = returnCorridor([R(0.1, 0.1, 4.9, 2.4)], 0.15)
    expect(corridor).not.toBeNull()
    expect(corridor?.rects).toEqual([R(0.1, 0.1, 4.9, 0.25)])
    expect(corridor?.centreline).toEqual([
      { u: 0.1, v: 0.1 },
      { u: 4.9, v: 0.1 },
    ])
  })

  test('the lane climbs the reveal, crosses the lintel and comes back down', () => {
    const corridor = returnCorridor(withDoor, 0.15)
    expect(corridor).not.toBeNull()
    // Along the floor to the door, up its (already inflated) reveal at u 1.9,
    // across on the lintel's lower edge at v 2.1, down at u 3.1, on to the end.
    expect(corridor?.centreline).toEqual([
      { u: 0.1, v: 0.1 },
      { u: 1.9, v: 0.1 },
      { u: 1.9, v: 2.1 },
      { u: 3.1, v: 2.1 },
      { u: 3.1, v: 0.1 },
      { u: 4.9, v: 0.1 },
    ])
  })

  test('every reserved rectangle lies on face the circuit actually has', () => {
    const corridor = returnCorridor(withDoor, 0.15)
    for (const rect of corridor?.rects ?? []) {
      expect(coveredBy(rect, withDoor)).toBe(true)
    }
    expect(corridor?.rects.length).toBeGreaterThan(1)
  })

  test('an opening clear of the connection edge needs no detour', () => {
    // Same wall with a 1 × 1 m window at v 1…2: the face under it still runs
    // the whole way, so the lane goes straight along beneath it.
    const withWindow = [
      R(0.1, 0.1, 1.9, 2.4),
      R(1.9, 0.1, 3.1, 0.9),
      R(1.9, 2.1, 3.1, 2.4),
      R(3.1, 0.1, 4.9, 2.4),
    ]
    expect(returnCorridor(withWindow, 0.15)?.centreline).toHaveLength(2)
  })

  test('a door with no room over its lintel has no way past', () => {
    // The door reaches high enough that the face above it is gone entirely.
    expect(returnCorridor([R(0.1, 0.1, 1.9, 2.4), R(3.1, 0.1, 4.9, 2.4)], 0.15)).toBeNull()
  })

  test('a lintel too thin for the lane is refused rather than crowded', () => {
    // 0.1 m of face over the door, less than the 0.15 m the lane reserves.
    const thin = [R(0.1, 0.1, 1.9, 2.4), R(1.9, 2.3, 3.1, 2.4), R(3.1, 0.1, 4.9, 2.4)]
    expect(returnCorridor(thin, 0.15)).toBeNull()
  })

  test('a door sitting on the connection corner leaves nothing to connect to', () => {
    const atCorner = [R(1.1, 2.1, 2.1, 2.4), R(2.1, 0.1, 4.9, 2.4)]
    expect(returnCorridor(atCorner, 0.15)).toBeNull()
  })

  test('an opening reaching the far end finishes the lane on the lintel', () => {
    const toTheEnd = [R(0.1, 0.1, 3.1, 2.4), R(3.1, 2.1, 4.9, 2.4)]
    const corridor = returnCorridor(toTheEnd, 0.15)
    expect(corridor?.centreline[corridor.centreline.length - 1]).toEqual({ u: 4.9, v: 2.1 })
  })

  test('a field no taller than the lane has nowhere to put the pattern', () => {
    expect(returnCorridor([R(0.1, 0.1, 4.9, 0.2)], 0.15)).toBeNull()
  })

  test('nothing to lay in yields no lane', () => {
    expect(returnCorridor([], 0.15)).toBeNull()
    expect(returnCorridor([R(0.1, 0.1, 4.9, 2.4)], 0)).toBeNull()
  })
})
