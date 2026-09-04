'use client'

import { type AnyNode, type AnyNodeId, useScene, type WallNode } from '@pascal-app/core'
import { useEffect, useRef } from 'react'
import { connectionSignature } from './connection'
import { findCircuits, findConnections, findManifold } from './project'
import { ConnectionNode, type HeatingCircuitNode, type ManifoldNode } from './schema'

/**
 * Keeps one connection pipe per circuit alive, for as long as there is a
 * manifold to connect it to.
 *
 * Setting the manifold is the trigger: from that moment every circuit gets a
 * Vorlauf and a Rücklauf run to it, laid on the shortest route, and a circuit
 * added later gets its pair as soon as it appears. Removing the manifold — or
 * the circuit — takes the pipe away again. The user never creates or deletes
 * one by hand, which is why the node kind is not deletable.
 *
 * Nothing about the route is stored, so keeping them in step is only a matter
 * of marking them dirty: a connection is drawn in level coordinates and does
 * not ride its wall's frame the way a circuit does, so it has to be rebuilt
 * whenever the wall moves, the manifold moves, or the meander changes shape.
 * `connectionSignature` is exactly that set of inputs.
 */
export default function ManifoldConnectionSystem() {
  const signatures = useRef(new Map<string, string>())
  const seen = useRef<Record<AnyNodeId, AnyNode> | null>(null)

  useEffect(() => {
    const evaluate = (nodes: Record<AnyNodeId, AnyNode>) => {
      const scene = useScene.getState()
      // A read-only scene is someone else's; leave it exactly as it loaded.
      // Nothing is remembered either, so lifting the flag syncs from scratch.
      if (scene.readOnly) return

      // Every store write notifies, marking dirty included — and zustand hands
      // out a new `nodes` object only when a node actually changed. Everything
      // below is read out of `nodes`, so an unchanged reference has nothing new
      // to say, and this also keeps our own `markDirty` from looping back in.
      if (nodes === seen.current) return
      seen.current = nodes

      const connections = findConnections(nodes)
      const manifold = findManifold(nodes)

      if (!manifold) {
        if (connections.length > 0) {
          scene.deleteNodes(connections.map((connection) => connection.id as AnyNodeId))
        }
        signatures.current.clear()
        return
      }

      const create: Array<{ node: AnyNode; parentId?: AnyNodeId }> = []
      const remove = new Set<AnyNodeId>()
      const live = new Map<
        string,
        { circuit: HeatingCircuitNode; wall: WallNode; children: AnyNode[] }
      >()

      const byCircuit = new Map<string, typeof connections>()
      for (const connection of connections) {
        const list = byCircuit.get(connection.circuitId)
        if (list) list.push(connection)
        else byCircuit.set(connection.circuitId, [connection])
      }

      const circuits = findCircuits(nodes)
      const known = new Set<string>(circuits.map((circuit) => circuit.id))

      for (const circuit of circuits) {
        const wall = circuit.parentId
          ? (nodes[circuit.parentId as AnyNodeId] as unknown as WallNode | undefined)
          : undefined
        // A circuit that is not on a wall of a level has no frame to be drawn
        // in — skip it rather than guess one.
        if (!wall || wall.type !== 'wall' || !wall.parentId) continue
        const levelId = wall.parentId as AnyNodeId

        const existing = byCircuit.get(circuit.id) ?? []
        // Exactly one survivor per circuit: the first that still names this
        // manifold and sits in the level the wall is on. Everything else is
        // left over from a manifold that was replaced or a wall that moved
        // level, and would otherwise draw a second pipe on top of the first.
        const kept = existing.find(
          (connection) => connection.manifoldId === manifold.id && connection.parentId === levelId,
        )
        for (const connection of existing) {
          if (connection !== kept) remove.add(connection.id as AnyNodeId)
        }

        if (kept) {
          const children = (wall.children ?? [])
            .map((id) => nodes[id as AnyNodeId])
            .filter((child): child is AnyNode => child !== undefined)
          live.set(kept.id, { circuit, wall, children })
        } else {
          const node = ConnectionNode.parse({
            parentId: levelId,
            circuitId: circuit.id,
            manifoldId: manifold.id,
          })
          create.push({ node: node as unknown as AnyNode, parentId: levelId })
        }
      }

      for (const connection of connections) {
        if (!known.has(connection.circuitId)) remove.add(connection.id as AnyNodeId)
      }

      if (create.length > 0 || remove.size > 0) {
        scene.applyNodeChanges({ create, delete: [...remove] })
      }

      markMoved(signatures.current, manifold, live)
    }

    evaluate(useScene.getState().nodes)
    return useScene.subscribe((state) => evaluate(state.nodes))
  }, [])

  return null
}

/** Rebuild the runs whose inputs have moved since the last look. */
function markMoved(
  signatures: Map<string, string>,
  manifold: ManifoldNode,
  live: Map<string, { circuit: HeatingCircuitNode; wall: WallNode; children: AnyNode[] }>,
) {
  const markDirty = useScene.getState().markDirty

  for (const [id, { circuit, wall, children }] of live) {
    const signature = connectionSignature(
      manifold,
      manifold.parentId
        ? (useScene.getState().nodes[manifold.parentId as AnyNodeId] as unknown as WallNode)
        : undefined,
      circuit,
      wall,
      children,
    )
    const previous = signatures.get(id)
    signatures.set(id, signature)
    // First sighting is not a change — the node mounts dirty already.
    if (previous !== undefined && previous !== signature) markDirty(id as AnyNodeId)
  }

  // Forget connections that are gone, so the map cannot grow without bound
  // over a long session.
  for (const id of signatures.keys()) {
    if (!live.has(id)) signatures.delete(id)
  }
}
