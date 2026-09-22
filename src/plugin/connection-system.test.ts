import type { AnyNode, AnyNodeId } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import { type ConnectionChanges, syncConnections } from './connection-system'
import { type ConnectionNode, HeatingCircuitNode, ManifoldNode } from './schema'

/**
 * A room of three walls on a level — `a`, `b`, `c` — a circuit on `a` and on
 * `c`, and the manifold on `b`.
 */
function room(feeds: { c?: string; a?: string } = {}, manifold = true) {
  const wall = (id: string, start: [number, number], end: [number, number], children: string[]) =>
    ({
      id,
      type: 'wall',
      object: 'node',
      name: id,
      parentId: 'level_0',
      visible: true,
      metadata: {},
      children,
      start,
      end,
      height: 2.5,
      thickness: 0.2,
    }) as unknown as AnyNode

  const a = HeatingCircuitNode.parse({ id: 'heatingcircuit_a', parentId: 'wall_a', feedFrom: feeds.a ?? '' })
  const c = HeatingCircuitNode.parse({ id: 'heatingcircuit_c', parentId: 'wall_c', feedFrom: feeds.c ?? '' })
  const unit = ManifoldNode.parse({ id: 'heatingmanifold_1', parentId: 'wall_b', position: [2, 0.8, 0.16] })

  const nodes: Record<string, AnyNode> = {
    level_0: {
      id: 'level_0',
      type: 'level',
      children: ['wall_a', 'wall_b', 'wall_c'],
    } as unknown as AnyNode,
    wall_a: wall('wall_a', [0, 0], [5, 0], [a.id]),
    wall_b: wall('wall_b', [5, 0], [5, 4], manifold ? [unit.id] : []),
    wall_c: wall('wall_c', [5, 4], [0, 4], [c.id]),
    [a.id]: a as unknown as AnyNode,
    [c.id]: c as unknown as AnyNode,
  }
  if (manifold) nodes[unit.id] = unit as unknown as AnyNode
  return nodes as Record<AnyNodeId, AnyNode>
}

/** Apply a pass the way the store would, and return the scene after it. */
function apply(nodes: Record<AnyNodeId, AnyNode>, changes: ConnectionChanges) {
  const next: Record<string, AnyNode> = { ...nodes }
  for (const id of changes.remove) delete next[id]
  for (const node of changes.create) next[node.id] = node as unknown as AnyNode
  for (const { id, data } of changes.update) {
    next[id] = { ...(next[id] as AnyNode), ...data } as AnyNode
  }
  return next as Record<AnyNodeId, AnyNode>
}

const connectionsOf = (nodes: Record<AnyNodeId, AnyNode>) =>
  Object.values(nodes).filter(
    (n) => (n.type as string) === 'wandheizung:connection',
  ) as unknown as ConnectionNode[]

const byCircuit = (nodes: Record<AnyNodeId, AnyNode>, circuitId: string) =>
  connectionsOf(nodes).find((c) => c.circuitId === circuitId) as ConnectionNode

/** Run passes until nothing more is written — what the store subscription does. */
function settle(nodes: Record<AnyNodeId, AnyNode>, signatures = new Map<string, string>()) {
  let scene = nodes
  let passes = 0
  for (;;) {
    const changes = syncConnections(scene, signatures)
    signatures = changes.signatures
    scene = apply(scene, changes)
    passes++
    if (changes.create.length + changes.update.length + changes.remove.length === 0) break
    if (passes > 5) throw new Error('connection system does not settle')
  }
  return { scene, signatures, passes }
}

describe('syncConnections', () => {
  test('every circuit gets its own connection to the manifold', () => {
    const { scene } = settle(room())
    expect(connectionsOf(scene)).toHaveLength(2)
    for (const connection of connectionsOf(scene)) {
      expect(connection.chain).toEqual([connection.circuitId])
      expect(connection.returns).toBe(true)
    }
  })

  test('circuits of their own take different outlets', () => {
    const { scene } = settle(room())
    const outlets = connectionsOf(scene).map((c) => c.outlet)
    expect(new Set(outlets).size).toBe(2)
  })

  test('flow and return of one circuit never share a lane', () => {
    const { scene } = settle(room())
    for (const connection of connectionsOf(scene)) {
      expect(connection.flowLane).not.toBe(connection.returnLane)
    }
  })

  test('two circuits sharing a wall on the way stack above one another', () => {
    const { scene } = settle(room())
    const a = byCircuit(scene, 'heatingcircuit_a')
    const c = byCircuit(scene, 'heatingcircuit_c')
    // Both come up wall b to the manifold, so all four runs share some of it.
    const lanes = [a.flowLane, a.returnLane, c.flowLane, c.returnLane]
    expect(new Set(lanes).size).toBe(4)
  })

  test('feeding one circuit from another writes the series onto both', () => {
    const { scene } = settle(room({ c: 'heatingcircuit_a' }))
    const a = byCircuit(scene, 'heatingcircuit_a')
    const c = byCircuit(scene, 'heatingcircuit_c')

    expect(a.chain).toEqual(['heatingcircuit_a'])
    expect(a.returns).toBe(false)
    expect(c.chain).toEqual(['heatingcircuit_a', 'heatingcircuit_c'])
    expect(c.returns).toBe(true)
    // One chain, one outlet pair.
    expect(c.outlet).toBe(a.outlet)
  })

  test('changing the feed afterwards updates the connections in place', () => {
    const first = settle(room())
    const ids = connectionsOf(first.scene).map((c) => c.id).sort()

    const rewired = { ...first.scene } as Record<string, AnyNode>
    rewired.heatingcircuit_c = {
      ...(rewired.heatingcircuit_c as AnyNode),
      feedFrom: 'heatingcircuit_a',
    } as unknown as AnyNode
    const { scene } = settle(rewired as Record<AnyNodeId, AnyNode>, first.signatures)

    expect(connectionsOf(scene).map((c) => c.id).sort()).toEqual(ids)
    expect(byCircuit(scene, 'heatingcircuit_a').returns).toBe(false)
  })

  test('it settles: a second pass over its own result writes nothing', () => {
    const { passes } = settle(room({ c: 'heatingcircuit_a' }))
    expect(passes).toBeLessThanOrEqual(3)
  })

  test('moving a wall marks the connections dirty', () => {
    const first = settle(room())
    const moved = { ...first.scene } as Record<string, AnyNode>
    moved.wall_c = { ...(moved.wall_c as AnyNode), start: [5, 4.5], end: [0, 4.5] } as AnyNode
    const changes = syncConnections(moved as Record<AnyNodeId, AnyNode>, first.signatures)

    // Either rewritten (new lanes) or marked — never left stale.
    const touched = new Set([...changes.dirty, ...changes.update.map((u) => u.id)])
    for (const connection of connectionsOf(first.scene)) expect(touched.has(connection.id)).toBe(true)
  })

  test('without a manifold every connection goes', () => {
    const { scene } = settle(room())
    delete (scene as Record<string, AnyNode>).heatingmanifold_1
    const changes = syncConnections(scene, new Map())
    expect(changes.remove).toHaveLength(2)
  })
})

