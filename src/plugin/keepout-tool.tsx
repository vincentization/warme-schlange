'use client'

import type { AnyNode, AnyNodeId } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { defaultKeepOutSize, type KeepOutSeat, keepOutSeatChanged, seatKeepOut } from './keepout'
import { type KeepOutNode, KeepOutNode as KeepOutSchema } from './schema'
import { useWallRide } from './wall-ride'

/**
 * The keep-out zone's half of the shared wall gesture — see `wall-ride`.
 *
 * A zone is set down at a default size and then dragged to fit, which is how a
 * window works and therefore what the gesture should feel like. Placing it is
 * one click; the four edge arrows do the rest (see `keepout.ts`).
 */
export function useKeepOutTool(options: {
  node: KeepOutNode | null
  onDone: (placedId: AnyNodeId | null) => void
}) {
  useWallRide<KeepOutNode, KeepOutSeat>({
    node: options.node,
    // A zone being moved keeps its size; a fresh one starts at the default.
    seat: (wall, point, node) => seatKeepOut(wall, point, defaultKeepOutSize(node)),
    changed: keepOutSeatChanged,
    create: (seat, parentId) => KeepOutSchema.parse({ parentId, ...seat }) as unknown as AnyNode,
    onDone: options.onDone,
  })
}

/**
 * The zone's placement tool — `def.tool`, which the host mounts while this kind
 * is the active build tool. Selecting the placed zone straight away is what
 * puts its edge arrows and its inspector on screen, so the size can be adjusted
 * without hunting for it first.
 */
export default function KeepOutTool() {
  useKeepOutTool({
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
