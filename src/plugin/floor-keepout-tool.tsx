'use client'

import {
  type AnyNode,
  type AnyNodeId,
  emitter,
  type GridEvent,
  type NodeEvent,
  useScene,
} from '@pascal-app/core'
import { snapToHalf, useEditor } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { useEffect } from 'react'
import { FloorKeepOutNode } from './schema'

/**
 * Setting a floor keep-out zone down — `def.tool`, which the host mounts while
 * this kind is the active build tool.
 *
 * One click on the floor places a zone of the default size there, on the level
 * being edited; it is then selected, so its four edge arrows and its inspector
 * are on screen to fit it to the cupboard or the tub it stands for. Moving and
 * turning it afterwards are the host's own floor gestures — the kind declares
 * `movable` and `rotatable`, unlike the wall zone, which has to stay on its wall.
 *
 * The floor is hit either as the grid or as a slab, depending on what lies
 * under the pointer; both are taken.
 */
export default function FloorKeepOutTool() {
  useEffect(() => {
    const finish = (placedId: AnyNodeId | null) => {
      const editor = useEditor.getState()
      editor.setTool(null)
      editor.setMode('select')
      if (placedId) useViewer.getState().setSelection({ selectedIds: [placedId] })
    }

    const place = (event: GridEvent | NodeEvent) => {
      const levelId = useViewer.getState().selection.levelId
      if (!levelId) return
      const node = FloorKeepOutNode.parse({
        parentId: levelId,
        position: [snapToHalf(event.localPosition[0]), 0, snapToHalf(event.localPosition[2])],
      })
      useScene.getState().createNode(node as unknown as AnyNode, levelId as AnyNodeId)
      finish(node.id as AnyNodeId)
    }
    const cancel = () => finish(null)

    emitter.on('grid:click', place)
    emitter.on('slab:click', place)
    emitter.on('tool:cancel', cancel)
    return () => {
      emitter.off('grid:click', place)
      emitter.off('slab:click', place)
      emitter.off('tool:cancel', cancel)
    }
  }, [])

  return null
}
