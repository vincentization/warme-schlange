import { describe, expect, test } from 'vitest'
import { passPositions, polylineLength, positionsForCount } from './meander'
import type { Rect } from './types'

const R = (u0: number, v0: number, u1: number, v1: number): Rect => ({ u0, v0, u1, v1 })

describe('passPositions', () => {
  test('fits the expected number of runs, each down the middle of its own strip', () => {
    // 1.0 m wide at 0.15 m spacing → 7 strips of 0.1429 m, first run at half of one.
    const runs = passPositions(R(0, 0, 1, 2), 0.15)
    expect(runs).toHaveLength(7)
    expect(runs[0]).toBeCloseTo(1 / 14, 9)
    expect(runs[6]).toBeCloseTo(13 / 14, 9)
  })

  test('spacing that divides the width exactly keeps the pitch and stays off the edges', () => {
    // 0.9 m at 0.15 m is 6 strips, not 7 runs edge to edge: a run on the edge
    // would be laid a second time by whatever rectangle sits on the other side.
    const runs = passPositions(R(0, 0, 0.9, 2), 0.15)
    expect(runs).toHaveLength(6)
    expect(runs[0]).toBeCloseTo(0.075, 9)
    expect(runs[5]).toBeCloseTo(0.825, 9)
  })

  test('runs are never further apart than the spacing', () => {
    const runs = passPositions(R(0, 0, 3.7, 2), 0.15)
    for (let i = 1; i < runs.length; i++) {
      expect((runs[i] as number) - (runs[i - 1] as number)).toBeLessThanOrEqual(0.15 + 1e-9)
    }
  })

  test('two rectangles meeting at an edge keep a full pitch between their runs', () => {
    const left = passPositions(R(0, 0, 0.9, 2), 0.15)
    const right = passPositions(R(0.9, 0, 1.8, 2), 0.15)
    const gap = (right[0] as number) - (left[left.length - 1] as number)
    expect(gap).toBeCloseTo(0.15, 9)
  })

  test('a rectangle narrower than one spacing still gets a single centred run', () => {
    expect(passPositions(R(1, 0, 1.08, 2), 0.15)).toEqual([1.04])
  })

  test('a zero-width rectangle gets none', () => {
    expect(passPositions(R(1, 0, 1, 2), 0.15)).toEqual([])
  })
})

describe('positionsForCount', () => {
  test('one run more is one strip more, so the pitch tightens', () => {
    expect(positionsForCount(R(0, 0, 0.9, 2), 6)).toEqual(passPositions(R(0, 0, 0.9, 2), 0.15))
    const tighter = positionsForCount(R(0, 0, 0.9, 2), 7)
    expect(tighter).toHaveLength(7)
    expect((tighter[1] as number) - (tighter[0] as number)).toBeCloseTo(0.9 / 7, 9)
  })

  test('a single run goes down the middle', () => {
    expect(positionsForCount(R(0, 0, 1, 2), 1)).toEqual([0.5])
  })

  test('no count and no width give no runs', () => {
    expect(positionsForCount(R(0, 0, 1, 2), 0)).toEqual([])
    expect(positionsForCount(R(1, 0, 1, 2), 3)).toEqual([])
  })
})

describe('polylineLength', () => {
  test('adds up the segments', () => {
    expect(polylineLength([{ u: 0, v: 0 }, { u: 0, v: 2 }, { u: 0.15, v: 2 }])).toBeCloseTo(2.15, 9)
  })

  test('a polyline with fewer than two points has no length', () => {
    expect(polylineLength([])).toBe(0)
    expect(polylineLength([{ u: 1, v: 1 }])).toBe(0)
  })
})
