import type { ConnectionCorner, Rect, RunDirection, Vec2 } from './types'

/**
 * The mapping between wall coordinates and the frame the layout is computed in.
 *
 * Everything downstream of here — `freeRects`, `splitIntoStrips`,
 * `passPositions`, the pattern generators, the return corridor — is written for
 * exactly one case: runs go up the wall, and the circuit is connected at the
 * bottom-left corner. The other seven combinations of direction and corner are
 * reached by turning the wall before planning it and turning the result back
 * afterwards, rather than by teaching every one of those functions about axes
 * and orientation.
 *
 * That is not only less code. `freeRects` slices along `u` because the runs go
 * along `v` (see its own doc comment), and `splitIntoStrips` cuts strips across
 * the runs for the same reason — both of those choices stay correct for a
 * horizontal layout only because the wall is transposed before they see it.
 *
 * The mapping is a transpose (for a horizontal layout) followed by a mirror in
 * either axis (to bring the chosen corner to the origin). Neither step is the
 * inverse of the composition, so both directions are given.
 */
export type LayoutFrame = {
  /** Wall length in the working frame — the wall's height for a horizontal layout. */
  length: number
  /** Wall height in the working frame. */
  height: number
  /** Wall coordinates → working frame. */
  point: (p: Vec2) => Vec2
  rect: (r: Rect) => Rect
  /** Working frame → wall coordinates. */
  inversePoint: (p: Vec2) => Vec2
  inverseRect: (r: Rect) => Rect
}

/** Map a rectangle by its two opposite corners, then put it back in order. */
const mapRect =
  (point: (p: Vec2) => Vec2) =>
  (r: Rect): Rect => {
    const a = point({ u: r.u0, v: r.v0 })
    const b = point({ u: r.u1, v: r.v1 })
    return {
      u0: Math.min(a.u, b.u),
      v0: Math.min(a.v, b.v),
      u1: Math.max(a.u, b.u),
      v1: Math.max(a.v, b.v),
    }
  }

export function layoutFrame(
  length: number,
  height: number,
  direction: RunDirection,
  corner: ConnectionCorner,
): LayoutFrame {
  const swap = direction === 'horizontal'
  const workLength = swap ? height : length
  const workHeight = swap ? length : height

  // Which corner has to end up at the working origin. Transposing swaps the two
  // axes, so it swaps which half of the corner name decides which mirror.
  const right = corner === 'bottom-right' || corner === 'top-right'
  const top = corner === 'top-left' || corner === 'top-right'
  const mirrorU = swap ? top : right
  const mirrorV = swap ? right : top

  const transpose = (p: Vec2): Vec2 => (swap ? { u: p.v, v: p.u } : p)
  const mirror = (p: Vec2): Vec2 => ({
    u: mirrorU ? workLength - p.u : p.u,
    v: mirrorV ? workHeight - p.v : p.v,
  })

  const point = (p: Vec2): Vec2 => mirror(transpose(p))
  const inversePoint = (p: Vec2): Vec2 => transpose(mirror(p))

  return {
    length: workLength,
    height: workHeight,
    point,
    rect: mapRect(point),
    inversePoint,
    inverseRect: mapRect(inversePoint),
  }
}
