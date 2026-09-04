import { describe, expect, test } from 'vitest'
import { intersect } from './area'
import { returnCorridor } from './corridor'
import { layPattern } from './pattern'
import type { Rect, Vec2 } from './types'

const R = (u0: number, v0: number, u1: number, v1: number): Rect => ({ u0, v0, u1, v1 })

const ends = (points: Vec2[]): [Vec2, Vec2] => [points[0] as Vec2, points[points.length - 1] as Vec2]

/** A 5 × 2.5 m wall at a 0.1 m margin with a 1 × 2 m door at u 2…3. */
const withDoor = [R(0.1, 0.1, 1.9, 2.4), R(1.9, 2.1, 3.1, 2.4), R(3.1, 0.1, 4.9, 2.4)]

describe('layPattern — meander', () => {
  test('both ends come out at the connection corner, one spacing apart', () => {
    const { polyline, warnings } = layPattern([R(0, 0, 0.6, 2)], 0.15, 'meander')
    const [start, end] = ends(polyline)

    expect(warnings).toEqual([])
    // The lane takes v 0…0.15, so the meander starts a spacing up and the
    // return finishes underneath it on the same run.
    expect(start).toEqual({ u: 0, v: 0.15 })
    expect(end.u).toBeCloseTo(0, 9)
    expect(end.v).toBeCloseTo(0, 9)
  })

  test('the pattern keeps out of the lane it has to come home in', () => {
    const spacing = 0.15
    const { patternFields } = layPattern(withDoor, spacing, 'meander')
    const corridor = returnCorridor(withDoor, spacing)

    for (const field of patternFields) {
      for (const reserved of corridor?.rects ?? []) {
        expect(intersect(field, reserved)).toBeNull()
      }
    }
  })

  test('the return leg goes over the door rather than through it', () => {
    const { polyline, warnings } = layPattern(withDoor, 0.15, 'meander')
    expect(warnings).toEqual([])

    // The way home climbs the reveal at u 1.9 and crosses on the lintel's edge.
    expect(polyline).toContainEqual({ u: 1.9, v: 2.1 })
    expect(polyline).toContainEqual({ u: 3.1, v: 2.1 })

    // And no pipe at all inside the door itself.
    const door = R(1.9, 0.1, 3.1, 2.1)
    for (const p of polyline) {
      expect(p.u > door.u0 + 1e-9 && p.u < door.u1 - 1e-9 && p.v < door.v1 - 1e-9).toBe(false)
    }
  })

  test('an odd run count is bumped so the pipe finishes over its lane', () => {
    // 0.6 m at 0.15 m spacing is 5 runs; the sixth is what brings the pipe back
    // down to the connection edge, at a pitch of 0.6/5 = 0.12 m.
    const { polyline } = layPattern([R(0, 0, 0.6, 2)], 0.15, 'meander')
    const runs = [...new Set(polyline.map((p) => p.u))].sort((a, b) => a - b)
    expect(runs).toHaveLength(6)
    expect(runs[1]).toBeCloseTo(0.12, 9)
  })

  test('no way home is said out loud rather than routed through the pattern', () => {
    // The right-hand field floats above the connection edge with nothing under
    // it, so the lane cannot get past the gap.
    const stranded = [R(0, 0, 1, 2), R(2, 1, 3, 2)]
    const { warnings } = layPattern(stranded, 0.15, 'meander')
    expect(warnings.map((w) => w.code)).toEqual(['return-leg-blocked'])
  })

  test('nothing to lay in is not a blocked return', () => {
    expect(layPattern([], 0.15, 'meander')).toEqual({
      polyline: [],
      patternFields: [],
      warnings: [],
    })
  })
})

describe('layPattern — spiral', () => {
  test('flow and return leave side by side, with no return lane', () => {
    const { polyline, warnings } = layPattern([R(0, 0, 0.6, 2)], 0.15, 'spiral')
    const [start, end] = ends(polyline)

    expect(warnings).toEqual([])
    // Both at the connection edge — the bifilar layout needs no lane, so the
    // pattern starts on v 0 rather than a spacing up.
    expect(start.v).toBeCloseTo(0, 9)
    expect(end.v).toBeCloseTo(0, 9)
    expect(start.u).toBeCloseTo(0, 9)
    expect(end.u).toBeCloseTo(0.12, 9)
  })

  test('out over every other run, back over the ones it skipped', () => {
    const { polyline } = layPattern([R(0, 0, 0.6, 2)], 0.15, 'spiral')
    const order = polyline.filter((_, i) => i % 2 === 0).map((p) => Number(p.u.toFixed(6)))
    expect(order).toEqual([0, 0.24, 0.48, 0.6, 0.36, 0.12])
  })

  test('every run of every field is used exactly once', () => {
    const { polyline } = layPattern(withDoor, 0.15, 'spiral')

    // A run is two points; its `v` extent says which field it crossed. Two
    // fields may well share a `u` — the pier and the lintel over the door do —
    // so uniqueness is only meaningful within a field.
    const perField = new Map<string, number[]>()
    for (let i = 0; i < polyline.length; i += 2) {
      const a = polyline[i]!
      const b = polyline[i + 1]!
      const key = [Math.min(a.v, b.v), Math.max(a.v, b.v)].join(':')
      perField.set(key, [...(perField.get(key) ?? []), a.u])
    }

    let total = 0
    for (const runs of perField.values()) {
      expect(new Set(runs).size).toBe(runs.length)
      total += runs.length
    }
    // 1.8 m and 1.2 m and 1.8 m of field at 0.15 m give 13 + 9 + 13 = 35 runs;
    // the 36th is the parity bump that brings the pipe back to the corner.
    expect(total).toBe(36)
    expect(total % 2).toBe(0)
  })

  test('both ends stay at the corner even across several fields', () => {
    const [start, end] = ends(layPattern(withDoor, 0.15, 'spiral').polyline)
    expect(start.v).toBeCloseTo(0.1, 9)
    expect(end.v).toBeCloseTo(0.1, 9)
    expect(Math.abs(start.u - end.u)).toBeLessThan(2 * 0.15)
  })
})
