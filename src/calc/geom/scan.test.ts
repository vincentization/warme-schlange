import { describe, expect, it } from 'vitest'
import type { Shape } from './polygon'
import { capsuleCut, freeIntervals, intersectIntervals, stripIntervals } from './scan'

const square = (u0: number, v0: number, u1: number, v1: number) => [
  { u: u0, v: v0 },
  { u: u1, v: v0 },
  { u: u1, v: v1 },
  { u: u0, v: v1 },
]

const room: Shape = { outer: square(0, 0, 4, 3), holes: [] }

describe('capsuleCut', () => {
  it('is the band around a horizontal edge', () => {
    const [lo, hi] = capsuleCut({ u: 0, v: 1 }, { u: 4, v: 1 }, 0.1, 2) as [number, number]
    expect(lo).toBeCloseTo(0.9)
    expect(hi).toBeCloseTo(1.1)
  })

  it('rounds off past the end of the edge', () => {
    const [lo, hi] = capsuleCut({ u: 0, v: 1 }, { u: 4, v: 1 }, 0.1, 4.06) as [number, number]
    const h = Math.sqrt(0.01 - 0.06 * 0.06)
    expect(lo).toBeCloseTo(1 - h)
    expect(hi).toBeCloseTo(1 + h)
  })

  it('misses a line further than the radius', () => {
    expect(capsuleCut({ u: 0, v: 0 }, { u: 0, v: 3 }, 0.1, 0.1)).toBeNull()
    expect(capsuleCut({ u: 0, v: 0 }, { u: 0, v: 3 }, 0.1, 0.5)).toBeNull()
  })

  it('is as wide as the edge is tall for a slanted edge', () => {
    // 45°: a vertical line meets the band over r·√2.
    const [lo, hi] = capsuleCut({ u: 0, v: 0 }, { u: 2, v: 2 }, 0.1, 1) as [number, number]
    expect(hi - lo).toBeCloseTo(0.2 * Math.SQRT2)
    expect((lo + hi) / 2).toBeCloseTo(1)
  })
})

describe('freeIntervals', () => {
  it('pulls a rectangle in by the clearance', () => {
    expect(freeIntervals(room, 2, 0.1)).toEqual([[expect.closeTo(0.1), expect.closeTo(2.9)]])
  })

  it('is empty within the clearance of a side wall', () => {
    expect(freeIntervals(room, 0.05, 0.1)).toEqual([])
    expect(freeIntervals(room, 3.95, 0.1)).toEqual([])
  })

  it('goes round a hole, with the clearance on both sides of it', () => {
    const shape: Shape = { outer: room.outer, holes: [square(1.5, 1, 2.5, 2)] }
    expect(freeIntervals(shape, 2, 0.1)).toEqual([
      [expect.closeTo(0.1), expect.closeTo(0.9)],
      [expect.closeTo(2.1), expect.closeTo(2.9)],
    ])
  })

  it('takes a hole reaching past the outline as cutting it off, not as a flip', () => {
    const shape: Shape = { outer: room.outer, holes: [square(1.5, 2, 2.5, 5)] }
    expect(freeIntervals(shape, 2, 0.1)).toEqual([[expect.closeTo(0.1), expect.closeTo(1.9)]])
  })

  it('handles a line straight through a vertex', () => {
    const l: Shape = {
      outer: [
        { u: 0, v: 0 },
        { u: 4, v: 0 },
        { u: 4, v: 2 },
        { u: 2, v: 2 },
        { u: 2, v: 4 },
        { u: 0, v: 4 },
      ],
      holes: [],
    }
    // At the inner corner the stretch is either leg's — never both, never none.
    const at = freeIntervals(l, 2, 0)
    expect(at).toHaveLength(1)
    expect(at[0]?.[0]).toBeCloseTo(0)
  })

  it('keeps the clearance from a slanted wall', () => {
    const wedge: Shape = {
      outer: [
        { u: 0, v: 0 },
        { u: 4, v: 0 },
        { u: 4, v: 4 },
      ],
      holes: [],
    }
    const [[lo, hi]] = freeIntervals(wedge, 2, 0.1) as [[number, number]]
    expect(lo).toBeCloseTo(0.1)
    // The slanted edge v = u is 0.1 away where v = u − 0.1·√2.
    expect(hi).toBeCloseTo(2 - 0.1 * Math.SQRT2)
  })
})

describe('intersectIntervals', () => {
  it('keeps what both lists cover', () => {
    expect(
      intersectIntervals(
        [
          [0, 2],
          [3, 5],
        ],
        [[1, 4]],
      ),
    ).toEqual([
      [1, 2],
      [3, 4],
    ])
  })
})

describe('stripIntervals', () => {
  it('is the tightest line across the strip', () => {
    const wedge: Shape = {
      outer: [
        { u: 0, v: 0 },
        { u: 4, v: 0 },
        { u: 4, v: 4 },
      ],
      holes: [],
    }
    const [[, hi]] = stripIntervals(wedge, 1, 2, 0.1) as [[number, number]]
    expect(hi).toBeCloseTo(1 - 0.1 * Math.SQRT2)
  })

  it('catches a hole corner inside the strip', () => {
    const shape: Shape = { outer: room.outer, holes: [square(1.9, 1, 2.1, 2)] }
    // Neither edge of the strip sees the hole with its margin; the corners do.
    const free = stripIntervals(shape, 1.75, 2.25, 0)
    expect(free).toHaveLength(2)
  })
})
