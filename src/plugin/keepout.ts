import type { AnyNodeId, LinearResizeHandle, SceneApi, WallNode } from '@pascal-app/core'
import { getWallThickness } from '@pascal-app/core'
import { Color, DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import type { Rect } from '../calc'
import {
  DEFAULT_KEEPOUT_HEIGHT,
  DEFAULT_KEEPOUT_WIDTH,
  type KeepOutNode,
  MIN_KEEPOUT_SIZE,
} from './schema'

/** Amber, the way a hazard is marked — and nothing else here is that colour. */
export const KEEPOUT_COLOR = '#e0a03f'

/**
 * How far the panel stands off the wall face, m.
 *
 * A quarter of a millimetre: enough that the depth buffer picks it over the
 * plaster instead of tearing between the two, and far too little to see.
 */
const FACE_CLEARANCE = 0.00025

/** Below this a length counts as nothing — 0.1 mm, as in `calc/area`. */
const EPS = 1e-4

/** How far a handle arrow floats off the edge it drags, m. */
const HANDLE_OFFSET = 0.24

const clamp = (value: number, low: number, high: number): number =>
  high < low ? (low + high) / 2 : Math.min(Math.max(value, low), high)

/** Fallback when a wall states no height — the same one `wall-adapter` uses. */
const DEFAULT_WALL_HEIGHT = 2.5

/** Length of a wall, m — the same measure `wall-adapter` takes. */
const wallLength = (wall: WallNode): number =>
  Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1])

/**
 * How tall the wall is for the purpose of fitting a zone into it.
 *
 * `WallNode.height` is optional, and reading an absent one as zero would pin
 * every zone on such a wall to the floor and cap its height handle at the
 * minimum. The planner already falls back for the same reason — see
 * `wall-adapter.resolveWallHeight`; this is the placement side of it, without
 * the level lookup, which no handle has a scene resolver for.
 */
const wallHeightOf = (wall: WallNode): number =>
  wall.height && wall.height > 0 ? wall.height : DEFAULT_WALL_HEIGHT

/** Everything a keep-out zone stores about where it sits. */
export type KeepOutSeat = {
  position: [number, number, number]
  width: number
  height: number
}

/**
 * Seat a keep-out zone against one wall, centred on the point it was pointed
 * at, and held inside the wall.
 *
 * Unlike the manifold this has no front and no back: a rectangle the pipe must
 * avoid is a region of the wall, and the pipe avoids it from either face. So
 * the pointed-at side is not stored, and `z` stays at the wall's middle — which
 * is also what makes the panel show up on both faces (see `keepOutGeometry`).
 *
 * A zone larger than the wall is shrunk rather than refused: the wall it lands
 * on is what it can cover, and a user dropping a default-sized zone onto a
 * narrow pier means the pier.
 */
export function seatKeepOut(
  wall: WallNode,
  point: { along: number; height: number },
  size: { width: number; height: number },
): KeepOutSeat {
  const length = wallLength(wall)
  const wallHeight = wallHeightOf(wall)

  const width = Math.max(MIN_KEEPOUT_SIZE, Math.min(size.width, length))
  const height = Math.max(MIN_KEEPOUT_SIZE, Math.min(size.height, wallHeight))

  return {
    position: [
      clamp(point.along, width / 2, length - width / 2),
      clamp(point.height, height / 2, Math.max(height / 2, wallHeight - height / 2)),
      0,
    ],
    width,
    height,
  }
}

/** The size a zone gets when the gesture has no node to take one from. */
export const defaultKeepOutSize = (node: KeepOutNode | null) => ({
  width: node?.width ?? DEFAULT_KEEPOUT_WIDTH,
  height: node?.height ?? DEFAULT_KEEPOUT_HEIGHT,
})

/**
 * Whether a seat differs from where the node already sits.
 *
 * The gesture re-seats on every pointer move, and a patch that changes nothing
 * would still be a store write — which re-renders the scene, which moves
 * nothing. Wall-local metres, so a tenth of a millimetre is well past what any
 * placement can resolve.
 */
export function keepOutSeatChanged(node: KeepOutNode, seat: KeepOutSeat): boolean {
  if (Math.abs(node.width - seat.width) > EPS) return true
  if (Math.abs(node.height - seat.height) > EPS) return true
  return (
    Math.abs(node.position[0] - seat.position[0]) > EPS ||
    Math.abs(node.position[1] - seat.position[1]) > EPS
  )
}

/**
 * One zone as the planner's rectangle: centre + size back to corners, in the
 * wall's own frame. The mirror image of what a window goes through in
 * `wall-adapter.openingRects`, because it is stored the same way.
 */
export function keepOutRect(node: KeepOutNode): Rect {
  const [u, v] = node.position
  return {
    u0: u - node.width / 2,
    v0: v - node.height / 2,
    u1: u + node.width / 2,
    v1: v + node.height / 2,
  }
}

