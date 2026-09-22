'use client'

import { type AnyNode, type AnyNodeId, useScene } from '@pascal-app/core'
import { useEffect, useRef } from 'react'
import { FLOOR_CIRCUIT_KIND, type FloorCircuitNode } from './schema'
import { findSlab, levelChildren, slabAnchor, slabSignature } from './slab-adapter'

/** What the floor system wants done to the scene. */
export type FloorChanges = {
  /** Circuits whose slab came back under a new id, pointed at it again. */
  update: Array<{ id: string; data: Partial<FloorCircuitNode> }>
  /** Circuits whose room changed shape without a write to them. */
  dirty: string[]
  signatures: Map<string, string>
}

/**
 * One pass of the system, without touching the store.
 *
 * Two things are kept in step. A circuit whose `slabId` no longer resolves but
 * whose anchor finds a slab — the host re-made the room's slab under a new id —
 * is pointed at the new one, and its anchor moved into it. And a circuit whose
 * room changed — the slab, a wall around it, a floor zone — is marked dirty:
 * the circuit is a child of the level, and the host's dirty cascade does not
 * know it depends on any of those.
 */
export function syncFloorCircuits(
  nodes: Record<AnyNodeId, AnyNode>,
  previous: Map<string, string>,
): FloorChanges {
  const resolve = (id: AnyNodeId) => nodes[id]
  const update: FloorChanges['update'] = []
  const dirty: string[] = []
  const signatures = new Map<string, string>()

  for (const node of Object.values(nodes)) {
    if ((node.type as string) !== FLOOR_CIRCUIT_KIND) continue
    const circuit = node as unknown as FloorCircuitNode
    const slab = findSlab(circuit, resolve)
    if (!slab) continue

    if (slab.id !== circuit.slabId) {
      update.push({ id: circuit.id, data: { slabId: slab.id, anchor: slabAnchor(slab) } })
    }

    const signature = slabSignature(slab, levelChildren(resolve, circuit.parentId))
    signatures.set(circuit.id, signature)
    const before = previous.get(circuit.id)
    // First sighting is not a change — the node mounts dirty already.
    if (before !== undefined && before !== signature) dirty.push(circuit.id)
  }

  return { update, dirty, signatures }
}

/** Keeps every floor circuit on its slab and its pipe in step with the room. */
export default function FloorCircuitSystem() {
  const signatures = useRef(new Map<string, string>())
  const seen = useRef<Record<AnyNodeId, AnyNode> | null>(null)

  useEffect(() => {
    const evaluate = (nodes: Record<AnyNodeId, AnyNode>) => {
      if (nodes === seen.current) return
      seen.current = nodes
      const scene = useScene.getState()

      const changes = syncFloorCircuits(nodes, signatures.current)
      signatures.current = changes.signatures

      // A read-only scene is someone else's: redraw, but write nothing.
      if (changes.update.length > 0 && !scene.readOnly) {
        scene.updateNodes(
          changes.update.map(({ id, data }) => ({
            id: id as AnyNodeId,
            data: data as Partial<AnyNode>,
          })),
        )
      }
      for (const id of changes.dirty) scene.markDirty(id as AnyNodeId)
    }

    evaluate(useScene.getState().nodes)
    return useScene.subscribe((state) => evaluate(state.nodes))
  }, [])

  return null
}
