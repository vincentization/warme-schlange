import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { planWall } from '../calc'
import type { Circuit, WallInput, Warning } from '../calc'
import { CIRCUIT_KIND, type HeatingCircuitNode } from './schema'
import { toLayoutParams, toThermalParams, toWallInput } from './wall-adapter'

export type ResolvedCircuit = {
  circuit: Circuit
  wallInput: WallInput
  /** Warnings about the wall as a whole — spacing, unheated faces. */
  wallWarnings: Warning[]
}

/**
 * Lay out one circuit node against its parent wall.
 *
 * A wall is one circuit, so the node needs nothing but its settings: the planner
 * is asked for the wall and hands back its circuit. Nothing about the pipe route
 * is persisted, so it can never go stale — and nothing about *which part* of the
 * wall the node covers is either, so no setting can leave it pointing at a part
 * that is no longer there.
 *
 * Only the first circuit on a wall is laid. Plans from before one circuit per
 * wall can still carry several, and drawing each of them over the same face
 * would double every pipe; the others resolve to nothing, and the project
 * summary says so.
 *
 * Returns `null` when the node has no wall parent, the wall has no room left,
 * or another circuit already heats this wall.
 */
export function resolveCircuit(
  node: HeatingCircuitNode,
  resolve: (id: AnyNodeId) => AnyNode | undefined,
  childrenOf: (wall: WallNode) => AnyNode[],
): ResolvedCircuit | null {
  const parent = node.parentId ? resolve(node.parentId as AnyNodeId) : undefined
  if (!parent || parent.type !== 'wall') return null

  const wall = parent as unknown as WallNode
  const children = childrenOf(wall)
  const first = children.find((child) => (child.type as string) === CIRCUIT_KIND)
  if (first && (first.id as string) !== node.id) return null

  const wallInput = toWallInput(node, wall, children, resolve)
  const plan = planWall(wallInput, toLayoutParams(node), toThermalParams(node))
  const circuit = plan.circuits[0]
  return circuit ? { circuit, wallInput, wallWarnings: plan.warnings } : null
}
