import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { planWall } from '../calc'
import type { Circuit, WallInput } from '../calc'
import type { HeatingCircuitNode } from './schema'
import { toLayoutParams, toThermalParams, toWallInput } from './wall-adapter'

export type ResolvedCircuit = {
  circuit: Circuit
  wallInput: WallInput
}

/**
 * Lay out one circuit node against its parent wall.
 *
 * The node stores which strip it is (`stripIndex` of `stripCount`), so the
 * planner is asked for the whole wall's split and this node takes its own slice
 * out of the result. That keeps every circuit derivable from the wall alone —
 * nothing about the pipe route is persisted, so it can never go stale.
 *
 * Returns `null` when the node has no wall parent or the wall has no room left.
 */
export function resolveCircuit(
  node: HeatingCircuitNode,
  resolve: (id: AnyNodeId) => AnyNode | undefined,
  childrenOf: (wall: WallNode) => AnyNode[],
): ResolvedCircuit | null {
  const parent = node.parentId ? resolve(node.parentId as AnyNodeId) : undefined
  if (!parent || parent.type !== 'wall') return null

  const wall = parent as unknown as WallNode
  const wallInput = toWallInput(node, wall, childrenOf(wall), resolve)
  const plan = planWall(wallInput, toLayoutParams(node), toThermalParams(node))

  // `planWall` drops strips that came out empty, so match on the strip this
  // node owns rather than trusting positions in the array.
  const circuit = plan.circuits[node.stripIndex]
  return circuit ? { circuit, wallInput } : null
}
