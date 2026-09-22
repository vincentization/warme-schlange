import type { Vec2 } from '../types'

/**
 * Plain polygons in the plane, for rooms.
 *
 * A wall face is a rectangle with rectangular holes, and everything on the wall
 * side is written for that. A room is not: its outline is whatever the walls
 * around it make, and a shaft or a stair opening can be any shape too. These
 * are the few polygon operations the floor planner needs — no clipping, no
 * offsetting; `scan.ts` does the one hard thing without either.
 *
 * `Vec2` is reused so that a polyline is the same type everywhere. In plan,
 * `u` is the level's `x` and `v` its `z`.
 */

/** A closed ring of points; the last point joins back to the first. */
export type Polygon = Vec2[]

/** An outline with holes cut out of it. The holes may reach past the outline. */
export type Shape = { outer: Polygon; holes: Polygon[] }

/** Twice nothing — below this an area or a length counts as zero. */
const TINY = 1e-12

/** Signed area, positive when the ring runs counter-clockwise (`u` right, `v` up). */
export function signedArea(polygon: Polygon): number {
  let sum = 0
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i] as Vec2
    const b = polygon[(i + 1) % polygon.length] as Vec2
    sum += a.u * b.v - b.u * a.v
  }
  return sum / 2
}

export const polygonArea = (polygon: Polygon): number => Math.abs(signedArea(polygon))

/** Area centroid; the vertex mean for a ring with no area. */
export function centroid(polygon: Polygon): Vec2 {
  const area = signedArea(polygon)
  if (Math.abs(area) < TINY) {
    const n = Math.max(1, polygon.length)
    return {
      u: polygon.reduce((s, p) => s + p.u, 0) / n,
      v: polygon.reduce((s, p) => s + p.v, 0) / n,
    }
  }
  let cu = 0
  let cv = 0
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i] as Vec2
    const b = polygon[(i + 1) % polygon.length] as Vec2
    const cross = a.u * b.v - b.u * a.v
    cu += (a.u + b.u) * cross
    cv += (a.v + b.v) * cross
  }
  return { u: cu / (6 * area), v: cv / (6 * area) }
}

export type Bounds = { u0: number; v0: number; u1: number; v1: number }

export function boundsOf(points: Vec2[]): Bounds {
  let u0 = Number.POSITIVE_INFINITY
  let v0 = Number.POSITIVE_INFINITY
  let u1 = Number.NEGATIVE_INFINITY
  let v1 = Number.NEGATIVE_INFINITY
  for (const p of points) {
    u0 = Math.min(u0, p.u)
    v0 = Math.min(v0, p.v)
    u1 = Math.max(u1, p.u)
    v1 = Math.max(v1, p.v)
  }
  return { u0, v0, u1, v1 }
}

/** Even-odd point-in-ring test. A point exactly on an edge may go either way. */
export function pointInPolygon(point: Vec2, polygon: Polygon): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as Vec2
    const b = polygon[j] as Vec2
    if (a.v > point.v !== b.v > point.v) {
      const u = a.u + ((point.v - a.v) * (b.u - a.u)) / (b.v - a.v)
      if (point.u < u) inside = !inside
    }
  }
  return inside
}

/** Inside the outline and outside every hole. */
export const pointInShape = (point: Vec2, shape: Shape): boolean =>
  pointInPolygon(point, shape.outer) && !shape.holes.some((hole) => pointInPolygon(point, hole))

/** Turn a point about the origin by `angle` radians, counter-clockwise. */
export function rotatePoint(p: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return { u: p.u * c - p.v * s, v: p.u * s + p.v * c }
}

/** Fold an angle into `[0, period)`, with a hair under `period` counted as 0. */
const fold = (angle: number, period: number): number => {
  const folded = ((angle % period) + period) % period
  return period - folded < 1e-6 ? 0 : folded
}

/** Angular buckets the edge directions are gathered into — half a degree each. */
const BUCKETS = 180

/**
 * The direction a room is square to, in radians in `[0, π)`.
 *
 * Every edge votes with its length for its direction taken modulo a quarter
 * turn — a wall and the one at right angles to it make the same grid — and the
 * best-supported grid wins. Within it the longest edge decides which of the two
 * directions is returned. So a room with one slanted wall still lines up with
 * the other three, where the plain longest edge would pick the slant.
 */
export function roomAxisAngle(polygon: Polygon): number {
  const votes = new Array<number>(BUCKETS).fill(0)
  const edges: Array<{ angle: number; length: number }> = []
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i] as Vec2
    const b = polygon[(i + 1) % polygon.length] as Vec2
    const length = Math.hypot(b.u - a.u, b.v - a.v)
    if (length < 1e-9) continue
    const angle = Math.atan2(b.v - a.v, b.u - a.u)
    edges.push({ angle, length })
    const bucket = Math.floor((fold(angle, Math.PI / 2) / (Math.PI / 2)) * BUCKETS) % BUCKETS
    votes[bucket] = (votes[bucket] as number) + length
  }
  if (edges.length === 0) return 0

  // Neighbouring buckets count together, so a grid split by rounding is not
  // outvoted by a slant that happens to land in one bucket.
  let bucket = 0
  let best = -1
  for (let k = 0; k < BUCKETS; k++) {
    const support =
      (votes[k] as number) +
      (votes[(k + 1) % BUCKETS] as number) +
      (votes[(k + BUCKETS - 1) % BUCKETS] as number)
    if (support > best + 1e-9) {
      best = support
      bucket = k
    }
  }

  const grid = ((bucket + 0.5) / BUCKETS) * (Math.PI / 2)
  const inGrid = (angle: number) => {
    const off = Math.abs(fold(angle, Math.PI / 2) - grid)
    return Math.min(off, Math.PI / 2 - off) <= (1.5 * Math.PI) / 2 / BUCKETS
  }
  const longest = edges
    .filter((edge) => inGrid(edge.angle))
    .reduce((a, b) => (b.length > a.length + 1e-9 ? b : a))
  return fold(longest.angle, Math.PI)
}

/** A rectangle turned by `angle` about its centre, as a ring. */
export function orientedRect(
  centre: Vec2,
  width: number,
  depth: number,
  angle: number,
): Polygon {
  const hw = width / 2
  const hd = depth / 2
  return [
    { u: -hw, v: -hd },
    { u: hw, v: -hd },
    { u: hw, v: hd },
    { u: -hw, v: hd },
  ].map((p) => {
    const r = rotatePoint(p, angle)
    return { u: centre.u + r.u, v: centre.v + r.v }
  })
}
