import type { AnyNode, AnyNodeId } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import { pointInPolygon } from '../calc'
import { floorExitPoint, resolveConnection } from './connection'
import { syncConnections } from './connection-system'
import { feedCircuits } from './feed'
import { syncFloorCircuits } from './floor-system'
import { resolveFloorCircuit } from './floor-resolve'
import { projectWarnings, summarizeProject } from './project'
import { ConnectionNode, FloorCircuitNode, FloorKeepOutNode, ManifoldNode } from './schema'
import { findSlab, floorKeepOutPolygon, slabAnchor, toRoomInput } from './slab-adapter'

type Nodes = Record<string, AnyNode>

const wall = (id: string, start: [number, number], end: [number, number]) =>
  ({
    id,
    type: 'wall',
    object: 'node',
    parentId: 'level_0',
    visible: true,
    metadata: {},
    children: [],
    start,
    end,
    height: 2.5,
    thickness: 0.2,
    frontSide: 'unknown',
    backSide: 'unknown',
  }) as unknown as AnyNode

/**
 * One 5 × 4 m room on one level: four walls on their centrelines, the slab
 * drawn to them, and a floor circuit on the slab. Optionally the manifold on
 * the south wall, and a floor zone in the north-east corner.
 */
function room({
  manifold = true,
  zone = false,
  circuit: over = {},
}: { manifold?: boolean; zone?: boolean; circuit?: Record<string, unknown> } = {}) {
  const walls = [
    wall('wall_s', [0, 0], [5, 0]),
    wall('wall_e', [5, 0], [5, 4]),
    wall('wall_n', [5, 4], [0, 4]),
    wall('wall_w', [0, 4], [0, 0]),
  ]
  const slab = {
    id: 'slab_1',
    type: 'slab',
    object: 'node',
    parentId: 'level_0',
    visible: true,
    metadata: {},
    name: 'Wohnen',
    polygon: [
      [0, 0],
      [5, 0],
      [5, 4],
      [0, 4],
    ],
    holes: [],
    holeMetadata: [],
    elevation: 0.05,
    autoFromWalls: false,
  } as unknown as AnyNode

  const circuit = FloorCircuitNode.parse({
    id: 'floorcircuit_1',
    parentId: 'level_0',
    slabId: 'slab_1',
    anchor: [2.5, 2],
    ...over,
  })

  const nodes: Nodes = { slab_1: slab, [circuit.id]: circuit as unknown as AnyNode }
  for (const w of walls) nodes[w.id] = w
  const children: string[] = [...walls.map((w) => w.id), 'slab_1', circuit.id]

  if (zone) {
    const z = FloorKeepOutNode.parse({
      id: 'floorkeepout_1',
      parentId: 'level_0',
      position: [4.2, 0, 3.4],
      width: 1.2,
      depth: 0.8,
    })
    nodes[z.id] = z as unknown as AnyNode
    children.push(z.id)
  }

  if (manifold) {
    const bar = ManifoldNode.parse({
      id: 'heatingmanifold_1',
      parentId: 'wall_s',
      // On the outside of the south wall, far from the room's corner.
      position: [4, 0.8, -0.16],
      rotation: [0, Math.PI, 0],
      side: 'back',
    })
    nodes[bar.id] = bar as unknown as AnyNode
    ;(nodes.wall_s as unknown as { children: string[] }).children = [bar.id]
  }

  nodes.level_0 = {
    id: 'level_0',
    type: 'level',
    object: 'node',
    parentId: null,
    children,
    level: 0,
  } as unknown as AnyNode

  return nodes
}

const resolver = (nodes: Nodes) => (id: AnyNodeId) => nodes[id]

