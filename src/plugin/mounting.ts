import { getWallThickness, type WallNode } from '@pascal-app/core'
import { manifoldModelSize } from './models'
import type { ManifoldNode } from './schema'
import { wallLength } from './wall-adapter'

/**
 * Where a manifold sits on a wall — everything the node stores about its
 * placement, in the wall's own frame.
 *
 * That frame is the host's for anything hung on a wall, and the same one the
 * circuits already use: `x` along the wall from its start, `y` up from the
 * floor, `z` across it with the front face towards `+z`.
 */
export type WallSeat = {
  position: [number, number, number]
  rotation: [number, number, number]
  side: 'front' | 'back'
}

/** Below this a length counts as nothing — 0.1 mm, as in `calc/area`. */
const EPS = 1e-4

const clamp = (value: number, low: number, high: number): number =>
  high < low ? (low + high) / 2 : Math.min(Math.max(value, low), high)

/**
 * Seat a manifold against one wall, at the point it was pointed at.
 *
 * Three things follow from the wall rather than from the user:
 *
 * **How far across.** Half the wall plus half the unit's depth, so the back
 * lies on the plaster instead of inside it. Negative on the back face, where
 * the unit is also turned round — a half turn about `y` is what puts its front
 * (local `+z`, see `plugin/models`) out of the back of the wall. That is the
 * host's own convention for anything hosted on a wall.
 *
 * **How far along.** The pointed-at distance, held back from both ends so the
 * unit does not overhang the corner. A wall shorter than the unit is wide gets
 * it centred, which is the best that can be done.
 *
 * **How high.** The floor-standing cabinet rests on its feet, so it goes to
 * zero whatever was pointed at. The wall unit takes the pointed-at height,
 * kept inside the wall.
 */
export function seatOnWall(
  wall: WallNode,
  point: { along: number; height: number },
  side: 'front' | 'back',
  mount: ManifoldNode['mount'],
): WallSeat {
  const [width, height, depth] = manifoldModelSize(mount)
  const length = wallLength(wall)

  const across = getWallThickness(wall) / 2 + depth / 2
  const wallHeight = wall.height ?? 0

  return {
    position: [
      clamp(point.along, width / 2, length - width / 2),
      mount === 'floor' ? 0 : clamp(point.height, 0, Math.max(0, wallHeight - height)),
      side === 'front' ? across : -across,
    ],
    rotation: [0, side === 'front' ? 0 : Math.PI, 0],
    side,
  }
}

/**
 * Whether a seat differs from where the node already sits.
 *
 * Both tools re-seat on every pointer move, and a patch that changes nothing
 * would still be a store write — which re-renders the scene, which moves
 * nothing. Wall-local metres, so a tenth of a millimetre is well past what any
 * placement can resolve.
 */
export function seatChanged(
  node: Pick<ManifoldNode, 'position' | 'rotation' | 'side'>,
  seat: WallSeat,
): boolean {
  if (node.side !== seat.side) return true
  if (Math.abs(node.rotation[1] - seat.rotation[1]) > EPS) return true
  return (
    Math.abs(node.position[0] - seat.position[0]) > EPS ||
    Math.abs(node.position[1] - seat.position[1]) > EPS ||
    Math.abs(node.position[2] - seat.position[2]) > EPS
  )
}
