'use client'

import type { AnyNode, AnyNodeId } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { seatChanged, type WallSeat, seatOnWall } from './mounting'
import { DEFAULT_MOUNT } from './models'
import { type ManifoldNode, ManifoldNode as ManifoldSchema } from './schema'
import { useWallRide } from './wall-ride'

/**
 * The manifold's half of the shared wall gesture — see `wall-ride` for the
 * gesture itself, which is the same one every wall-hosted kind here uses.
 *
 * All this kind has to say is where a pointed-at spot puts it, and
 * `mounting.seatOnWall` already answers that: the depth, the limits along the
 * wall and the floor cabinet's height all follow from the wall rather than
 * from the pointer.
 */
export function useWallTool(options: {
  /** The node being moved, or `null` to mint one on the first wall hit. */
  node: ManifoldNode | null
  /** Called with the node's id once it is placed, or `null` if it was not. */
  onDone: (placedId: AnyNodeId | null) => void
}) {
  useWallRide<ManifoldNode, WallSeat>({
    node: options.node,
    seat: (wall, point, node) =>
      seatOnWall(
        wall,
        { along: point.along, height: point.height },
        point.side,
        node?.mount ?? DEFAULT_MOUNT,
      ),
    changed: seatChanged,
    create: (seat, parentId) => ManifoldSchema.parse({ parentId, ...seat }) as unknown as AnyNode,
    onDone: options.onDone,
  })
}

/**
 * The manifold's placement tool — `def.tool`, which the host mounts while this
 * kind is the active build tool.
 */
export default function ManifoldTool() {
  useWallTool({
    node: null,
    onDone: (placedId) => {
      const editor = useEditor.getState()
      editor.setTool(null)
      editor.setMode('select')
      if (placedId) useViewer.getState().setSelection({ selectedIds: [placedId] })
    },
  })
  return null
}
