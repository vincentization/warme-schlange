import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { DEFAULT_PROJECT, planProject } from '../calc'
import type { Circuit, ProjectPlan, RoomPlan, Warning } from '../calc'
import { resolveConnection } from './connection'
import { feedCircuits, resolveFeeds } from './feed'
import { floorCircuitsOnSlab, resolveFloorCircuit } from './floor-resolve'
import { resolveCircuit } from './resolve'
import { levelChildren } from './slab-adapter'
import {
  CIRCUIT_KIND,
  CONNECTION_KIND,
  type ConnectionNode,
  FLOOR_CIRCUIT_KIND,
  type FloorCircuitNode,
  type HeatingCircuitNode,
  MANIFOLD_KIND,
  type ManifoldNode,
} from './schema'

/**
 * More than one circuit node on a wall.
 *
 * A wall is one circuit, and only the first node on it is laid — see
 * `resolveCircuit`. Plans from before that rule can still carry a node per strip,
 * and the extra ones would otherwise just vanish from the table without a word.
 */
const severalCircuits = (wallName: string, nodes: number): Warning[] =>
  nodes <= 1
    ? []
    : [
        {
          code: 'several-circuits-on-wall',
          message:
            `${wallName}: ${nodes} Heizkreise angelegt, verlegt wird einer je Wand — ` +
            'im Panel „Zusammenfassen" drücken.',
        },
      ]

/**
 * More than one circuit node on a slab — as `severalCircuits`, for plans from
 * when a room was split into a node per part.
 */
const severalFloorCircuits = (roomName: string, nodes: number): Warning[] =>
  nodes <= 1
    ? []
    : [
        {
          code: 'several-circuits-on-slab',
          message:
            `${roomName}: ${nodes} Fußbodenkreise angelegt, verlegt wird einer je Boden — ` +
            'im Panel „Zusammenfassen" drücken, oder den Boden in mehrere Slabs teilen.',
        },
      ]

/** One row of the panel's table. */
export type CircuitRow = {
  nodeId: string
  /** Wall circuit or floor circuit. */
  kind: 'wall' | 'floor'
  /** The wall, or the slab, the circuit heats. */
  hostId: string
  /** The wall's name, or the room's. */
  hostName: string
  color: string
  area: number
  pipeLength: number
  power: number
  specificOutput: number
  surfaceTemp: number
  /** Its connection runs — Vorlauf in, and Rücklauf out at the end of a series — m. */
  connectionLength: number
  /** The wall of the circuit feeding this one in a series; `null` off the manifold. */
  fedBy: string | null
  warnings: Warning[]
}

export type ProjectSummary = {
  rows: CircuitRow[]
  plan: ProjectPlan
  wasteFactor: number
  manifold: ManifoldNode | null
  /** Every connection run in the project, m. */
  connectionLength: number
  /** How circuits are fed and connections laid, where that needs saying. */
  feedWarnings: Warning[]
  /** Laid pipe plus connections plus the waste allowance, m — what to order. */
  totalPipeLength: number
}

const childrenOf = (nodes: Record<AnyNodeId, AnyNode>) => (wall: WallNode) =>
  (wall.children ?? [])
    .map((id) => nodes[id as AnyNodeId])
    .filter((child): child is AnyNode => child !== undefined)

/**
 * The manifold node, if the project has one. One per project: every chain of
 * circuits starts and ends there.
 */
export function findManifold(nodes: Record<AnyNodeId, AnyNode>): ManifoldNode | null {
  for (const node of Object.values(nodes)) {
    if ((node.type as string) === MANIFOLD_KIND) return node as unknown as ManifoldNode
  }
  return null
}

/** Every connection pipe in the scene. */
export function findConnections(nodes: Record<AnyNodeId, AnyNode>): ConnectionNode[] {
  return Object.values(nodes).filter(
    (node) => (node.type as string) === CONNECTION_KIND,
  ) as unknown as ConnectionNode[]
}

/** Every floor circuit node in the scene. */
export function findFloorCircuits(nodes: Record<AnyNodeId, AnyNode>): FloorCircuitNode[] {
  return Object.values(nodes).filter(
    (node) => (node.type as string) === FLOOR_CIRCUIT_KIND,
  ) as unknown as FloorCircuitNode[]
}

/** Every circuit node in the scene. */
export function findCircuits(nodes: Record<AnyNodeId, AnyNode>): HeatingCircuitNode[] {
  return Object.values(nodes).filter(
    (node) => (node.type as string) === CIRCUIT_KIND,
  ) as unknown as HeatingCircuitNode[]
}

/**
 * Lay out every circuit in the scene and roll it up into the project totals.
 *
 * Circuits are grouped back onto their walls so the roll-up counts each wall's
 * plan once — the table is per circuit, but the pipe total and the waste
 * allowance are per project.
 */
