import { EPS, isRealRect, subtractIntervals } from './area'
import type { Polyline, Rect, Vec2 } from './types'

/**
 * The lane a meander's return leg is brought home in.
 *
 * A meander ends at the far end of the field, but the circuit has to come back
 * to the corner it started at, because that is where it meets its connection to
 * the manifold. The way back is a lane along the connection edge — and it is
 * reserved *before* the meander is laid, handed to `freeRects` as an obstacle,
 * so the pattern cannot run into it and the lane is free to take whatever route
 * it needs.
 *
 * The lane runs on `v0`, the bottom of the usable area — one edge margin off
 * the wall edge — and reserves one spacing above itself. The meander therefore
 * starts a spacing higher, and the return pipe ends up exactly one spacing from
 * the lowest row of bends: it is a normally spaced heating pipe, not a dead leg.
 *
 * Where an opening interrupts the connection edge — a door, normally — the lane
 * climbs the reveal, crosses over the lintel and comes back down the far side.
 * The face above the door stays heated and the wall stays a single circuit.
 *
 *      ┌┬┬┬┐ ╭╌╌╌╌╌╌╌╌╌╌╮ ┌┬┬┬┐
 *      ││││ ╎┌────────┐╎ ││││
 *      ││││╌╯└────────┘╰╌││││
 *      ││││ ┌──────────┐ ││││
 *      └┴┴┘ │   TÜR    │ └┴┴┘
 *      ╌╌╌╌╌┘          └╌╌╌╌╌╌
 *       ▲
 *
 * Coordinates are the working frame (see `frame.ts`): runs go up, the circuit
 * is connected at the bottom-left.
 */
export type Corridor = {
  /** Area the pattern must keep out of. */
  rects: Rect[]
  /** The return pipe's centreline, ordered away from the connection corner. */
  centreline: Polyline
  /** `v` of the lane itself — the bottom of the usable area. */
  base: number
}

/** One stretch of the connection edge that an obstacle blocks, and how high over it. */
type Detour = { u0: number; u1: number; lift: number }

/**
 * Work out the detour over one blocked stretch: how high the lane has to climb
 * to clear the obstacle, or `null` when it cannot.
 *
 * The obstacle itself is never passed in — it is the gap between the free
 * rectangles. What sits above it are the fields overlapping the stretch that do
 * not reach the connection edge, and their lower edge is the obstacle's upper
 * one, margin already included.
 */
function detourOver(fields: Rect[], u0: number, u1: number, base: number, spacing: number): Detour | null {
  const above = fields.filter(
    (f) => f.v0 > base + EPS && f.u0 < u1 - EPS && f.u1 > u0 + EPS,
  )
  if (above.length === 0) return null

  // The lane has to clear the highest of them and still fit under the lowest
  // ceiling, and there must be face over the whole stretch to carry it.
  const lift = Math.max(...above.map((f) => f.v0))
  const ceiling = Math.min(...above.map((f) => f.v1))
  if (lift + spacing > ceiling + EPS) return null
  if (subtractIntervals(u0, u1, above.map((f) => [f.u0, f.u1] as [number, number])).length > 0) {
    return null
  }

  return { u0, u1, lift }
}

/**
 * Reserve the return lane across a circuit's fields, or `null` when there is no
 * way home — an obstacle running the full height, no room over a door, or the
 * connection corner itself blocked. The caller then lays a plain meander and
 * warns.
 */
export function returnCorridor(
  fields: Rect[],
  spacing: number,
  onRaster = false,
): Corridor | null {
  const real = fields.filter(isRealRect)
  if (real.length === 0 || spacing <= EPS) return null

  // Where the lane climbs a reveal it reserves a strip beside it, and a room
  // laid on a raster wants that strip to be whole lanes: half a lane taken
  // away would leave a sliver of a column behind, with a run of its own down
  // the middle of it at no distance at all from its neighbour.
  const edges = onRaster
    ? [...new Set(real.flatMap((f) => [f.u0, f.u1]))].sort((a, b) => a - b)
    : []
  const outwards = (u: number, towards: number): number => {
    if (edges.length === 0) return u
    const fits = towards < u ? edges.filter((e) => e <= u + EPS) : edges.filter((e) => e >= u - EPS)
    const pick = towards < u ? fits[fits.length - 1] : fits[0]
    return pick ?? u
  }

  const uMin = Math.min(...real.map((f) => f.u0))
  const uMax = Math.max(...real.map((f) => f.u1))
  const base = Math.min(...real.map((f) => f.v0))
  const top = Math.max(...real.map((f) => f.v1))

  // A field no taller than the lane itself has nowhere left to put the pattern.
  if (base + spacing >= top - EPS) return null

  const onEdge = real
    .filter((f) => f.v0 <= base + EPS)
    .map((f) => [f.u0, f.u1] as [number, number])
  const blocked = subtractIntervals(uMin, uMax, onEdge)

  const detours: Detour[] = []
  for (const [a, b] of blocked) {
    // The connection corner sits inside the obstacle: there is nothing to
    // connect to there, and no reveal on that side to climb.
    if (a <= uMin + EPS) return null
    const detour = detourOver(real, a, b, base, spacing)
    if (!detour) return null
    detours.push(detour)
  }

  const rects: Rect[] = []
  const centreline: Vec2[] = [{ u: uMin, v: base }]
  let cursor: number | null = uMin

  for (const { u0, u1, lift } of detours) {
    const from = cursor as number
    rects.push({ u0: from, v0: base, u1: u0, v1: base + spacing })
    centreline.push({ u: u0, v: base })

    // Up the near reveal, hugging the opening with a spacing of clearance to
    // the pattern behind it.
    rects.push({ u0: outwards(u0 - spacing, uMin), v0: base, u1: u0, v1: lift + spacing })
    centreline.push({ u: u0, v: lift })

    // Across the lintel.
    rects.push({ u0, v0: lift, u1, v1: lift + spacing })
    centreline.push({ u: u1, v: lift })

    if (u1 < uMax - EPS) {
      rects.push({ u0: u1, v0: base, u1: outwards(u1 + spacing, uMax), v1: lift + spacing })
      centreline.push({ u: u1, v: base })
      cursor = u1
    } else {
      // The opening reaches the far end — the lane simply finishes on the lintel.
      cursor = null
    }
  }

  if (cursor !== null) {
    rects.push({ u0: cursor, v0: base, u1: uMax, v1: base + spacing })
    centreline.push({ u: uMax, v: base })
  }

  return {
    rects: rects.filter(isRealRect),
    centreline: dedupe(centreline),
    base,
  }
}

/** Drop points repeating the one before them — a zero-length step is no step. */
function dedupe(points: Polyline): Polyline {
  const out: Vec2[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (!last || Math.abs(last.u - p.u) > EPS || Math.abs(last.v - p.v) > EPS) out.push(p)
  }
  return out
}
