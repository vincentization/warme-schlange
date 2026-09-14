import { EPS, rectWidth } from './area'
import type { Polyline, Vec2 } from './types'
import type { Rect } from './types'

/**
 * Where the pipe runs sit across a rectangle.
 *
 * The rectangle is divided into equal strips, one run down the middle of each.
 * A run therefore sits half a pitch in from either edge, and two runs on
 * opposite sides of a shared edge end up a full pitch apart — which is the
 * whole reason for centring them rather than spreading them edge to edge.
 * Openings cut the wall into rectangles that touch along their edges, and a run
 * laid *on* such an edge would be laid twice: once by each of the two
 * rectangles that meet there, one pipe on top of the other.
 *
 * The count is rounded up, so the pitch is never wider than the asked spacing —
 * a rectangle 1.0 m wide at 150 mm gets 7 runs at 143 mm, not 6 at 167 mm.
 */
export function passPositions(rect: Rect, spacing: number): number[] {
  const width = rectWidth(rect)
  if (width <= EPS || spacing <= EPS) return []
  return positionsForCount(rect, Math.max(1, Math.ceil(width / spacing - EPS)))
}

/**
 * An exact number of runs across a rectangle, at the pitch that count implies.
 *
 * Used when the run count is not free: one run more is how `traverse.ts` flips
 * the edge the pipe comes out of a rectangle at, and how the spiral gets the
 * even total it needs to finish where it started. The pitch that results is
 * below the asked spacing, which is the safe direction to be wrong in.
 */
export function positionsForCount(rect: Rect, count: number): number[] {
  const width = rectWidth(rect)
  if (count <= 0 || width <= EPS) return []

  const pitch = width / count
  return Array.from({ length: count }, (_, k) => rect.u0 + (k + 0.5) * pitch)
}

/** Length of a polyline, in m. */
export function polylineLength(points: Polyline): number {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Vec2
    const b = points[i] as Vec2
    total += Math.hypot(b.u - a.u, b.v - a.v)
  }
  return total
}
