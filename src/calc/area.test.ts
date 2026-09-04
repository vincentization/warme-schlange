import { describe, expect, test } from 'vitest'
import { freeRects, inflate, intersect, rectArea, rectFromCenter, totalArea } from './area'
import type { Rect } from './types'

const R = (u0: number, v0: number, u1: number, v1: number): Rect => ({ u0, v0, u1, v1 })

describe('rect helpers', () => {
  test('rectFromCenter matches the centre/size convention Pascal uses for openings', () => {
    const r = rectFromCenter(2, 1.1, 1.2, 1.4)
    expect(r.u0).toBeCloseTo(1.4, 9)
    expect(r.v0).toBeCloseTo(0.4, 9)
    expect(r.u1).toBeCloseTo(2.6, 9)
    expect(r.v1).toBeCloseTo(1.8, 9)
  })

  test('inflate grows on all four sides', () => {
    expect(inflate(R(1, 1, 2, 2), 0.1)).toEqual({ u0: 0.9, v0: 0.9, u1: 2.1, v1: 2.1 })
  })

  test('intersect returns null for disjoint rects', () => {
    expect(intersect(R(0, 0, 1, 1), R(2, 2, 3, 3))).toBeNull()
  })

  test('intersect returns null when rects only touch along an edge', () => {
    expect(intersect(R(0, 0, 1, 1), R(1, 0, 2, 1))).toBeNull()
  })
})

describe('freeRects', () => {
  test('an unobstructed region stays a single rectangle', () => {
    const region = R(0.1, 0.1, 4.9, 2.4)
    expect(freeRects(region, [])).toEqual([region])
  })

  test('a window leaves full-height columns either side of it', () => {
    const region = R(0, 0, 4, 2.5)
    // Window from u 1.5..2.5, v 1.0..2.0
    const rects = freeRects(region, [R(1.5, 1, 2.5, 2)])

    // The columns left and right of the window are unobstructed, so they must
    // come back whole — that is what lets the meander run floor to ceiling.
    expect(rects).toHaveLength(4)
    expect(rects).toContainEqual(R(0, 0, 1.5, 2.5)) // left column, full height
    expect(rects).toContainEqual(R(2.5, 0, 4, 2.5)) // right column, full height
    expect(rects).toContainEqual(R(1.5, 0, 2.5, 1)) // under the window
    expect(rects).toContainEqual(R(1.5, 2, 2.5, 2.5)) // over the window

    // Area is conserved: wall minus window.
    expect(totalArea(rects)).toBeCloseTo(4 * 2.5 - 1 * 1, 9)
  })

  test('a door reaching the floor leaves nothing below it', () => {
    const region = R(0, 0, 4, 2.5)
    const rects = freeRects(region, [R(1, 0, 2, 2.1)])

    expect(totalArea(rects)).toBeCloseTo(4 * 2.5 - 1 * 2.1, 9)
    // Nothing under the door.
    expect(rects.every((r) => !(r.u0 >= 1 && r.u1 <= 2 && r.v1 <= 2.1))).toBe(true)
  })

  test('slabs with identical free rows merge back into one rectangle', () => {
    // Two openings sharing a v extent and touching in u: the slabs above and
    // below them have identical free rows, so the merge pass must fuse them
    // into one rectangle rather than leaving two side-by-side slices.
    const rects = freeRects(R(0, 0, 4, 3), [R(1, 1, 1.5, 2), R(1.5, 1, 2, 2)])

    expect(rects).toContainEqual(R(1, 0, 2, 1)) // below both, merged
    expect(rects).toContainEqual(R(1, 2, 2, 3)) // above both, merged
    expect(totalArea(rects)).toBeCloseTo(4 * 3 - 1 * 1, 9)
  })

  test('two openings at different heights each keep their own column', () => {
    const rects = freeRects(R(0, 0, 4, 3), [R(1, 0.5, 2, 1), R(2.5, 2, 3, 2.5)])

    // Wall either side stays full height.
    expect(rects).toContainEqual(R(0, 0, 1, 3))
    expect(rects).toContainEqual(R(3, 0, 4, 3))
    expect(rects).toContainEqual(R(2, 0, 2.5, 3))
    expect(totalArea(rects)).toBeCloseTo(4 * 3 - 0.5 - 0.25, 9)
  })

  test('overlapping obstacles are not double-counted', () => {
    const region = R(0, 0, 4, 2.5)
    const rects = freeRects(region, [R(1, 1, 2.5, 2), R(2, 1, 3, 2)])
    expect(totalArea(rects)).toBeCloseTo(4 * 2.5 - 2 * 1, 9)
  })

  test('an obstacle covering everything leaves nothing', () => {
    expect(freeRects(R(0, 0, 4, 2.5), [R(-1, -1, 5, 4)])).toEqual([])
  })

  test('obstacles are clipped to the region, so overhang does not eat extra area', () => {
    const rects = freeRects(R(0, 0, 4, 2.5), [R(-2, -2, 1, 1)])
    expect(totalArea(rects)).toBeCloseTo(4 * 2.5 - 1 * 1, 9)
  })

  test('produced rectangles never overlap', () => {
    const rects = freeRects(R(0, 0, 5, 2.6), [R(1, 0.8, 2, 1.9), R(3, 0, 3.9, 2.1)])
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        expect(intersect(rects[i] as Rect, rects[j] as Rect)).toBeNull()
      }
    }
    // And they sum to the same area as region minus the (disjoint) obstacles.
    expect(totalArea(rects)).toBeCloseTo(5 * 2.6 - 1 * 1.1 - 0.9 * 2.1, 9)
  })

  test('a degenerate region yields nothing', () => {
    expect(freeRects(R(1, 1, 1, 3), [])).toEqual([])
    expect(rectArea(R(1, 1, 1, 3))).toBe(0)
  })
})
