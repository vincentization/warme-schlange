import { EPS, subtractIntervals } from '../area'
import type { Vec2 } from '../types'
import type { Polygon, Shape } from './polygon'

/**
 * Where a vertical line through a room may carry pipe.
 *
 * This is what the floor planner does instead of offsetting polygons. The pipe
 * has to stay `clearance` away from the room's outline and from every hole —
 * the same edge margin the wall keeps from its edges and its openings. Rather
 * than build the shrunken room as a polygon (an offset, with its self-crossings
 * and its splits to resolve), the question is asked one vertical line at a
 * time: where along `v` is a point inside the outline, outside every hole, and
 * at least `clearance` from every edge?
 *
 * Each part has an exact answer on a line. Inside-ness is the usual crossing
 * count. The set of points closer than `clearance` to one edge is a capsule —
 * the edge swept by a disc — and a capsule is convex, so its cut with a line is
 * one interval, worked out from the capsule's rectangle and its two end discs.
 * What is left over is where pipe may go.
 */

type Interval = [number, number]

/** The stretches of line `u` inside one ring, even-odd. */
function ringIntervals(ring: Polygon, u: number): Interval[] {
  const hits: number[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as Vec2
    const b = ring[(i + 1) % ring.length] as Vec2
    // Half-open in `u`, so a line through a vertex counts the two edges
    // meeting there once between them, not twice or never.
    if (a.u <= u !== b.u <= u) {
      hits.push(a.v + ((u - a.u) * (b.v - a.v)) / (b.u - a.u))
    }
  }
  hits.sort((x, y) => x - y)
  const out: Interval[] = []
  for (let i = 0; i + 1 < hits.length; i += 2) {
    out.push([hits[i] as number, hits[i + 1] as number])
  }
  return out
}

/**
 * Where line `u` cuts the inside of the convex polygon `corners`, if it does.
 * Open: a line only touching its outermost side or corner does not cut it —
 * that is a point exactly the clearance away, which is still clear.
 */
function convexCut(corners: Vec2[], u: number): Interval | null {
  const left = Math.min(...corners.map((p) => p.u))
  const right = Math.max(...corners.map((p) => p.u))
  if (u <= left + 1e-12 || u >= right - 1e-12) return null

  let lo = Number.POSITIVE_INFINITY
  let hi = Number.NEGATIVE_INFINITY
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i] as Vec2
    const b = corners[(i + 1) % corners.length] as Vec2
    const minU = Math.min(a.u, b.u)
    const maxU = Math.max(a.u, b.u)
    if (u < minU || u > maxU || Math.abs(b.u - a.u) < 1e-12) continue
    const v = a.v + ((u - a.u) * (b.v - a.v)) / (b.u - a.u)
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  }
  return lo <= hi ? [lo, hi] : null
}

/**
 * Where line `u` comes closer than `r` to the segment `a`–`b`: one interval
 * or none. Open at its ends — a point exactly `r` away is still clear.
 */
export function capsuleCut(a: Vec2, b: Vec2, r: number, u: number): Interval | null {
  if (r <= 0) return null
  let lo = Number.POSITIVE_INFINITY
  let hi = Number.NEGATIVE_INFINITY

  for (const p of [a, b]) {
    const du = u - p.u
    if (Math.abs(du) >= r) continue
    const h = Math.sqrt(r * r - du * du)
    lo = Math.min(lo, p.v - h)
    hi = Math.max(hi, p.v + h)
  }

  const length = Math.hypot(b.u - a.u, b.v - a.v)
  if (length > 1e-12) {
    // The swept rectangle: the segment pushed out by `r` to either side.
    const nu = (-(b.v - a.v) / length) * r
    const nv = ((b.u - a.u) / length) * r
    const cut = convexCut(
      [
        { u: a.u + nu, v: a.v + nv },
        { u: b.u + nu, v: b.v + nv },
        { u: b.u - nu, v: b.v - nv },
        { u: a.u - nu, v: a.v - nv },
      ],
      u,
    )
    if (cut) {
      lo = Math.min(lo, cut[0])
      hi = Math.max(hi, cut[1])
    }
  }

  return hi - lo > 1e-12 ? [lo, hi] : null
}

const rings = (shape: Shape): Polygon[] => [shape.outer, ...shape.holes]

/**
 * The stretches of line `u` where pipe may go: inside the outline, outside
 * every hole, and at least `clearance` from every edge of either.
 *
 * Holes are subtracted one by one rather than folded into one even-odd count,
 * so a keep-out zone that reaches past the room's wall does not flip the room
 * inside out where it overlaps.
 */
export function freeIntervals(shape: Shape, u: number, clearance: number): Interval[] {
  const blocked: Interval[] = []
  for (const hole of shape.holes) blocked.push(...ringIntervals(hole, u))
  for (const ring of rings(shape)) {
    for (let i = 0; i < ring.length; i++) {
      const cut = capsuleCut(ring[i] as Vec2, ring[(i + 1) % ring.length] as Vec2, clearance, u)
      if (cut) blocked.push(cut)
    }
  }

  const out: Interval[] = []
  for (const [lo, hi] of ringIntervals(shape.outer, u)) {
    out.push(...subtractIntervals(lo, hi, blocked))
  }
  return out
}

/** The parts two sorted, disjoint interval lists have in common. */
export function intersectIntervals(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const [a0, a1] = a[i] as Interval
    const [b0, b1] = b[j] as Interval
    const lo = Math.max(a0, b0)
    const hi = Math.min(a1, b1)
    if (hi - lo > EPS) out.push([lo, hi])
    if (a1 < b1) i++
    else j++
  }
  return out
}

/**
 * Where pipe may go all the way across the strip `u0 … u1` — what every line in
 * the strip has in common.
 *
 * Checking the two edges of the strip is not enough on its own, and checking
 * every line is impossible, but it does not have to be: along `u` the bounds
 * are straight between the vertices (the outline's edges, the capsules' flanks)
 * or bulge at a vertex (a capsule's end disc peaks right over its centre). So
 * the extremes are at the strip's edges or at a vertex inside it, and those are
 * the lines looked at.
 */
export function stripIntervals(shape: Shape, u0: number, u1: number, clearance: number): Interval[] {
  const lines = [u0, u1]
  for (const ring of rings(shape)) {
    for (const p of ring) if (p.u > u0 && p.u < u1) lines.push(p.u)
  }
  let common = freeIntervals(shape, lines[0] as number, clearance)
  for (const u of lines.slice(1)) {
    if (common.length === 0) break
    common = intersectIntervals(common, freeIntervals(shape, u, clearance))
  }
  return common
}
