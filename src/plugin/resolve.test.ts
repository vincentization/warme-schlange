import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import { resolveCircuit } from './resolve'
import { HeatingCircuitNode, KeepOutNode } from './schema'

/**
 * A tiny fake scene: one wall with optional openings, plus the circuits on it.
 * Enough to drive `resolveCircuit`, which is the seam where the Pascal node
 * graph meets the pure planner.
 */
function scene(openings: AnyNode[] = [], wallOver: Partial<WallNode> = {}) {
  const wall = {
    id: 'wall_1',
    type: 'wall',
    object: 'node',
    parentId: 'level_0',
    visible: true,
    metadata: {},
    children: openings.map((o) => o.id),
    start: [0, 0],
    end: [5, 0],
    height: 2.5,
    thickness: 0.2,
    frontSide: 'unknown',
    backSide: 'unknown',
    ...wallOver,
  } as unknown as WallNode

  const nodes: Record<string, AnyNode> = { wall_1: wall as unknown as AnyNode }
  for (const opening of openings) nodes[opening.id] = opening

  return {
    resolve: (id: AnyNodeId) => nodes[id],
    childrenOf: (w: WallNode) =>
      (w.children ?? [])
        .map((id) => nodes[id])
        .filter((n): n is AnyNode => n !== undefined),
  }
}

const circuitOn = (parentId: string | null, over: Record<string, unknown> = {}) =>
  HeatingCircuitNode.parse({ parentId, ...over }) as HeatingCircuitNode

const window1 = {
  id: 'window_1',
  type: 'window',
  position: [2.5, 1.4, 0],
  width: 1.2,
  height: 1.2,
} as unknown as AnyNode

describe('resolveCircuit', () => {
  /**
   * Whether a point is genuinely *inside* the span, not merely on its edge.
   * Pipe is laid right up against a zone's boundary, and the corner arithmetic
   * lands there to within a rounding step — a strict comparison would read that
   * as a violation.
   */
  const strictlyInside = (u: number, low: number, high: number) =>
    u > low + 1e-6 && u < high - 1e-6

  test('lays a circuit on its parent wall', () => {
    const { resolve, childrenOf } = scene()
    const resolved = resolveCircuit(circuitOn('wall_1'), resolve, childrenOf)

    expect(resolved).not.toBeNull()
    expect(resolved?.circuit.polyline.length).toBeGreaterThan(2)
    // 5 × 2.5 wall less a 0.1 margin all round.
    expect(resolved?.circuit.area).toBeCloseTo(4.8 * 2.3, 6)
  })

  test('returns null when the node has no wall parent', () => {
    const { resolve, childrenOf } = scene()
    expect(resolveCircuit(circuitOn(null), resolve, childrenOf)).toBeNull()
    expect(resolveCircuit(circuitOn('level_0'), resolve, childrenOf)).toBeNull()
  })

  test('the pipe stays inside the wall face', () => {
    const { resolve, childrenOf } = scene()
    const resolved = resolveCircuit(circuitOn('wall_1'), resolve, childrenOf)

    for (const point of resolved?.circuit.polyline ?? []) {
      expect(point.u).toBeGreaterThanOrEqual(0.1)
      expect(point.u).toBeLessThanOrEqual(4.9)
      expect(point.v).toBeGreaterThanOrEqual(0.1)
      expect(point.v).toBeLessThanOrEqual(2.4)
    }
  })

  test('a window on the wall is routed around, in the one circuit', () => {
    const { resolve, childrenOf } = scene([window1])
    const resolved = resolveCircuit(circuitOn('wall_1'), resolve, childrenOf)

    // Window spans u 1.9..3.1, v 0.8..2.0; inflated by the 0.1 margin it is
    // 1.8..3.2 × 0.7..2.1. No pipe may enter that.
    for (const point of resolved?.circuit.polyline ?? []) {
      const inside = point.u > 1.8 && point.u < 3.2 && point.v > 0.7 && point.v < 2.1
      expect(inside).toBe(false)
    }

    // And the face over and under it is part of the same circuit.
    expect(resolved?.circuit.area).toBeCloseTo(4.8 * 2.3 - 1.4 * 1.4, 6)
  })

  test('changing the run direction or corner keeps the circuit', () => {
    const { resolve, childrenOf } = scene([window1])
    for (const runDirection of ['vertical', 'horizontal']) {
      for (const connectionCorner of ['bottom-left', 'bottom-right', 'top-left', 'top-right']) {
        const node = circuitOn('wall_1', { runDirection, connectionCorner })
        expect(resolveCircuit(node, resolve, childrenOf)).not.toBeNull()
      }
    }
  })

  test('only the first circuit on a wall is laid', () => {
    // Plans from before one circuit per wall can carry several nodes. Drawing
    // each over the same face would double the pipe, so the rest lay nothing.
    const first = circuitOn('wall_1', { id: 'heatingcircuit_a' })
    const second = circuitOn('wall_1', { id: 'heatingcircuit_b' })
    const { resolve, childrenOf } = scene([
      first as unknown as AnyNode,
      second as unknown as AnyNode,
    ])

    expect(resolveCircuit(first, resolve, childrenOf)).not.toBeNull()
    expect(resolveCircuit(second, resolve, childrenOf)).toBeNull()
  })

  test('the connection length reaches the pipe total but not the laid length', () => {
    const { resolve, childrenOf } = scene()
    const bare = resolveCircuit(circuitOn('wall_1'), resolve, childrenOf)
    const tailed = resolveCircuit(circuitOn('wall_1', { connectionLength: 6 }), resolve, childrenOf)

    expect(tailed?.circuit.layingLength).toBeCloseTo(bare?.circuit.layingLength ?? 0, 6)
    expect((tailed?.circuit.pipeLength ?? 0) - (bare?.circuit.pipeLength ?? 0)).toBeCloseTo(12, 6)
  })

  test('an exterior wall is picked up from the wall node itself', () => {
    const { resolve, childrenOf } = scene([], { frontSide: 'exterior' })
    const resolved = resolveCircuit(circuitOn('wall_1'), resolve, childrenOf)
    expect(resolved?.wallInput.external).toBe(true)
    expect(resolved?.circuit.heat.backLoss).toBeGreaterThan(0)
  })

  test('a keep-out zone on the wall removes area and keeps pipe out of it', () => {
    // The zone is a child of the wall, not a field on the circuit: centre
    // u = 1.5, v = 1.25, so it spans u ∈ [1, 2] over the full height.
    const zone = KeepOutNode.parse({
      parentId: 'wall_1',
      position: [1.5, 1.25, 0],
      width: 1,
      height: 2.5,
    }) as unknown as AnyNode
    const { resolve, childrenOf } = scene([zone])

    // The zone runs the full height, so the pipe cannot get past it: whichever
    // corner the circuit is connected at, it heats that side and avoids the zone.
    const sides = { 'bottom-left': 0.9 * 2.3, 'bottom-right': 2.9 * 2.3 } as const
    for (const [connectionCorner, area] of Object.entries(sides)) {
      const resolved = resolveCircuit(circuitOn('wall_1', { connectionCorner }), resolve, childrenOf)
      expect(resolved?.circuit.area).toBeCloseTo(area, 6)
      for (const point of resolved?.circuit.polyline ?? []) {
        expect(strictlyInside(point.u, 1, 2)).toBe(false)
      }
    }
  })
})
