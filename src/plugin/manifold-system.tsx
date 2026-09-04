'use client'

import { type AnyNode, type AnyNodeId, useScene } from '@pascal-app/core'
import { useEffect } from 'react'
import ManifoldConnectionSystem from './connection-system'
import { findManifold } from './project'

/**
 * Everything the manifold kind keeps in order, in one mount.
 *
 * A node kind gets one system, and the manifold has two things to watch on the
 * same scene subscription: that the floor-standing cabinet is on the floor, and
 * that every circuit has its pair of connection pipes.
 *
 * Note what is *not* here any more: nothing has to hold the manifold on a wall.
 * It is a child of its wall and positioned in the wall's frame, so it rides
 * every wall move for free, and the only two gestures that can place it are the
 * kind's own wall tools.
 */
export default function ManifoldSystem() {
  return (
    <>
      <FloorMountSystem />
      <ManifoldConnectionSystem />
    </>
  )
}

/**
 * Keeps the floor-standing cabinet on the floor.
 *
 * Both mounting types are placed along a wall and the type is chosen after
 * placing, so a manifold hung at working height and then switched to the
 * floor-standing cabinet would leave the cabinet floating. Its feet belong on
 * the floor, which is `y = 0` in the wall's frame; the height the wall unit was
 * placed at is not a setting it has.
 */
function FloorMountSystem() {
  useEffect(() => {
    const evaluate = (nodes: Record<AnyNodeId, AnyNode>) => {
      const scene = useScene.getState()
      // A read-only scene is someone else's; leave it exactly as it loaded.
      if (scene.readOnly) return

      const manifold = findManifold(nodes)
      if (!manifold || manifold.mount !== 'floor' || manifold.position[1] === 0) return

      const [along, , across] = manifold.position
      scene.updateNode(manifold.id as AnyNodeId, {
        position: [along, 0, across],
      } as Partial<AnyNode>)
    }

    evaluate(useScene.getState().nodes)
    return useScene.subscribe((state) => evaluate(state.nodes))
  }, [])

  return null
}