describe('slab adapter', () => {
  test('cuts the walls out, so the margin is kept from their faces', () => {
    const nodes = room({ manifold: false })
    const slab = findSlab(nodes.floorcircuit_1 as unknown as FloorCircuitNode, resolver(nodes))
    expect(slab?.id).toBe('slab_1')
    const input = toRoomInput(
      nodes.floorcircuit_1 as unknown as FloorCircuitNode,
      slab as never,
      Object.values(nodes),
    )
    expect(input.name).toBe('Wohnen')
    expect(input.blocked).toHaveLength(4)

    const resolved = resolveFloorCircuit(
      nodes.floorcircuit_1 as unknown as FloorCircuitNode,
      resolver(nodes),
    )
    // Wall faces at 0.1 in, then the 0.1 margin: 4.6 × 3.6 m of floor.
    expect(resolved?.usableArea).toBeCloseTo(4.6 * 3.6, 1)
    for (const p of resolved?.circuit.polyline ?? []) {
      expect(p.u).toBeGreaterThan(0.2 - 1e-6)
      expect(p.u).toBeLessThan(4.8 + 1e-6)
      expect(p.v).toBeGreaterThan(0.2 - 1e-6)
      expect(p.v).toBeLessThan(3.8 + 1e-6)
    }
    expect(resolved?.elevation).toBeCloseTo(0.05)
  })

  test('keeps the pipe out of a floor zone', () => {
    const nodes = room({ manifold: false, zone: true })
    const resolved = resolveFloorCircuit(
      nodes.floorcircuit_1 as unknown as FloorCircuitNode,
      resolver(nodes),
    )
    const zone = floorKeepOutPolygon(nodes.floorkeepout_1 as unknown as FloorKeepOutNode)
    expect(resolved).not.toBeNull()
    for (const p of resolved?.circuit.polyline ?? []) expect(pointInPolygon(p, zone)).toBe(false)
  })

  test('turns a zone the way the host turns it', () => {
    const zone = FloorKeepOutNode.parse({
      position: [0, 0, 0],
      rotation: [0, Math.PI / 2, 0],
      width: 2,
      depth: 0.5,
    })
    const polygon = floorKeepOutPolygon(zone)
    // A quarter turn about +y takes local +x to −z: the long side along z.
    const zs = polygon.map((p) => p.v)
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(2)
  })

  test('finds a slab that came back under a new id by its anchor', () => {
    const nodes = room({ manifold: false })
    const renamed = { ...(nodes.slab_1 as object), id: 'slab_2' } as unknown as AnyNode
    delete nodes.slab_1
    nodes.slab_2 = renamed
    const level = nodes.level_0 as unknown as { children: string[] }
    level.children = level.children.map((id) => (id === 'slab_1' ? 'slab_2' : id))

    const circuit = nodes.floorcircuit_1 as unknown as FloorCircuitNode
    expect(findSlab(circuit, resolver(nodes))?.id).toBe('slab_2')

    const changes = syncFloorCircuits(nodes as Record<AnyNodeId, AnyNode>, new Map())
    expect(changes.update).toEqual([
      { id: circuit.id, data: { slabId: 'slab_2', anchor: slabAnchor(renamed as never) } },
    ])
  })

  test('marks a circuit dirty when its room changes, not on first sight', () => {
    const nodes = room({ manifold: false })
    const first = syncFloorCircuits(nodes as Record<AnyNodeId, AnyNode>, new Map())
    expect(first.dirty).toEqual([])

    ;(nodes.wall_e as unknown as { start: number[]; end: number[] }).start = [5.5, 0]
    const second = syncFloorCircuits(nodes as Record<AnyNodeId, AnyNode>, first.signatures)
    expect(second.dirty).toEqual(['floorcircuit_1'])
  })
})

