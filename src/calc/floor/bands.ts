import { isRealRect, rectHeight, totalArea } from '../area'
import type { Rect } from '../types'

/** Floor area of `fields` left of `x`. Piecewise linear, rising. */
function areaLeftOf(fields: Rect[], x: number): number {
  let sum = 0
  for (const f of fields) sum += rectHeight(f) * Math.min(Math.max(x - f.u0, 0), f.u1 - f.u0)
  return sum
}

/**
 * Where to cut a room into `count` circuits: across the runs, at equal floor
 * area rather than equal width.
 *
 * At a fixed spacing the pipe in a circuit is its area over the spacing, so
 * equal area is equal pipe — which is what keeps the circuits hydraulically
 * alike. Equal width would give the part of an L-shaped room that runs into the
 * other leg far more pipe than the rest.
 */
export function bandCuts(fields: Rect[], count: number): number[] {
  if (fields.length === 0 || count <= 1) return []
  const lo = Math.min(...fields.map((f) => f.u0))
  const hi = Math.max(...fields.map((f) => f.u1))
  const total = totalArea(fields)

  const cuts: number[] = []
  for (let k = 1; k < count; k++) {
    const target = (total * k) / count
    let a = lo
    let b = hi
    for (let i = 0; i < 60; i++) {
      const mid = (a + b) / 2
      if (areaLeftOf(fields, mid) < target) a = mid
      else b = mid
    }
    cuts.push((a + b) / 2)
  }
  return cuts
}

/** The part of `fields` that circuit `index` of `count` covers. */
export function bandFields(fields: Rect[], count: number, index: number): Rect[] {
  if (count <= 1) return fields
  const cuts = bandCuts(fields, count)
  const from = index <= 0 ? Number.NEGATIVE_INFINITY : (cuts[index - 1] as number)
  const to = index >= count - 1 ? Number.POSITIVE_INFINITY : (cuts[index] as number)
  return fields
    .map((f) => ({ ...f, u0: Math.max(f.u0, from), u1: Math.min(f.u1, to) }))
    .filter(isRealRect)
}
