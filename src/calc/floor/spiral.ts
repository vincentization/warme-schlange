import { EPS, rectHeight, rectWidth } from '../area'
import type { Polyline, Rect, Vec2 } from '../types'

/**
 * The concentric bifilar spiral (Schnecke) over one rectangle of floor.
 *
 * The floor is covered by nested rings, one pitch apart. The Vorlauf goes
 * inwards over every other ring, turns in the middle, and the Rücklauf comes
 * back out over the rings it skipped — so every pair of neighbouring rings
 * carries one warm and one cooler pipe, which is what evens out the floor
 * temperature and why a Schnecke is laid in living spaces.
 *
 * Each ring is opened at the connection corner (the frame's bottom-left, see
 * `frame.ts`): it starts one pitch up its left side, runs round clockwise and
 * stops one pitch along its bottom. The gap that leaves is where the pipe gets
 * from one ring to the next — the Vorlauf from the end of ring `j` to the start
 * of ring `j + 2`, the Rücklauf from the start of ring `j + 1` to the end of
 * ring `j − 1`. Those hops are short diagonals that lie side by side through
 * the corner and never cross, nor cross a ring (the tests check both).
 *
 *        ┌──────────────┐        ring 0 → Vorlauf
 *        │ ┌──────────┐ │        ring 1 → Rücklauf
 *        │ │ ┌──────┐ │ │        ring 2 → Vorlauf …
 *        │ │ │      │ │ │
 *        ▲ ╲ ╲ ─────┘ │ │
 *        │ ╲ ╲ ───────┘ │
 *        ●  ╲ ──────────┘
 *
 * The pitch is chosen so that the rings fill the shorter side exactly: an even
 * number of runs across it, at or just under the asked spacing. Both pipe ends
 * come out at the corner, one pitch apart.
 */
export function concentricSpiral(rect: Rect, spacing: number): Polyline {
  const short = Math.min(rectWidth(rect), rectHeight(rect))
  if (short <= EPS || spacing <= EPS) return []

  const lines = 2 * Math.max(1, Math.ceil(short / (2 * spacing) - EPS))
  const pitch = short / lines
  const innermost = lines / 2 - 1

  /** Ring `j`, clockwise from one pitch up its left side to one pitch along its bottom. */
  const ring = (j: number): Vec2[] => {
    const inset = (j + 0.5) * pitch
    const left = rect.u0 + inset
    const right = rect.u1 - inset
    const bottom = rect.v0 + inset
    const top = rect.v1 - inset
    return [
      { u: left, v: bottom + pitch },
      { u: left, v: top },
      { u: right, v: top },
      { u: right, v: bottom },
      { u: left + pitch, v: bottom },
    ]
  }

  const points: Vec2[] = []
  for (let j = 0; j <= innermost; j += 2) points.push(...ring(j))
  const lastOdd = innermost % 2 === 1 ? innermost : innermost - 1
  for (let j = lastOdd; j >= 1; j -= 2) points.push(...ring(j).reverse())
  // Out of the last Rücklauf ring and through the gap to the corner, beside
  // where the Vorlauf went in.
  if (lastOdd >= 1) points.push({ u: rect.u0 + pitch / 2, v: rect.v0 + pitch / 2 })

  return dedupe(points)
}

function dedupe(points: Vec2[]): Polyline {
  const out: Vec2[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (!last || Math.abs(last.u - p.u) > EPS || Math.abs(last.v - p.v) > EPS) out.push(p)
  }
  return out
}
