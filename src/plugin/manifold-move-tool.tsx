'use client'

import type { AnyNode } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import type { ManifoldNode } from './schema'
import { useWallTool } from './wall-tool'

/**
 * Moving a placed manifold — `affordanceTools.move`, which the host's `MoveTool`
 * mounts once the floating menu hands it a manifold.
 *
 * The same wall-riding gesture as placing one, which is the point: a manifold
 * that could only be *placed* on a wall but then dragged anywhere would not be
 * on a wall at all. The kind declares no `capabilities.movable` precisely so
 * that the host's generic planar mover does not take this job instead.
 */
export default function ManifoldMoveTool({ node }: { node: AnyNode }) {
  useWallTool({
    node: node as unknown as ManifoldNode,
    onDone: () => useEditor.getState().setMovingNode(null),
  })
  return null
}
