import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { DEFAULT_PROJECT, planProject, planWall } from '../calc'
import type { Circuit, ProjectPlan, Warning } from '../calc'
import { resolveCircuit } from './resolve'
import { CIRCUIT_KIND, type HeatingCircuitNode, MANIFOLD_KIND, type ManifoldNode } from './schema'
import { toLayoutParams, toThermalParams, toWallInput } from './wall-adapter'

/** One row of the panel's table. */
export type CircuitRow = {
  nodeId: string
  wallId: string
  wallName: string
  index: number
  color: string
  area: number
  pipeLength: number
  power: number
  specificOutput: number
  surfaceTemp: number
  warnings: Warning[]
}

export type ProjectSummary = {
  rows: CircuitRow[]
  plan: ProjectPlan
  wasteFactor: number
  manifold: ManifoldNode | null
}

const childrenOf = (nodes: Record<AnyNodeId, AnyNode>) => (wall: WallNode) =>
  (wall.children ?? [])
    .map((id) => nodes[id as AnyNodeId])
    .filter((child): child is AnyNode => child !== undefined)

/** The single manifold node, if the project has one. */
export function findManifold(nodes: Record<AnyNodeId, AnyNode>): ManifoldNode | null {
  for (const node of Object.values(nodes)) {
    if ((node.type as string) === MANIFOLD_KIND) return node as unknown as ManifoldNode
  }
  return null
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

  const rows: CircuitRow[] = []
  const byWall = new Map<string, { wall: WallNode; circuits: Circuit[]; warnings: Warning[] }>()

  for (const node of circuitNodes) {
    const resolved = resolveCircuit(node, resolve, children)
    if (!resolved) continue

    const wall = nodes[node.parentId as AnyNodeId] as unknown as WallNode
    const { circuit, wallInput } = resolved

    rows.push({
      nodeId: node.id,
      wallId: wall.id,
      wallName: wallInput.name,
      index: node.stripIndex + 1,
      color: node.color,
      area: circuit.area,
      pipeLength: circuit.pipeLength,
      power: circuit.power,
      specificOutput: circuit.heat.specificOutput,
      surfaceTemp: circuit.heat.surfaceTemp,
      warnings: circuit.warnings,
    })

    const entry = byWall.get(wall.id)
    if (entry) {
      entry.circuits.push(circuit)
    } else {
      // Wall-level warnings (spacing) come from a full plan of the wall; take
      // them once, from the first circuit that names this wall.
      const full = planWall(wallInput, toLayoutParams(node), toThermalParams(node))
      byWall.set(wall.id, { wall, circuits: [circuit], warnings: full.warnings })
    }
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

  rows.sort((a, b) => a.wallName.localeCompare(b.wallName) || a.index - b.index)

  return {
    rows,
    plan: planProject(wallPlans, { wasteFactor }),
    wasteFactor,
    manifold,
  }
}

/**
 * How many circuits a wall needs, given a circuit's settings — the automatic
 * split, used when the panel first lays circuits onto a wall.
 */
export function requiredCircuitCount(
  template: HeatingCircuitNode,
  wall: WallNode,
  nodes: Record<AnyNodeId, AnyNode>,
): number {
  const wallInput = toWallInput(template, wall, childrenOf(nodes)(wall), (id) => nodes[id])
  const plan = planWall(
    wallInput,
    { ...toLayoutParams(template), stripCount: null },
    toThermalParams(template),
  )
  return Math.max(plan.circuits.length, 0)
}

/** Warnings across the whole project, de-duplicated by message. */
export function projectWarnings(summary: ProjectSummary): Warning[] {
  const seen = new Map<string, Warning>()
  for (const wall of summary.plan.walls) {
    for (const warning of wall.warnings) seen.set(warning.message, warning)
  }
  for (const row of summary.rows) {
    for (const warning of row.warnings) seen.set(warning.message, warning)
  }
  return [...seen.values()]
}
