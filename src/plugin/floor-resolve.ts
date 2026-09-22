import type { AnyNode, AnyNodeId, SlabNode } from '@pascal-app/core'
import { type FloorCircuit, planRoom, type RoomInput, type Warning } from '../calc'
import { FLOOR_CIRCUIT_KIND, type FloorCircuitNode } from './schema'
import {
  findSlab,
  levelChildren,
  slabSignature,
  slabTop,
  toFloorLayoutParams,
  toFloorThermalParams,
  toRoomInput,
} from './slab-adapter'

export type ResolvedFloorCircuit = {
  circuit: FloorCircuit
  room: RoomInput
  slab: SlabNode
  /** Height of the floor the pipe lies on, m above the level. */
  elevation: number
  /** Warnings about the room as a whole — spacing, unheated parts. */
  roomWarnings: Warning[]
  /** The room's usable area, m². */
  usableArea: number
}

/** How many laid circuits are kept. A plan rarely has more floor circuits than this. */
const CACHE_SIZE = 64

const cache = new Map<string, ResolvedFloorCircuit | null>()

/** The node's fields that change the pipe — its colour and name do not. */
const layoutKey = (node: FloorCircuitNode): string =>
  JSON.stringify([
    node.edgeMargin,
    node.spacing,
    node.pattern,
    node.runAngle,
    node.connectionCorner,
    node.maxCircuitLength,
    node.connectionLength,
    node.exposure,
    node.flowTemp,
    node.returnTemp,
    node.roomTemp,
    node.pipeOuterDiameter,
    node.pipeInnerDiameter,
    node.pipeConductivity,
    node.coverThickness,
    node.plasterConductivity,
    node.surfaceCoefficient,
    node.backResistance,
    node.backAmbientTemp,
  ])

/**
 * The floor circuits on the level that heat `slab`, in the level's child order
 * — the first of them is the one that is laid.
 */
export function floorCircuitsOnSlab(
  slab: SlabNode,
  siblings: AnyNode[],
  resolve: (id: AnyNodeId) => AnyNode | undefined,
): FloorCircuitNode[] {
  return siblings
    .filter((child) => (child.type as string) === FLOOR_CIRCUIT_KIND)
    .map((child) => child as unknown as FloorCircuitNode)
    .filter((circuit) => findSlab(circuit, resolve)?.id === slab.id)
}

/**
 * Lay out one floor circuit node against its slab — the floor's `resolveCircuit`.
 *
 * Nothing about the pipe is stored, only how it is to be laid; the route is
 * worked out from the slab, the walls and the floor zones every time.
 *
 * A slab is one circuit, laid over the whole room and never split, however
 * long it gets. Plans from before that rule can carry several nodes on one
 * slab, one per part; only the first is laid, over the whole room, and the
 * others resolve to nothing so no pipe lies twice — the project summary says so.
 *
 * `null` when the node is not on a level, its slab cannot be found, the room
 * has nothing to lay, or another circuit already heats this slab.
 */
export function resolveFloorCircuit(
  node: FloorCircuitNode,
  resolve: (id: AnyNodeId) => AnyNode | undefined,
): ResolvedFloorCircuit | null {
  const slab = findSlab(node, resolve)
  if (!slab || slab.polygon.length < 3) return null

  const siblings = levelChildren(resolve, node.parentId)
  const first = floorCircuitsOnSlab(slab, siblings, resolve)[0]
  if (first && first.id !== node.id) return null
  // The geometry, the connection pipes and the panel all ask for the same
  // circuit on every change, and laying a room is the expensive part.
  const key = `${layoutKey(node)}@${slabSignature(slab, siblings)}`
  if (cache.has(key)) {
    const hit = cache.get(key) ?? null
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const resolved = layFloorCircuit(node, slab, siblings)
  if (cache.size >= CACHE_SIZE) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, resolved)
  return resolved
}

function layFloorCircuit(
  node: FloorCircuitNode,
  slab: SlabNode,
  siblings: AnyNode[],
): ResolvedFloorCircuit | null {
  const room = toRoomInput(node, slab, siblings)
  const plan = planRoom(room, toFloorLayoutParams(node), toFloorThermalParams(node))
  const circuit = plan.circuits[0]
  if (!circuit) return null

  return {
    circuit,
    room,
    slab,
    elevation: slabTop(slab),
    roomWarnings: plan.warnings,
    usableArea: plan.usableArea,
  }
}
