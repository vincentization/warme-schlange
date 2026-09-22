'use client'

import { type AnyNodeId, emitter, useScene, type WallEvent } from '@pascal-app/core'
import { getSideFromNormal, isValidWallSideFace, useEditor } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { useEffect } from 'react'
import { circuitsOnWall, layCircuit } from './lay'

/**
 * Laying a wall circuit — `def.tool`, which the host mounts while this kind is
 * the active build tool.
 *
 * Pick "Heizkreis" in the library, click the wall face you want heated. That is
 * the host's own gesture for everything that goes on a wall — a door, a window,
 * the manifold — and it answers the two questions the panel button had to guess:
 * *which* wall, and *which face of it*. The clicked face is the circuit's
 * `side`, so the pipe appears on the surface under the pointer rather than on
 * the one the camera happened to make likelier.
 *
 * No `wall-ride`: a circuit is not seated anywhere on its wall, it covers the
 * whole of it, so there is nothing for the pointer to steer between the click
 * and the node — which is why this is one click and not a drag.
 *
 * A wall is one circuit. Clicking a wall that already has one selects that
 * circuit instead of quietly laying a second; the user sees what is already
 * there, with its settings in the inspector.
 */
export default function CircuitTool() {
  useEffect(() => {
    const finish = (placedId: AnyNodeId | null) => {
      const editor = useEditor.getState()
      editor.setTool(null)
      editor.setMode('select')
      if (placedId) useViewer.getState().setSelection({ selectedIds: [placedId] })
    }

    const place = (event: WallEvent) => {
      const wall = event.node
      const nodes = useScene.getState().nodes
      const existing = circuitsOnWall(wall, nodes)[0]
      if (existing) {
        finish(existing.id as AnyNodeId)
        return
      }
      // The top face and the thickness edges name no side of the wall; a hit
      // there leaves the face to `facing.circuitFace`.
      const face =
        event.normal && isValidWallSideFace(event.normal)
          ? getSideFromNormal(event.normal)
          : undefined
      finish(layCircuit(wall, nodes, face))
    }
    const cancel = () => finish(null)

    emitter.on('wall:click', place)
    emitter.on('tool:cancel', cancel)
    return () => {
      emitter.off('wall:click', place)
      emitter.off('tool:cancel', cancel)
    }
  }, [])

  return null
}
