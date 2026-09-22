import type { LinearResizeHandle } from '@pascal-app/core'
import { type FloorKeepOutNode, MIN_KEEPOUT_SIZE } from './schema'

/** How far a handle arrow floats off the edge it drags, m. */
const HANDLE_OFFSET = 0.24

/** Height the arrows float at, m — just over the floor the zone lies on. */
const HANDLE_HEIGHT = 0.1

/**
 * One edge arrow of a floor zone, anchored on the opposite edge — the same
 * behaviour as the wall zone's arrows (see `keepout.ts`), in the plane of the
 * floor.
 *
 * The node is turned about `y`, and its centre is stored in level coordinates,
 * so moving the centre by half the change in size has to go along the zone's
 * own axis turned into the level: `+x` local is `(cos θ, −sin θ)` in `x`/`z`,
 * `+z` local is `(sin θ, cos θ)`.
 */
function edgeHandle(edge: 'left' | 'right' | 'front' | 'back'): LinearResizeHandle<FloorKeepOutNode> {
  const alongX = edge === 'left' || edge === 'right'
  const sign = edge === 'right' || edge === 'front' ? 1 : -1

  return {
    kind: 'linear-resize',
    axis: alongX ? 'x' : 'z',
    // The dragged edge moves, so the opposite one is what stays put.
    anchor: sign > 0 ? 'min' : 'max',
    gridSnap: true,
    min: MIN_KEEPOUT_SIZE,
    max: 20,
    currentValue: (node) => (alongX ? node.width : node.depth),
    apply: (initial, next) => {
      const size = alongX ? initial.width : initial.depth
      const shift = (sign * (next - size)) / 2
      const angle = initial.rotation[1] ?? 0
      const dx = alongX ? Math.cos(angle) : Math.sin(angle)
      const dz = alongX ? -Math.sin(angle) : Math.cos(angle)
      const position: [number, number, number] = [
        initial.position[0] + dx * shift,
        initial.position[1],
        initial.position[2] + dz * shift,
      ]
      return alongX ? { width: next, position } : { depth: next, position }
    },
    placement: {
      position: (node) =>
        alongX
          ? [sign * (node.width / 2 + HANDLE_OFFSET), HANDLE_HEIGHT, 0]
          : [0, HANDLE_HEIGHT, sign * (node.depth / 2 + HANDLE_OFFSET)],
      rotationY: () => {
        if (alongX) return edge === 'right' ? 0 : Math.PI
        return edge === 'front' ? -Math.PI / 2 : Math.PI / 2
      },
    },
    measureLabel: alongX ? 'width' : 'depth',
    cursor: 'ew-resize',
  }
}

export const floorKeepOutHandles: LinearResizeHandle<FloorKeepOutNode>[] = [
  edgeHandle('left'),
  edgeHandle('right'),
  edgeHandle('front'),
  edgeHandle('back'),
]
