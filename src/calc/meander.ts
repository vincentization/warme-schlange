import { EPS, rectHeight, rectWidth } from './area'
import type { Polyline, Rect, Vec2 } from './types'

/**
 * Number of vertical pipe runs that fit a rectangle at the given spacing, and
 * the `u` offset of the first run.
 *
 * Runs are centred in the rectangle rather than pushed against its left edge,
 * so the leftover slack is split evenly between the two sides and the layout
 * stays symmetric. A rectangle narrower than one spacing still gets a single
 * run down its middle.
 */
export function passPositions(rect: Rect, spacing: number): number[] {
  const width = rectWidth(rect)
  if (width <= EPS || spacing <= EPS) return []

  const count = Math.max(1, Math.floor(width / spacing + EPS) + 1)
  const span = (count - 1) * spacing
  const offset = (width - span) / 2
  return Array.from({ length: count }, (_, k) => rect.u0 + offset + k * spacing)
}

/**
 * An exact number of runs across a rectangle, spread from edge to edge.
 *
 * Used when the run count is not free: both patterns need an even total so the
 * pipe finishes at the edge it started from, and the odd field out gets one run
 * more. Filling the width rather than centring a fixed span is what keeps that
 * extra run from crowding the others — the resulting pitch is below the asked
 * spacing, which is the safe direction, but evenly so.
 */
export function positionsForCount(rect: Rect, count: number): number[] {
  const width = rectWidth(rect)
  if (count <= 0 || width <= EPS) return []
  if (count === 1) return [rect.u0 + width / 2]

  const step = width / (count - 1)
  return Array.from({ length: count }, (_, k) => rect.u0 + k * step)
}

/**
 * Meander one rectangle with vertical runs: up the first, across the top, down
 * the next, and so on. `startAtBottom` picks which end the first run begins at,
 * which lets the caller enter a field from whichever side the previous one left
 * off.
 *
 * The returned polyline is the pipe centreline — the horizontal moves between
 * runs are the 180° bends at top and bottom, and are real pipe.
 */
export function meanderRect(rect: Rect, spacing: number, startAtBottom = true): Polyline {
  if (rectHeight(rect) <= EPS) return []

  const points: Vec2[] = []
  let atBottom = startAtBottom

  for (const u of passPositions(rect, spacing)) {
    const first = atBottom ? rect.v0 : rect.v1
    const second = atBottom ? rect.v1 : rect.v0
    points.push({ u, v: first }, { u, v: second })
    atBottom = !atBottom
  }

  return points
}

/**
 * Lay a meander across several fields in sequence, joining them with a
 * connecting run so one circuit is one continuous pipe.
 *
 * Fields are visited left to right, then bottom to top, and each field is
 * entered at whichever end is closer to where the previous field ended — that
 * keeps the joins short instead of sending the pipe diagonally across the wall.
 */
export function meanderFields(fields: Rect[], spacing: number): Polyline {
  const ordered = [...fields].sort((a, b) => a.u0 - b.u0 || a.v0 - b.v0)
  const points: Vec2[] = []

  for (const field of ordered) {
    const last = points[points.length - 1]
    // Enter at the bottom unless the previous field left us nearer the top.
    const startAtBottom = last
      ? Math.abs(last.v - field.v0) <= Math.abs(last.v - field.v1)
      : true
    points.push(...meanderRect(field, spacing, startAtBottom))
  }

  return points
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
