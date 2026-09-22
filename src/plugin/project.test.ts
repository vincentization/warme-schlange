import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import { projectWarnings, summarizeProject } from './project'
import { ConnectionNode, HeatingCircuitNode, ManifoldNode } from './schema'

/** A level, a wall on it, one circuit, and optionally the manifold on the
 * far end of that same wall. */
function nodesOf({ manifold = true, twice = false }: { manifold?: boolean; twice?: boolean } = {}) {
  const level = {
    id: 'level_0',
    type: 'level',
    object: 'node',
    parentId: null,
    children: ['wall_1'],
    level: 0,
  } as unknown as AnyNode

  const wall = {
    id: 'wall_1',
    type: 'wall',
    object: 'node',
    parentId: 'level_0',
    visible: true,
    metadata: {},
    children: twice ? ['heatingcircuit_1', 'heatingcircuit_2'] : ['heatingcircuit_1'],
    start: [0, 0],
    end: [5, 0],
    height: 2.5,
    thickness: 0.2,
    frontSide: 'unknown',
    backSide: 'unknown',
  } as unknown as WallNode

  const circuit = HeatingCircuitNode.parse({ id: 'heatingcircuit_1', parentId: 'wall_1' })
  const nodes: Record<string, AnyNode> = {
    level_0: level,
    wall_1: wall as unknown as AnyNode,
    [circuit.id]: circuit as unknown as AnyNode,
  }

  if (twice) {
    const extra = HeatingCircuitNode.parse({ id: 'heatingcircuit_2', parentId: 'wall_1' })
    nodes[extra.id] = extra as unknown as AnyNode
  }

  if (manifold) {
    // Hung on the wall itself, as a manifold always is — at the far end from
    // where the circuit's meander starts.
    const bar = ManifoldNode.parse({
      id: 'heatingmanifold_1',
      parentId: 'wall_1',
      position: [4.5, 0.8, 0.16],
    })
    const connection = ConnectionNode.parse({
      id: 'heatingconnection_1',
      parentId: 'level_0',
      circuitId: circuit.id,
      manifoldId: bar.id,
    })
    nodes[bar.id] = bar as unknown as AnyNode
    nodes[connection.id] = connection as unknown as AnyNode
  }

  return nodes as Record<AnyNodeId, AnyNode>
}

describe('summarizeProject', () => {
  test('each row carries the measured run to the manifold', () => {
    const summary = summarizeProject(nodesOf())
    const row = summary.rows[0]

    expect(row).toBeDefined()
    // Two runs across most of a 5 m wall.
    expect(row?.connectionLength).toBeGreaterThan(2)
  })

  test('the order quantity is laid pipe plus connections plus waste', () => {
    const summary = summarizeProject(nodesOf())

    expect(summary.connectionLength).toBeCloseTo(
      summary.rows.reduce((sum, row) => sum + row.connectionLength, 0),
      9,
    )
    expect(summary.totalPipeLength).toBeCloseTo(
      (summary.plan.pipeLength + summary.connectionLength) * (1 + summary.wasteFactor),
      9,
    )
    expect(summary.totalPipeLength).toBeGreaterThan(summary.plan.pipeLengthWithWaste)
  })

  test('a wall still carrying several circuits counts one, and says so', () => {
    // A plan from before one circuit per wall. The second node lays nothing,
    // so it must not show up in the table or the totals — but it must not
    // vanish without a word either.
    const single = summarizeProject(nodesOf())
    expect(projectWarnings(single).map((w) => w.code)).not.toContain('several-circuits-on-wall')

    const twice = summarizeProject(nodesOf({ twice: true }))
    expect(twice.rows).toHaveLength(1)
    expect(twice.plan.circuitCount).toBe(1)
    expect(twice.plan.pipeLength).toBeCloseTo(single.plan.pipeLength, 9)
    expect(projectWarnings(twice).map((w) => w.code)).toContain('several-circuits-on-wall')
  })

  test('without a manifold nothing is connected and the total is the laid pipe', () => {
    const summary = summarizeProject(nodesOf({ manifold: false }))

    expect(summary.connectionLength).toBe(0)
    expect(summary.rows[0]?.connectionLength).toBe(0)
    expect(summary.totalPipeLength).toBeCloseTo(summary.plan.pipeLengthWithWaste, 9)
  })

  test('a circuit fed from one that is gone is connected to the manifold, and says so', () => {
    const nodes = nodesOf() as Record<string, AnyNode>
    nodes.heatingcircuit_1 = {
      ...(nodes.heatingcircuit_1 as AnyNode),
      feedFrom: 'heatingcircuit_gone',
    } as unknown as AnyNode
    const summary = summarizeProject(nodes as Record<AnyNodeId, AnyNode>)

    expect(summary.rows[0]?.fedBy).toBeNull()
    expect(projectWarnings(summary).map((w) => w.code)).toContain('feed-missing')
  })

  test('the run follows the wall when there is one to follow', () => {
    const summary = summarizeProject(nodesOf())
    expect(projectWarnings(summary).map((w) => w.code)).not.toContain('connection-off-walls')
  })

  test('a connection with no wall to run along is drawn straight, and says so', () => {
    const nodes = nodesOf() as Record<string, AnyNode>
    // A level that lists none of its walls leaves nothing to route on.
    nodes.level_0 = { ...(nodes.level_0 as AnyNode), children: [] } as unknown as AnyNode
    const summary = summarizeProject(nodes as Record<AnyNodeId, AnyNode>)
    expect(projectWarnings(summary).map((w) => w.code)).toContain('connection-off-walls')
  })
})
