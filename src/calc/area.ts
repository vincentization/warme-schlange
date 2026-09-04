import type { Rect } from './types'

/** Lengths below this (in m) are treated as zero — 0.1 mm. */
export const EPS = 1e-4

export const rectWidth = (r: Rect) => r.u1 - r.u0
export const rectHeight = (r: Rect) => r.v1 - r.v0
export const rectArea = (r: Rect) => Math.max(0, rectWidth(r)) * Math.max(0, rectHeight(r))

/** True when the rectangle has real extent in both directions. */
export const isRealRect = (r: Rect) => rectWidth(r) > EPS && rectHeight(r) > EPS

/** Grow a rectangle by `m` on every side. Used to keep pipe clear of openings. */
export const inflate = (r: Rect, m: number): Rect => ({
  u0: r.u0 - m,
  v0: r.v0 - m,
  u1: r.u1 + m,
  v1: r.v1 + m,
})

/** Overlap of two rectangles, or `null` when they don't overlap. */
export function intersect(a: Rect, b: Rect): Rect | null {
  const r = {
    u0: Math.max(a.u0, b.u0),
    v0: Math.max(a.v0, b.v0),
    u1: Math.min(a.u1, b.u1),
    v1: Math.min(a.v1, b.v1),
  }
  return isRealRect(r) ? r : null
}

/** A rectangle built from a centre point and a size — how Pascal stores openings. */
export const rectFromCenter = (cu: number, cv: number, width: number, height: number): Rect => ({
  u0: cu - width / 2,
  v0: cv - height / 2,
  u1: cu + width / 2,
  v1: cv + height / 2,
})

/** Sorted, de-duplicated numbers, with values closer than EPS collapsed. */
function uniqueSorted(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b)
  const out: number[] = []
  for (const value of sorted) {
    const last = out[out.length - 1]
    if (last === undefined || value - last > EPS) out.push(value)
  }
  return out
}

/**
 * `[from, to]` minus every interval in `holes`, as the remaining intervals.
 * Holes may overlap and may reach outside the span.
 */
export function subtractIntervals(
  from: number,
  to: number,
  holes: Array<[number, number]>,
): Array<[number, number]> {
  const relevant = holes
    .map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as [number, number])
    .filter(([a, b]) => b - a > EPS)
    .sort((x, y) => x[0] - y[0])

  const out: Array<[number, number]> = []
  let cursor = from
  for (const [a, b] of relevant) {
    if (a - cursor > EPS) out.push([cursor, a])
    cursor = Math.max(cursor, b)
  }
  if (to - cursor > EPS) out.push([cursor, to])
  return out
}

/**
 * Decompose the free part of `region` (everything not covered by `obstacles`)
 * into a small set of axis-aligned rectangles.
 *
 * The wall is sliced into vertical slabs at every obstacle's left and right
 * edge, so within a slab the blocked `v` ranges never change; each slab then
 * contributes one rectangle per free `v` interval. Slabs that sit side by side
 * with identical `v` extents are merged again, which keeps a plain wall a
 * single rectangle.
 *
 * Slicing along `u` (not `v`) is what makes the layout good: the meander runs
 * vertically, so a column of wall beside a window comes back as one full-height
 * rectangle and is laid with uninterrupted floor-to-ceiling runs. Slicing the
 * other way would chop that column into three stacked pieces and add a pair of
 * return bends at every seam — around 20 % more pipe on a wall with a window,
 * for no benefit.
 *
 * Returned in reading order: left to right, then bottom to top.
 */
export function freeRects(region: Rect, obstacles: Rect[]): Rect[] {
  if (!isRealRect(region)) return []

  // Only obstacles that actually touch the region matter.
  const clipped = obstacles
    .map((o) => intersect(o, region))
    .filter((o): o is Rect => o !== null)

  if (clipped.length === 0) return [{ ...region }]

  const cuts = uniqueSorted([
    region.u0,
    region.u1,
    ...clipped.flatMap((o) => [o.u0, o.u1]),
  ]).filter((u) => u >= region.u0 - EPS && u <= region.u1 + EPS)

  const slabs: Rect[] = []
  for (let i = 0; i < cuts.length - 1; i++) {
    const uA = cuts[i] as number
    const uB = cuts[i + 1] as number
    if (uB - uA <= EPS) continue

    // Obstacles spanning this slab block a fixed set of v intervals.
    const holes = clipped
      .filter((o) => o.u0 < uB - EPS && o.u1 > uA + EPS)
      .map((o) => [o.v0, o.v1] as [number, number])

    for (const [v0, v1] of subtractIntervals(region.v0, region.v1, holes)) {
      slabs.push({ u0: uA, v0, u1: uB, v1 })
    }
  }

  return mergeHorizontally(slabs)
}

/** Merge slabs that share a `v` extent and touch along `u`. */
function mergeHorizontally(slabs: Rect[]): Rect[] {
  const byRow = new Map<string, Rect[]>()
  for (const slab of slabs) {
    const key = `${slab.v0.toFixed(6)}:${slab.v1.toFixed(6)}`
    const list = byRow.get(key)
    if (list) list.push(slab)
    else byRow.set(key, [slab])
  }

  const out: Rect[] = []
  for (const list of byRow.values()) {
    list.sort((a, b) => a.u0 - b.u0)
    let current: Rect | null = null
    for (const slab of list) {
      if (current && Math.abs(slab.u0 - current.u1) <= EPS) {
        current.u1 = slab.u1
      } else {
        if (current) out.push(current)
        current = { ...slab }
      }
    }
    if (current) out.push(current)
  }

  return out.filter(isRealRect).sort((a, b) => a.u0 - b.u0 || a.v0 - b.v0)
}

/** Total area of a set of (non-overlapping) rectangles. */
export const totalArea = (rects: Rect[]) => rects.reduce((sum, r) => sum + rectArea(r), 0)

/** Clip a set of rectangles to a vertical strip `[u0, u1]`. */
export function clipToStrip(rects: Rect[], u0: number, u1: number): Rect[] {
  const strip: Rect = { u0, v0: Number.NEGATIVE_INFINITY, u1, v1: Number.POSITIVE_INFINITY }
  return rects.map((r) => intersect(r, strip)).filter((r): r is Rect => r !== null)
}
