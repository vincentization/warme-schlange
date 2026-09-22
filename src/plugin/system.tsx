'use client'

import { type AnyNode, type AnyNodeId, useScene, type WallNode } from '@pascal-app/core'
import { useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { setViewCamera } from './facing'
import { CIRCUIT_KIND } from './schema'
import { wallSignature } from './wall-adapter'

/**
 * Keeps every circuit's pipe route in step with the wall under it.
 *
 * The host's own dirty cascade runs from a changed node out along that node's
 * declared relations, and the built-in wall kind does not know plugin children
 * exist — so stretching a wall or moving a window dirties the wall, not the
 * circuits on it. Their geometry would keep the route it was last built with.
 *
 * A wall's *transform* needs no help: a circuit is a child of the wall, so it
 * inherits the wall's frame and rides along automatically. What matters here is
 * the wall's shape — its length, height, thickness, faces and openings. This
 * watches exactly that signature and marks the affected circuits dirty, which
 * is all `def.geometry` needs to re-lay them.
 */
export default function HeatingCircuitSystem() {
  const signatures = useRef(new Map<string, string>())

  // The panel lays new circuits on the face the user is looking at, and only
  // this side of the canvas can see the camera — see `facing`.
  const camera = useThree((state) => state.camera)
  useEffect(() => {
    setViewCamera(camera)
    return () => setViewCamera(null)
  }, [camera])

  useEffect(() => {
    const evaluate = (nodes: Record<AnyNodeId, AnyNode>) => {
      const circuitsByWall = new Map<string, AnyNodeId[]>()
      for (const node of Object.values(nodes)) {
        if ((node.type as string) !== CIRCUIT_KIND || !node.parentId) continue
        const list = circuitsByWall.get(node.parentId)
        if (list) list.push(node.id)
        else circuitsByWall.set(node.parentId, [node.id])
      }

      const seen = new Set<string>()
      for (const [wallId, circuitIds] of circuitsByWall) {
        const wall = nodes[wallId as AnyNodeId] as unknown as WallNode | undefined
        if (!wall || wall.type !== 'wall') continue
        seen.add(wallId)

        const children = (wall.children ?? [])
          .map((id) => nodes[id as AnyNodeId])
          .filter((child): child is AnyNode => child !== undefined)
        const signature = wallSignature(wall, children)

        const previous = signatures.current.get(wallId)
        signatures.current.set(wallId, signature)
        // First sighting is not a change — the node mounts dirty already.
        if (previous === undefined || previous === signature) continue

        const markDirty = useScene.getState().markDirty
        for (const id of circuitIds) markDirty(id)
      }

      // Forget walls that no longer carry circuits, so the map cannot grow
      // without bound over a long session.
      for (const wallId of signatures.current.keys()) {
        if (!seen.has(wallId)) signatures.current.delete(wallId)
      }
    }

    evaluate(useScene.getState().nodes)
    return useScene.subscribe((state) => evaluate(state.nodes))
  }, [])

  return null
}