describe('floor circuit connections', () => {
  test('the way out of the corner meets the nearest wall that way', () => {
    const walls = [
      wall('wall_s', [0, 0], [5, 0]),
      wall('wall_w', [0, 4], [0, 0]),
    ] as never[]
    const at = floorExitPoint(walls, { x: 0.3, z: 1 }, { x: -1, z: 0 })
    expect(at?.wallId).toBe('wall_w')
    // wall_w runs from z = 4 down to z = 0: u is 3 at z = 1.
    expect(at?.u).toBeCloseTo(3)
    // It runs towards −z, so its front (+z local, a quarter turn on) faces +x — into the room.
    expect(at?.face).toBe('front')
  })

  test('are created for floor circuits and routed along the walls', () => {
    const nodes = room()
    const changes = syncConnections(nodes as Record<AnyNodeId, AnyNode>, new Map())
    expect(changes.create).toHaveLength(1)
    const connection = changes.create[0] as ConnectionNode
    expect(connection.circuitId).toBe('floorcircuit_1')
    expect(connection.parentId).toBe('level_0')

    const scene = { ...nodes, [connection.id]: connection as unknown as AnyNode }
    const routed = resolveConnection(connection, resolver(scene), () => [])
    expect(routed).not.toBeNull()
    expect(routed?.offWalls).toBe(false)
    // The run leaves the floor end, goes to a wall and along it.
    expect(routed?.legs.flow?.length).toBeGreaterThan(0)
    const flow = routed?.routes.flow ?? []
    expect(flow[0]?.y).toBeCloseTo(0.05 + 0.008 + 0.001)
  })

  test('take part in a series with the rest', () => {
    const nodes = room()
    expect(feedCircuits(nodes as Record<AnyNodeId, AnyNode>).map((c) => c.label)).toEqual(['Wohnen'])
  })
})

describe('project summary', () => {
  test('lists floor circuits and rolls them into the totals', () => {
    const nodes = room()
    const changes = syncConnections(nodes as Record<AnyNodeId, AnyNode>, new Map())
    const connection = changes.create[0] as ConnectionNode
    nodes[connection.id] = connection as unknown as AnyNode

    const summary = summarizeProject(nodes as Record<AnyNodeId, AnyNode>)
    expect(summary.rows).toHaveLength(1)
    const row = summary.rows[0]
    expect(row?.kind).toBe('floor')
    expect(row?.hostName).toBe('Wohnen')
    expect(row?.area).toBeCloseTo(4.6 * 3.6, 1)
    expect(row?.connectionLength).toBeGreaterThan(0)
    expect(summary.plan.rooms).toHaveLength(1)
    expect(summary.plan.area).toBeCloseTo(row?.area ?? 0)
    expect(summary.plan.circuitCount).toBe(1)
    expect(projectWarnings(summary).map((w) => w.code)).not.toContain('connection-off-walls')
  })

  test('lays a room too long for one circuit whole, and warns', () => {
    const nodes = room({ manifold: false, circuit: { maxCircuitLength: 20 } })
    const summary = summarizeProject(nodes as Record<AnyNodeId, AnyNode>)
    expect(summary.rows).toHaveLength(1)
    expect(summary.rows[0]?.hostName).toBe('Wohnen')
    expect(summary.rows[0]?.pipeLength).toBeGreaterThan(20)
    expect(summary.rows[0]?.area).toBeCloseTo(4.6 * 3.6, 1)
    expect(projectWarnings(summary).map((w) => w.code)).toContain('circuit-too-long')
  })

  test('lays only the first of several circuits on a slab, over the whole room', () => {
    // A plan from when a room was split into a node per part.
    const nodes = room({ manifold: false, circuit: { stripIndex: 0, stripCount: 2 } })
    const second = FloorCircuitNode.parse({
      id: 'floorcircuit_2',
      parentId: 'level_0',
      slabId: 'slab_1',
      anchor: [2.5, 2],
      stripIndex: 1,
      stripCount: 2,
    })
    nodes[second.id] = second as unknown as AnyNode
    ;(nodes.level_0 as unknown as { children: string[] }).children.push(second.id)

    expect(resolveFloorCircuit(second, (id) => nodes[id])).toBeNull()
    const summary = summarizeProject(nodes as Record<AnyNodeId, AnyNode>)
    expect(summary.rows.map((row) => row.nodeId)).toEqual(['floorcircuit_1'])
    expect(summary.rows[0]?.area).toBeCloseTo(4.6 * 3.6, 1)
    expect(projectWarnings(summary).map((w) => w.code)).toContain('several-circuits-on-slab')
  })
})
