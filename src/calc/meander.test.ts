import { describe, expect, test } from 'vitest'
import { meanderFields, meanderRect, passPositions, polylineLength } from './meander'
import type { Rect } from './types'

const R = (u0: number, v0: number, u1: number, v1: number): Rect => ({ u0, v0, u1, v1 })

describe('passPositions', () => {
  test('fits the expected number of runs and centres them', () => {
    // 1.0 m wide at 0.15 m spacing → 7 runs spanning 0.90 m, 0.05 m each side.
    const runs = passPositions(R(0, 0, 1, 2), 0.15)
    expect(runs).toHaveLength(7)
    expect(runs[0]).toBeCloseTo(0.05, 9)
    expect(runs[runs.length - 1]).toBeCloseTo(0.95, 9)
  })

  test('spacing that divides the width exactly reaches both edges', () => {
    const runs = passPositions(R(0, 0, 0.9, 2), 0.15)
    expect(runs).toHaveLength(7)
    expect(runs[0]).toBeCloseTo(0, 9)
    expect(runs[6]).toBeCloseTo(0.9, 9)
  })

  test('runs are never closer than the spacing', () => {
    const runs = passPositions(R(0, 0, 3.7, 2), 0.15)
    for (let i = 1; i < runs.length; i++) {
      expect((runs[i] as number) - (runs[i - 1] as number)).toBeCloseTo(0.15, 9)
    }
  })

  test('a rectangle narrower than one spacing still gets a single centred run', () => {
    expect(passPositions(R(1, 0, 1.08, 2), 0.15)).toEqual([1.04])
  })

  test('a zero-width rectangle gets none', () => {
    expect(passPositions(R(1, 0, 1, 2), 0.15)).toEqual([])
  })
})

describe('meanderRect', () => {
  test('alternates direction so the pipe folds back on itself', () => {
    const points = meanderRect(R(0, 0, 0.3, 2), 0.15, true)
    // 3 runs → 6 points, up / down / up.
    expect(points).toHaveLength(6)
    expect(points[0]).toEqual({ u: 0, v: 0 })
    expect(points[1]).toEqual({ u: 0, v: 2 })
    expect(points[2]).toEqual({ u: 0.15, v: 2 })
    expect(points[3]).toEqual({ u: 0.15, v: 0 })
    expect(points[4]).toEqual({ u: 0.3, v: 0 })
    expect(points[5]).toEqual({ u: 0.3, v: 2 })
  })

  test('startAtBottom=false enters from the top', () => {
    const points = meanderRect(R(0, 0, 0.15, 2), 0.15, false)
    expect(points[0]).toEqual({ u: 0, v: 2 })
    expect(points[1]).toEqual({ u: 0, v: 0 })
  })

  test('length is the vertical runs plus the bends between them', () => {
    // 3 runs of 2 m, joined by 2 horizontal moves of 0.15 m.
    const points = meanderRect(R(0, 0, 0.3, 2), 0.15, true)
    expect(polylineLength(points)).toBeCloseTo(3 * 2 + 2 * 0.15, 9)
  })

  test('a zero-height rectangle produces no pipe', () => {
    expect(meanderRect(R(0, 1, 2, 1), 0.15)).toEqual([])
  })
})

describe('meanderFields', () => {
  test('joins fields into one continuous run', () => {
    const points = meanderFields([R(0, 0, 0.15, 1), R(1, 0, 1.15, 1)], 0.15)
    // Two 2-run fields, still a single polyline.
    expect(points).toHaveLength(8)
    expect(polylineLength(points)).toBeGreaterThan(4)
  })

  test('enters each field at the end nearest where the last one finished', () => {
    // Each field is narrower than the spacing, so each gets a single run: the
    // first ends at the top, so the second must start at the top.
    const points = meanderFields([R(0, 0, 0.1, 1), R(1, 0, 1.1, 1)], 0.15)
    const firstFieldEnd = points[1]
    const secondFieldStart = points[2]
    expect(firstFieldEnd?.v).toBe(1)
    expect(secondFieldStart?.v).toBe(1)
  })

  test('is order-independent — fields are sorted before laying', () => {
    const a = meanderFields([R(0, 0, 0.3, 1), R(1, 0, 1.3, 1)], 0.15)
    const b = meanderFields([R(1, 0, 1.3, 1), R(0, 0, 0.3, 1)], 0.15)
    expect(a).toEqual(b)
  })

  test('empty input yields an empty run of zero length', () => {
    expect(meanderFields([], 0.15)).toEqual([])
    expect(polylineLength([])).toBe(0)
  })
})
