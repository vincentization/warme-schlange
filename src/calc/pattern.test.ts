import { describe, expect, test } from 'vitest'
import { intersect } from './area'
import { returnCorridor } from './corridor'
import { layPattern } from './pattern'
import type { Rect, Vec2 } from './types'

const R = (u0: number, v0: number, u1: number, v1: number): Rect => ({ u0, v0, u1, v1 })

const ends = (points: Vec2[]): [Vec2, Vec2] => [points[0] as Vec2, points[points.length - 1] as Vec2]

/** A 5 × 2.5 m wall at a 0.1 m margin with a 1 × 2 m door at u 2…3. */
const withDoor = [R(0.1, 0.1, 1.9, 2.4), R(1.9, 2.1, 3.1, 2.4), R(3.1, 0.1, 4.9, 2.4)]

/** The same wall with a window instead: the face over it touches neither pier. */
const withWindow = [R(0.1, 0.1, 1.9, 2.4), R(1.9, 0.1, 3.1, 0.9), R(1.9, 2.1, 3.1, 2.4), R(3.1, 0.1, 4.9, 2.4)]

/** Every segment of the pipe, as pairs of points. */
const segments = (points: Vec2[]) =>
  points.slice(1).map((b, i) => [points[i] as Vec2, b] as [Vec2, Vec2])

describe('layPattern — meander', () => {
  test('both ends come out at the connection corner, one spacing apart', () => {
    const { polyline, warnings } = layPattern([R(0, 0, 0.6, 2)], 0.15, 'meander')
    const [start, end] = ends(polyline)

    expect(warnings).toEqual([])
    // 0.6 m at 0.15 m is 4 runs, the first half a pitch in from the edge. The
    // lane takes v 0…0.15, so the meander starts a spacing up and the return
    // finishes underneath it on the same run.
    expect(start).toEqual({ u: 0.075, v: 0.15 })
    expect(end.u).toBeCloseTo(0.075, 9)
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

  test('every move is a run or a bend — nothing cuts diagonally across an opening', () => {
    for (const fields of [withDoor, withWindow]) {
      const { polyline } = layPattern(fields, 0.15, 'meander')
      for (const [a, b] of segments(polyline)) {
        const straight = Math.abs(a.u - b.u) <= 1e-9 || Math.abs(a.v - b.v) <= 1e-9
        expect(straight).toBe(true)
      }
    }
  })

  test('an odd run count is bumped so the pipe finishes over its lane', () => {
    // 0.45 m at 0.15 m is 3 runs; the fourth is what brings the pipe back down
    // to the connection edge, at a pitch of 0.45/4 = 0.1125 m.
    const { polyline } = layPattern([R(0, 0, 0.45, 2)], 0.15, 'meander')
    const runs = [...new Set(polyline.map((p) => p.u))].sort((a, b) => a - b)
    expect(runs).toHaveLength(4)
    expect((runs[1] as number) - (runs[0] as number)).toBeCloseTo(0.1125, 9)
  })

  test('the face under a window is swept by the return leg on its way home', () => {
    // The meander can only take one of the two faces between the piers — it
    // takes the one over the window. The one under it sits on the lane, and the
    // return leg meanders over it as it passes instead of running underneath.
    const { polyline, leftover, warnings } = layPattern(withWindow, 0.15, 'meander')
    expect(warnings).toEqual([])
    expect(leftover).toEqual([])

    // Runs in the sill column reach from the lane at v 0.1 up to the sill at 0.9.
    const sillRuns = polyline.filter((p) => p.u > 1.9 && p.u < 3.1 && p.v < 1)
    expect(sillRuns.some((p) => Math.abs(p.v - 0.1) < 1e-9)).toBe(true)
    expect(sillRuns.some((p) => Math.abs(p.v - 0.9) < 1e-9)).toBe(true)

    // Still no pipe in the window, and still home at the corner.
    const window = R(1.9, 0.9, 3.1, 2.1)
    for (const [a, b] of segments(polyline)) {
      const m = { u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 }
      expect(m.u > window.u0 && m.u < window.u1 && m.v > window.v0 && m.v < window.v1).toBe(false)
    }
    const [start, end] = ends(polyline)
    expect(end.v).toBeCloseTo(0.1, 9)
    expect(Math.abs(start.u - end.u)).toBeLessThan(1e-9)
  })

  test('the sweep never lays pipe over pipe', () => {
    const { polyline } = layPattern(withWindow, 0.15, 'meander')
    const all = segments(polyline)
    all.forEach(([a, b], i) => {
      const m = { u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 }
      all.forEach(([c, d], j) => {
        if (i === j) return
        const within =
          m.u >= Math.min(c.u, d.u) - 1e-9 &&
          m.u <= Math.max(c.u, d.u) + 1e-9 &&
          m.v >= Math.min(c.v, d.v) - 1e-9 &&
          m.v <= Math.max(c.v, d.v) + 1e-9
        expect(within).toBe(false)
      })
    })
  })

  test('a field cut off from the connection edge is handed back, not stranded', () => {
    // The right-hand field floats above the connection edge with nothing under
    // it, so no lane reaches across the gap and the walk cannot either.
    const stranded = [R(0, 0, 1, 2), R(2, 1, 3, 2)]
    const both = layPattern(stranded, 0.15, 'meander')
    expect(both.leftover).toEqual([R(2, 1, 3, 2)])
    expect(both.warnings.map((w) => w.code)).toEqual(['return-leg-blocked'])

    // Which is the planner's cue to take it out and lay the rest again: on its
    // own, the reachable field has a lane that fits it, and comes home in it.
    const alone = layPattern([R(0, 0, 1, 2)], 0.15, 'meander')
    expect(alone.warnings).toEqual([])
    expect(alone.leftover).toEqual([])
  })

  test('nothing to lay in is not a blocked return', () => {
    expect(layPattern([], 0.15, 'meander')).toEqual({
      polyline: [],
      patternFields: [],
      leftover: [],
      givenUp: [],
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
    expect(start.u).toBeCloseTo(0.075, 9)
    expect(end.u).toBeCloseTo(0.225, 9)
  })

  test('out over every other run, back over the ones it skipped', () => {
    const { polyline } = layPattern([R(0, 0, 0.6, 2)], 0.15, 'spiral')
    const order = polyline.filter((_, i) => i % 2 === 0).map((p) => Number(p.u.toFixed(6)))
    expect(order).toEqual([0.075, 0.375, 0.525, 0.225])
  })

  test('an odd run count is bumped so both ends land at the same edge', () => {
    const { polyline } = layPattern([R(0, 0, 0.45, 2)], 0.15, 'spiral')
    const runs = [...new Set(polyline.map((p) => p.u))]
    expect(runs).toHaveLength(4)
    expect(ends(polyline)[0].v).toBeCloseTo(ends(polyline)[1].v, 9)
  })

  test('an opening splits the face, so a meander is laid instead — and says so', () => {
    // The spiral's two ends are its first two runs: it can neither climb onto a
    // lintel nor come back off one, so a face an opening has cut in two is out
    // of its reach however the runs are ordered.
    const { polyline, warnings } = layPattern(withDoor, 0.15, 'spiral')
    expect(warnings.map((w) => w.code)).toEqual(['spiral-not-possible'])

    // What is laid is a proper meander: it comes home in the lane over the door.
    expect(polyline).toContainEqual({ u: 1.9, v: 2.1 })
    const [start, end] = ends(polyline)
    expect(start.v).toBeCloseTo(0.25, 9)
    expect(end.v).toBeCloseTo(0.1, 9)
    expect(Math.abs(start.u - end.u)).toBeLessThan(1e-9)
  })
})
