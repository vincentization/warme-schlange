'use client'

import { type AnyNodeId, emitter, type SlabEvent, useScene } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { useEffect } from 'react'
import { circuitsOnSlab, layFloorCircuit } from './lay'

/**
 * Laying a floor circuit — `def.tool`, which the host mounts while this kind is
 * the active build tool.
 *
 * Pick "Fußbodenkreis" in the library, click the floor of the room to heat. The
 * slab under the pointer is the room, so nothing about where the circuit lands
 * has to be inferred from the selection.
 *
 * Only a slab counts. A click on the grid — floor with no slab drawn on it — is
 * no room and lays nothing, the same way the wall tools do nothing away from a
 * wall; the floor keep-out zone takes the grid because a zone is a rectangle on
 * the level, not a room.
 *
 * A slab is one circuit, over the whole room, never split. Clicking a room that
 * is already laid selects its circuit instead of putting a second one on top.
 */
export default function FloorCircuitTool() {
  useEffect(() => {
    const finish = (placedId: AnyNodeId | null) => {
      const editor = useEditor.getState()
      editor.setTool(null)
      editor.setMode('select')
      if (placedId) useViewer.getState().setSelection({ selectedIds: [placedId] })
    }

    const place = (event: SlabEvent) => {
      const slab = event.node
      const nodes = useScene.getState().nodes
      const existing = circuitsOnSlab(slab, nodes)[0]
      if (existing) {
        finish(existing.id as AnyNodeId)
        return
      }
      finish(layFloorCircuit(slab, nodes))
    }
    const cancel = () => finish(null)

    emitter.on('slab:click', place)
    emitter.on('tool:cancel', cancel)
    return () => {
      emitter.off('slab:click', place)
      emitter.off('tool:cancel', cancel)
    }
  }, [])

  return null
}
