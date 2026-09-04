'use client'

import type { AnyNode } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import { useKeepOutTool } from './keepout-tool'
import type { KeepOutNode } from './schema'

/**
 * Moving a placed keep-out zone — `affordanceTools.move`, which the host's
 * `MoveTool` mounts once the floating menu hands it a zone.
 *
 * The same wall-riding gesture as placing one, which is the point: a zone that
 * could only be *placed* on a wall but then dragged anywhere would stop
 * describing a piece of wall. The kind declares no `capabilities.movable`
 * precisely so the host's generic planar mover does not take this job instead.
 */
export default function KeepOutMoveTool({ node }: { node: AnyNode }) {
  useKeepOutTool({
    node: node as unknown as KeepOutNode,
    onDone: () => useEditor.getState().setMovingNode(null),
  })
  return null
}