/**
 * The zone as it is drawn: a translucent amber panel just off each wall face.
 *
 * Two planes rather than one box. A box would be a solid the pipe visibly
 * disappears into; the wall heating is drawn *on* the faces, so what the user
 * needs to see is the outline the pipe has to go round, on the face they are
 * looking at. Unlit basic material for the same reason a highlight is unlit —
 * this is an annotation, and it should read the same from every angle and in
 * every light.
 */
export function keepOutGeometry(node: KeepOutNode, parent: WallNode | null): Group {
  const group = new Group()
  group.name = 'wandheizung:keepout'

  const thickness = parent ? getWallThickness(parent) : 0
  const material = new MeshBasicMaterial({
    color: new Color(KEEPOUT_COLOR),
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    // Both faces, so the panel is still there when the camera is behind it —
    // a one-sided plane vanishes as you orbit past the wall.
    side: DoubleSide,
  })

  const plane = new PlaneGeometry(node.width, node.height)
  for (const sign of [1, -1]) {
    const face = new Mesh(plane, material)
    face.position.z = sign * (thickness / 2 + FACE_CLEARANCE)
    face.name = 'wandheizung:keepout-face'
    group.add(face)
  }

  return group
}

/** The zone's parent wall, when it has one. */
function hostWall(node: KeepOutNode, scene: Pick<SceneApi, 'get'>): WallNode | null {
  if (!node.parentId) return null
  const parent = scene.get(node.parentId as AnyNodeId) as WallNode | undefined
  return parent?.type === 'wall' ? parent : null
}

/**
 * One edge arrow.
 *
 * Anchored on the opposite edge, exactly like a window's: dragging the right
 * edge grows the zone rightwards and the left edge stays where it is. That is
 * the behaviour that makes a rectangle feel like a rectangle, and the host's
 * generic handle renderer gives it to us for a description — the maths below is
 * only "where is the anchored edge, and where does the centre go".
 *
 * The `max` is the distance from that anchored edge to the wall's own bound, so
 * a zone can be dragged out to the full wall but never past it.
 */
function edgeHandle(
  edge: 'left' | 'right' | 'top' | 'bottom',
): LinearResizeHandle<KeepOutNode> {
  const horizontal = edge === 'left' || edge === 'right'
  const sign = edge === 'right' || edge === 'top' ? 1 : -1
  const axisIndex = horizontal ? 0 : 1

  return {
    kind: 'linear-resize',
    axis: horizontal ? 'x' : 'y',
    // Stand the blade up into the wall face, so a side arrow reads face-on
    // instead of edge-on — the zone lies on a vertical surface, as a window
    // does, and the host's window width handles ask for the same thing.
    //
    // Spread rather than declared: the field arrived after `@pascal-app/core`
    // 0.9.1, which is the floor this plugin builds against, so naming it
    // outright would not type-check there. An older host ignores the unknown
    // key and draws the flat chevron it always drew.
    ...(horizontal ? ({ faceNormal: true } as Record<string, unknown>) : {}),
    // The dragged edge moves, so the *opposite* one is what stays put.
    anchor: sign > 0 ? 'min' : 'max',
    gridSnap: true,
    min: MIN_KEEPOUT_SIZE,
    max: (node, scene) => {
      const wall = hostWall(node, scene)
      if (!wall) return Number.POSITIVE_INFINITY
      const bound = horizontal ? wallLength(wall) : wallHeightOf(wall)
      const size = horizontal ? node.width : node.height
      const anchored = node.position[axisIndex] - (sign * size) / 2
      return Math.max(MIN_KEEPOUT_SIZE, sign > 0 ? bound - anchored : anchored)
    },
    currentValue: (node) => (horizontal ? node.width : node.height),
    apply: (initial, next) => {
      const size = horizontal ? initial.width : initial.height
      const anchored = initial.position[axisIndex] - (sign * size) / 2
      const position: [number, number, number] = [...initial.position]
      position[axisIndex] = anchored + (sign * next) / 2
      return horizontal ? { width: next, position } : { height: next, position }
    },
    placement: {
      position: (node) =>
        horizontal
          ? [sign * (node.width / 2 + HANDLE_OFFSET), 0, 0]
          : [0, sign * (node.height / 2 + HANDLE_OFFSET), 0],
      ...(horizontal ? { rotationY: () => (edge === 'right' ? 0 : Math.PI) } : {}),
    },
    measureLabel: horizontal ? 'width' : 'height',
    // A child of the wall, so the wall's mesh is the frame the arrows ride —
    // that is what keeps them square to a wall at any angle.
    portal: 'parent',
    cursor: horizontal ? 'ew-resize' : 'ns-resize',
  }
}

export const keepOutHandles: LinearResizeHandle<KeepOutNode>[] = [
  edgeHandle('left'),
  edgeHandle('right'),
  edgeHandle('top'),
  edgeHandle('bottom'),
]