export function summarizeProject(nodes: Record<AnyNodeId, AnyNode>): ProjectSummary {
  const resolve = (id: AnyNodeId) => nodes[id]
  const children = childrenOf(nodes)
  const circuitNodes = findCircuits(nodes)

  const feeds = feedCircuits(nodes)
  const labels = new Map(feeds.map((feed) => [feed.id, feed.label]))
  const topology = resolveFeeds(
    feeds,
    Object.values(nodes)
      .filter((node) => (node.type as string) === MANIFOLD_KIND)
      .map((node) => node.id as string),
  )
  const feedWarnings: Warning[] = [...topology.warnings]

  // Routed length per circuit, taken from the connection pipes themselves so
  // the table and the drawing can never disagree.
  const connectionByCircuit = new Map<string, number>()
  for (const connection of findConnections(nodes)) {
    const routed = resolveConnection(connection, resolve, children)
    if (!routed) continue
    connectionByCircuit.set(connection.circuitId, routed.length)
    if (routed.offWalls) {
      const label = labels.get(connection.circuitId) ?? connection.circuitId
      feedWarnings.push({
        code: 'connection-off-walls',
        message: `${label}: kein Weg an den Wänden entlang zum Anschluss — Anbindung gerade gezogen.`,
      })
    }
  }

  const fedBy = (id: string): string | null => {
    const chain = topology.chains.get(id) ?? []
    const before = chain[chain.length - 2]
    return before === undefined ? null : (labels.get(before) ?? before)
  }

  const rows: CircuitRow[] = []
  const byWall = new Map<string, { wall: WallNode; circuits: Circuit[]; warnings: Warning[] }>()

  for (const node of circuitNodes) {
    // A second node on an already counted wall is never laid — see
    // `resolveCircuit` — and must not be counted either.
    if (node.parentId && byWall.has(node.parentId)) continue
    const resolved = resolveCircuit(node, resolve, children)
    if (!resolved) continue

    const wall = nodes[node.parentId as AnyNodeId] as unknown as WallNode
    const { circuit, wallInput, wallWarnings } = resolved

    rows.push({
      nodeId: node.id,
      kind: 'wall',
      hostId: wall.id,
      hostName: wallInput.name,
      color: node.color,
      area: circuit.area,
      pipeLength: circuit.pipeLength,
      power: circuit.power,
      specificOutput: circuit.heat.specificOutput,
      surfaceTemp: circuit.heat.surfaceTemp,
      connectionLength: connectionByCircuit.get(node.id) ?? 0,
      fedBy: fedBy(node.id),
      warnings: circuit.warnings,
    })

    // One circuit resolves per wall, so this is the wall's only entry.
    const nodesOnWall = circuitNodes.filter((c) => c.parentId === wall.id).length
    byWall.set(wall.id, {
      wall,
      circuits: [circuit],
      warnings: [...wallWarnings, ...severalCircuits(wallInput.name, nodesOnWall)],
    })
  }

  // Floor circuits: one per slab, one row and one room plan each. A second
  // node on a slab is never laid — see `resolveFloorCircuit`.
  const roomPlans: RoomPlan[] = []
  for (const node of findFloorCircuits(nodes)) {
    const resolved = resolveFloorCircuit(node, resolve)
    if (!resolved) continue
    const { circuit, room, roomWarnings } = resolved
    const nodesOnSlab = floorCircuitsOnSlab(
      resolved.slab,
      levelChildren(resolve, node.parentId),
      resolve,
    ).length
    const label = labels.get(node.id) ?? room.name
    rows.push({
      nodeId: node.id,
      kind: 'floor',
      hostId: resolved.slab.id,
      hostName: label,
      color: node.color,
      area: circuit.area,
      pipeLength: circuit.pipeLength,
      power: circuit.power,
      specificOutput: circuit.heat.specificOutput,
      surfaceTemp: circuit.heat.surfaceTemp,
      connectionLength: connectionByCircuit.get(node.id) ?? 0,
      fedBy: fedBy(node.id),
      warnings: circuit.warnings,
    })
    roomPlans.push({
      room,
      usableArea: resolved.usableArea,
      circuits: [circuit],
      pipeLength: circuit.pipeLength,
      power: circuit.power,
      warnings: [...roomWarnings, ...severalFloorCircuits(room.name, nodesOnSlab)],
    })
  }

  const manifold = findManifold(nodes)
  const wasteFactor = manifold?.wasteFactor ?? DEFAULT_PROJECT.wasteFactor

  const wallPlans = [...byWall.values()].map((entry) => ({
    wall: {
      id: entry.wall.id,
      name: entry.wall.name ?? entry.wall.id,
      length: 0,
      height: 0,
      openings: [],
      blocked: [],
      external: false,
    },
    usableArea: entry.circuits.reduce((sum, c) => sum + c.area, 0),
    circuits: entry.circuits,
    pipeLength: entry.circuits.reduce((sum, c) => sum + c.pipeLength, 0),
    power: entry.circuits.reduce((sum, c) => sum + c.power, 0),
    warnings: entry.warnings,
  }))

  // Walls first, then floors, each by name.
  const kindOrder = (row: CircuitRow) => (row.kind === 'wall' ? 0 : 1)
  rows.sort((a, b) => kindOrder(a) - kindOrder(b) || a.hostName.localeCompare(b.hostName))

  const plan = planProject(wallPlans, { wasteFactor }, roomPlans)
  // Connection runs are measured, not estimated, so they are added to the net
  // length before the waste allowance rather than folded into a circuit. The
  // per-circuit `connectionLength` field stays what it was: a manual extra on
  // top, zero unless the user typed one in.
  const connectionLength = rows.reduce((sum, row) => sum + row.connectionLength, 0)

  return {
    rows,
    plan,
    wasteFactor,
    manifold,
    connectionLength,
    feedWarnings,
    totalPipeLength: (plan.pipeLength + connectionLength) * (1 + wasteFactor),
  }
}

/** Warnings across the whole project, de-duplicated by message. */
export function projectWarnings(summary: ProjectSummary): Warning[] {
  const seen = new Map<string, Warning>()
  for (const host of [...summary.plan.walls, ...summary.plan.rooms]) {
    for (const warning of host.warnings) seen.set(warning.message, warning)
  }
  for (const row of summary.rows) {
    for (const warning of row.warnings) seen.set(warning.message, warning)
  }
  for (const warning of summary.feedWarnings) seen.set(warning.message, warning)
  return [...seen.values()]
}
