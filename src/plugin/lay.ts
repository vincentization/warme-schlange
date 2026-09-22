import { type AnyNode, type AnyNodeId, type SlabNode, useScene, type WallNode } from '@pascal-app/core'
import { circuitFace, type WallFace } from './facing'
import { floorCircuitsOnSlab } from './floor-resolve'
import { findCircuits, findFloorCircuits } from './project'
import { colorForIndex, FloorCircuitNode, HeatingCircuitNode } from './schema'
import { levelChildren, slabAnchor } from './slab-adapter'

/**
 * Putting a circuit down — the write both placement tools make.
 *
 * Apart from the scene write these are plain functions over the node map, so
 * the rule "a wall is one circuit, a slab is one circuit" is stated once and
 * the tools stay what they are: a click turned into a host and a face.
 */

/**
 * How many things are heated so far — walls with a circuit, and floor circuits
 * — which is where the next colour is taken from.
 */
export function hostCount(nodes: Record<AnyNodeId, AnyNode>): number {
  const walls = new Set(findCircuits(nodes).map((circuit) => circuit.parentId))
  return walls.size + findFloorCircuits(nodes).length
}

/** The circuits already on `wall`. */
export function circuitsOnWall(
  wall: Pick<WallNode, 'id'>,
  nodes: Record<AnyNodeId, AnyNode>,
): HeatingCircuitNode[] {
  return findCircuits(nodes).filter((circuit) => circuit.parentId === wall.id)
}

/** The floor circuits that heat `slab`, the laid one first — see `resolveFloorCircuit`. */
export function circuitsOnSlab(
  slab: SlabNode,
  nodes: Record<AnyNodeId, AnyNode>,
): FloorCircuitNode[] {
  const resolve = (id: AnyNodeId) => nodes[id]
  return floorCircuitsOnSlab(slab, levelChildren(resolve, slab.parentId), resolve)
}

/**
 * Put a circuit on a wall — the click the wall tool turns into a node.
 *
 * Settings come from the most recently laid circuit in the project, so a second
 * wall starts out the way the first one was tuned; the colour is the next one
 * along, one per wall. `face` is the wall face that was clicked; without one —
 * a hit on the top or an edge — the circuit goes on the face that looks into
 * the room, and where that does not decide it, towards the camera (`facing`).
 *
 * `null` when the wall already carries a circuit: a wall is one circuit, and
 * the second click on it should not quietly make a second one.
 */
export function layCircuit(
  wall: WallNode,
  nodes: Record<AnyNodeId, AnyNode>,
  face?: WallFace,
): AnyNodeId | null {
  if (circuitsOnWall(wall, nodes).length > 0) return null
  const circuits = findCircuits(nodes)
  const template =
    circuits[circuits.length - 1] ?? (HeatingCircuitNode.parse({}) as HeatingCircuitNode)
  const node = HeatingCircuitNode.parse({
    ...template,
    id: undefined,
    parentId: wall.id,
    side: face ?? circuitFace(wall, nodes),
    color: colorForIndex(hostCount(nodes)),
  })
  useScene.getState().createNode(node as unknown as AnyNode, wall.id as AnyNodeId)
  return node.id as AnyNodeId
}

/**
 * Lay the floor of a room as its one circuit, over the whole room — the click
 * the floor tool turns into a node.
 *
 * Settings come from the most recently laid floor circuit in the project, so a
 * second room starts out the way the first one was tuned; the colour is the
 * next one along. `null` when the slab is not on a level or is already heated.
 */
export function layFloorCircuit(
  slab: SlabNode,
  nodes: Record<AnyNodeId, AnyNode>,
): AnyNodeId | null {
  if (!slab.parentId) return null
  if (circuitsOnSlab(slab, nodes).length > 0) return null
  const everyFloor = findFloorCircuits(nodes)
  const template =
    everyFloor[everyFloor.length - 1] ?? (FloorCircuitNode.parse({}) as FloorCircuitNode)
  const node = FloorCircuitNode.parse({
    ...template,
    id: undefined,
    parentId: slab.parentId,
    slabId: slab.id,
    anchor: slabAnchor(slab),
    color: colorForIndex(hostCount(nodes)),
  })
  useScene.getState().createNode(node as unknown as AnyNode, slab.parentId as AnyNodeId)
  return node.id as AnyNodeId
}
