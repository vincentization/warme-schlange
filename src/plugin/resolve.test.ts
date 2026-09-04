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

  test('a window on the wall is routed around', () => {
    const { resolve, childrenOf } = scene([window1])
    const resolved = resolveCircuit(circuitOn('wall_1'), resolve, childrenOf)

    // Window spans u 1.9..3.1, v 0.8..2.0; inflated by the 0.1 margin it is
    // 1.8..3.2 × 0.7..2.1. No pipe may enter that.
    for (const point of resolved?.circuit.polyline ?? []) {
      const inside = point.u > 1.8 && point.u < 3.2 && point.v > 0.7 && point.v < 2.1
      expect(inside).toBe(false)
    }
    expect(resolved?.circuit.area).toBeCloseTo(4.8 * 2.3 - 1.4 * 1.4, 6)
  })

  test('each strip index gets its own slice of the wall', () => {
    const { resolve, childrenOf } = scene()
    const first = resolveCircuit(circuitOn('wall_1', { stripIndex: 0, stripCount: 2 }), resolve, childrenOf)
    const second = resolveCircuit(circuitOn('wall_1', { stripIndex: 1, stripCount: 2 }), resolve, childrenOf)

    const maxU = (r: typeof first) => Math.max(...(r?.circuit.polyline ?? []).map((p) => p.u))
    const minU = (r: typeof first) => Math.min(...(r?.circuit.polyline ?? []).map((p) => p.u))

    // The strips do not overlap, and together they cover the whole wall.
    expect(maxU(first)).toBeLessThanOrEqual(minU(second))
    expect((first?.circuit.area ?? 0) + (second?.circuit.area ?? 0)).toBeCloseTo(4.8 * 2.3, 6)
  })

  test('a strip index beyond the split resolves to nothing', () => {
    const { resolve, childrenOf } = scene()
    const resolved = resolveCircuit(
      circuitOn('wall_1', { stripIndex: 5, stripCount: 2 }),
      resolve,
      childrenOf,
    )
    expect(resolved).toBeNull()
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
    const resolved = resolveCircuit(circuitOn('wall_1'), resolve, childrenOf)

    expect(resolved?.circuit.area).toBeCloseTo(4.8 * 2.3 - 1 * 2.3, 6)
    for (const point of resolved?.circuit.polyline ?? []) {
      expect(strictlyInside(point.u, 1, 2)).toBe(false)
    }
  })

  test('every circuit on the wall avoids the same zone, without being told', () => {
    // The point of hanging zones off the wall: a second strip is not
    // configured, and still cannot run through the zone.
    const zone = KeepOutNode.parse({
      parentId: 'wall_1',
      position: [1.5, 1.25, 0],
      width: 1,
      height: 2.5,
    }) as unknown as AnyNode
    const { resolve, childrenOf } = scene([zone])

    for (const stripIndex of [0, 1]) {
      const resolved = resolveCircuit(
        circuitOn('wall_1', { stripIndex, stripCount: 2 }),
        resolve,
        childrenOf,
      )
      for (const point of resolved?.circuit.polyline ?? []) {
        expect(strictlyInside(point.u, 1, 2)).toBe(false)
      }
    }
  })
})
