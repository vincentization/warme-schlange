import { describe, expect, test } from 'vitest'
import { layoutFrame } from './frame'
import type { ConnectionCorner, RunDirection } from './types'

const CORNERS: ConnectionCorner[] = ['bottom-left', 'bottom-right', 'top-left', 'top-right']
const DIRECTIONS: RunDirection[] = ['vertical', 'horizontal']

// A 5 × 2.5 m wall, the same shape the planner tests use.
const L = 5
const H = 2.5

describe('layoutFrame', () => {
  test('the plain case — vertical runs off the bottom-left corner — changes nothing', () => {
    const frame = layoutFrame(L, H, 'vertical', 'bottom-left')
    expect(frame.length).toBe(L)
    expect(frame.height).toBe(H)
    expect(frame.point({ u: 1, v: 2 })).toEqual({ u: 1, v: 2 })
    expect(frame.rect({ u0: 1, v0: 0, u1: 2, v1: 2 })).toEqual({ u0: 1, v0: 0, u1: 2, v1: 2 })
  })

  test('a horizontal layout swaps the wall dimensions', () => {
    const frame = layoutFrame(L, H, 'horizontal', 'bottom-left')
    expect(frame.length).toBe(H)
    expect(frame.height).toBe(L)
  })

  for (const direction of DIRECTIONS) {
    for (const corner of CORNERS) {
      test(`${direction} / ${corner}: mapping back undoes the mapping there`, () => {
        const frame = layoutFrame(L, H, direction, corner)
        const point = { u: 1.25, v: 0.4 }
        const rect = { u0: 1, v0: 0.2, u1: 3.5, v1: 2 }

        expect(frame.inversePoint(frame.point(point)).u).toBeCloseTo(point.u, 9)
        expect(frame.inversePoint(frame.point(point)).v).toBeCloseTo(point.v, 9)

        const back = frame.inverseRect(frame.rect(rect))
        expect(back.u0).toBeCloseTo(rect.u0, 9)
        expect(back.v0).toBeCloseTo(rect.v0, 9)
        expect(back.u1).toBeCloseTo(rect.u1, 9)
        expect(back.v1).toBeCloseTo(rect.v1, 9)
      })

      test(`${direction} / ${corner}: the chosen corner lands on the working origin`, () => {
        const frame = layoutFrame(L, H, direction, corner)
        const wallCorner = {
          u: corner.endsWith('right') ? L : 0,
          v: corner.startsWith('top') ? H : 0,
        }
        const mapped = frame.point(wallCorner)
        expect(mapped.u).toBeCloseTo(0, 9)
        expect(mapped.v).toBeCloseTo(0, 9)
      })
    }
  }

  test('a rectangle stays in order after being mirrored', () => {
    const frame = layoutFrame(L, H, 'vertical', 'top-right')
    const r = frame.rect({ u0: 1, v0: 0.2, u1: 3.5, v1: 2 })
    expect(r.u0).toBeLessThan(r.u1)
    expect(r.v0).toBeLessThan(r.v1)
    // Mirrored in both axes: u → 5 − u, v → 2.5 − v.
    expect(r).toEqual({ u0: 1.5, v0: 0.5, u1: 4, v1: 2.3 })
  })
})
