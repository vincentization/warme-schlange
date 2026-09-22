import { boundsOf, roomAxisAngle, type Polygon, rotatePoint, type Shape } from '../geom/polygon'
import type { ConnectionCorner, Vec2 } from '../types'

/**
 * The mapping between a room's plan and the frame its layout is computed in.
 *
 * The same trick as `calc/frame.ts` for walls: everything downstream is written
 * for runs going up and the circuit connected at the bottom-left, so the room is
 * turned into that frame first and the finished pipe turned back afterwards.
 *
 * Two steps. A turn, so that the run direction points along `+v` — the runs lie
 * along the room's own axis (`roomAxisAngle`), plus whatever angle the user
 * adds. Then a
 * mirror in either axis about the bounding box, so that the chosen connection
 * corner is the one at the frame's origin. The result is shifted so the box
 * starts at zero, which keeps the numbers small and readable in tests.
 */
export type RoomFrame = {
  /** Turn applied to the plan, radians. */
  angle: number
  point: (p: Vec2) => Vec2
  inversePoint: (p: Vec2) => Vec2
  /** A direction in the frame as a direction in plan. */
  inverseDirection: (d: Vec2) => Vec2
  shape: (s: Shape) => Shape
}

export function roomFrame(
  outline: Polygon,
  runAngle: number,
  corner: ConnectionCorner,
): RoomFrame {
  // Runs along direction θ in plan are to point along +v: turn by π/2 − θ.
  const theta = roomAxisAngle(outline) + runAngle
  const angle = Math.PI / 2 - theta

  const turned = outline.map((p) => rotatePoint(p, angle))
  const box = boundsOf(turned)
  const mirrorU = corner === 'bottom-right' || corner === 'top-right'
  const mirrorV = corner === 'top-left' || corner === 'top-right'
  const su = mirrorU ? -1 : 1
  const sv = mirrorV ? -1 : 1

  const point = (p: Vec2): Vec2 => {
    const r = rotatePoint(p, angle)
    return {
      u: mirrorU ? box.u1 - r.u : r.u - box.u0,
      v: mirrorV ? box.v1 - r.v : r.v - box.v0,
    }
  }
  const inversePoint = (p: Vec2): Vec2 =>
    rotatePoint(
      {
        u: mirrorU ? box.u1 - p.u : p.u + box.u0,
        v: mirrorV ? box.v1 - p.v : p.v + box.v0,
      },
      -angle,
    )
  const inverseDirection = (d: Vec2): Vec2 => rotatePoint({ u: d.u * su, v: d.v * sv }, -angle)

  // A mirror reverses every ring's winding; nothing downstream minds.
  const shape = (s: Shape): Shape => ({
    outer: s.outer.map(point),
    holes: s.holes.map((hole) => hole.map(point)),
  })

  return { angle, point, inversePoint, inverseDirection, shape }
}
