import {
  type AnyNode,
  type AnyNodeId,
  detectSpacesForLevel,
  getWallThickness,
  sceneRegistry,
  type WallNode,
} from '@pascal-app/core'
import { type Camera, Vector3 } from 'three'
import { pointInPolygon, type Polygon } from '../calc'

export type WallFace = 'front' | 'back'

/** Below this the camera counts as edge-on to the wall, m. */
const EPS = 1e-3

/**
 * The camera the scene is drawn with. The panel lives outside the canvas and
 * has no way to it, so the circuit system — which is mounted inside — hands it
 * over here. `null` until the viewer is up.
 */
let viewCamera: Camera | null = null

export function setViewCamera(camera: Camera | null): void {
  viewCamera = camera
}

/**
 * Which faces of a wall look into a room, sampled just off the middle of each
 * face — the same probe the host uses to label `frontSide` / `backSide`.
 *
 * Done here rather than read off those labels because the host leaves them
 * untouched when both faces are inside, so a wall between two rooms keeps
 * whatever it said before the second room was closed.
 */
export function insideFaces(
  wall: Pick<WallNode, 'start' | 'end' | 'thickness'>,
  rooms: Polygon[],
): Record<WallFace, boolean> {
  const dx = wall.end[0] - wall.start[0]
  const dz = wall.end[1] - wall.start[1]
  const length = Math.hypot(dx, dz)
  if (length < EPS || rooms.length === 0) return { front: false, back: false }

  // Wall-local +z is (−sin, cos) in plan — see `connection.toLevel`.
  const nx = -dz / length
  const nz = dx / length
  const reach = Math.max(getWallThickness(wall as WallNode) / 2 + 0.08, 0.16)
  const mid = { u: (wall.start[0] + wall.end[0]) / 2, v: (wall.start[1] + wall.end[1]) / 2 }
  const inside = (sign: number) => {
    const point = { u: mid.u + sign * nx * reach, v: mid.v + sign * nz * reach }
    return rooms.some((room) => pointInPolygon(point, room))
  }
  return { front: inside(1), back: inside(-1) }
}

/**
 * The face a new circuit goes on.
 *
 * A wall with a room on one side only is the outside wall of that room, and
 * wall heating belongs on the room side of it — that settles it whatever the
 * view. A wall with rooms on both sides, or none, is decided by the view: the
 * face the camera looks at, so the circuit appears where the user is looking.
 * `viewDepth` is the camera's distance in front of the wall (wall-local `z`),
 * `null` when there is no camera to ask.
 */
export function chooseFace(inside: Record<WallFace, boolean>, viewDepth: number | null): WallFace {
  if (inside.front !== inside.back) return inside.front ? 'front' : 'back'
  if (viewDepth !== null && Math.abs(viewDepth) > EPS) return viewDepth > 0 ? 'front' : 'back'
  return 'front'
}

/** The rooms the walls of `levelId` close, as plan polygons. */
function levelRooms(nodes: Record<AnyNodeId, AnyNode>, levelId: string): Polygon[] {
  const walls = Object.values(nodes).filter(
    (node): node is AnyNode => node?.type === 'wall' && node.parentId === levelId,
  ) as unknown as WallNode[]
  return detectSpacesForLevel(levelId, walls).roomPolygons.map((room) =>
    room.map((p) => ({ u: p.x, v: p.y })),
  )
}

/**
 * How far the camera stands in front of the wall's front face — the sign is all
 * that matters. Worked out in the wall's own drawn frame, so whatever the level
 * or building is moved or turned by is already accounted for.
 */
function viewDepth(wallId: string): number | null {
  const object = sceneRegistry.nodes.get(wallId)
  if (!viewCamera || !object) return null
  object.updateWorldMatrix(true, false)
  const eye = object.worldToLocal(viewCamera.getWorldPosition(new Vector3()))
  if (Math.abs(eye.z) > EPS) return eye.z
  // Straight above the wall — a top view. Go by where the camera looks instead:
  // looking towards −z means seeing the front face.
  const look = viewCamera.getWorldDirection(new Vector3())
  const target = object.worldToLocal(viewCamera.getWorldPosition(new Vector3()).add(look))
  return -(target.z - eye.z)
}

/** The face a circuit newly laid on `wall` should go on — see `chooseFace`. */
export function circuitFace(wall: WallNode, nodes: Record<AnyNodeId, AnyNode>): WallFace {
  const rooms = wall.parentId ? levelRooms(nodes, wall.parentId) : []
  return chooseFace(insideFaces(wall, rooms), viewDepth(wall.id))
}
