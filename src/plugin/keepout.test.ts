import type { AnyNodeId, SceneApi, WallNode } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import { keepOutHandles, keepOutRect, keepOutSeatChanged, seatKeepOut } from './keepout'
import { KeepOutNode, MIN_KEEPOUT_SIZE } from './schema'

const wall = (over: Partial<WallNode> = {}): WallNode =>
  ({
    id: 'wall_1',
    type: 'wall',
    object: 'node',
    parentId: 'level_0',
    visible: true,
    metadata: {},
    children: [],
    start: [0, 0],
    end: [5, 0],
    height: 2.5,
    thickness: 0.2,
    ...over,
  }) as unknown as WallNode

const zone = (over: Record<string, unknown> = {}) =>
  KeepOutNode.parse({ parentId: 'wall_1', ...over }) as KeepOutNode

/** A scene holding just the one wall, which is all the handles ever ask for. */
const scene = (w: WallNode = wall()) =>
  ({ get: (id: AnyNodeId) => (id === w.id ? w : undefined) }) as unknown as SceneApi

type Edge = (typeof keepOutHandles)[number]
const handle = (index: number) => keepOutHandles[index] as Edge
const [left, right, top, bottom] = [handle(0), handle(1), handle(2), handle(3)]

/** The largest this edge may grow the zone to, given the wall behind it. */
const maxOf = (edge: Edge, node: KeepOutNode) =>
  typeof edge.max === 'function' ? edge.max(node, scene()) : edge.max

describe('seatKeepOut', () => {
  test('centres the zone on the pointed-at spot', () => {
    const seat = seatKeepOut(wall(), { along: 2, height: 1.2 }, { width: 1, height: 0.8 })
    expect(seat.position[0]).toBeCloseTo(2, 9)
    expect(seat.position[1]).toBeCloseTo(1.2, 9)
    // Mid-thickness, so the panel shows on both faces of the wall.
    expect(seat.position[2]).toBe(0)
  })

  test('holds the zone inside the wall at both ends', () => {
    const near = seatKeepOut(wall(), { along: 0, height: 1.2 }, { width: 1, height: 0.8 })
    const far = seatKeepOut(wall(), { along: 5, height: 1.2 }, { width: 1, height: 0.8 })
    expect(near.position[0]).toBeCloseTo(0.5, 9)
    expect(far.position[0]).toBeCloseTo(4.5, 9)
  })

  test('holds the zone inside the wall top and bottom', () => {
    const low = seatKeepOut(wall(), { along: 2, height: 0 }, { width: 1, height: 0.8 })
    const high = seatKeepOut(wall(), { along: 2, height: 2.5 }, { width: 1, height: 0.8 })
    expect(low.position[1]).toBeCloseTo(0.4, 9)
    expect(high.position[1]).toBeCloseTo(2.1, 9)
  })

  test('a zone wider than the wall is shrunk to it rather than refused', () => {
    const seat = seatKeepOut(wall({ end: [0.8, 0] }), { along: 0.4, height: 1 }, {
      width: 2,
      height: 0.8,
    })
    expect(seat.width).toBeCloseTo(0.8, 9)
    expect(seat.position[0]).toBeCloseTo(0.4, 9)
  })

  test('never shrinks below the minimum, however narrow the wall', () => {
    const seat = seatKeepOut(wall({ end: [0.02, 0] }), { along: 0, height: 1 }, {
      width: 0.6,
      height: 0.6,
    })
    expect(seat.width).toBe(MIN_KEEPOUT_SIZE)
  })
})

describe('keepOutSeatChanged', () => {
  test('a seat matching the node is not a change', () => {
    const node = zone({ position: [2, 1, 0], width: 1, height: 0.8 })
    expect(keepOutSeatChanged(node, { position: [2, 1, 0], width: 1, height: 0.8 })).toBe(false)
  })

  test('a move, a resize or a nudge past a tenth of a millimetre is', () => {
    const node = zone({ position: [2, 1, 0], width: 1, height: 0.8 })
    expect(keepOutSeatChanged(node, { position: [2.5, 1, 0], width: 1, height: 0.8 })).toBe(true)
    expect(keepOutSeatChanged(node, { position: [2, 1, 0], width: 1.4, height: 0.8 })).toBe(true)
    expect(keepOutSeatChanged(node, { position: [2, 1, 0], width: 1, height: 1.2 })).toBe(true)
  })

  test('sub-micron jitter is not, so a still pointer writes nothing', () => {
    const node = zone({ position: [2, 1, 0], width: 1, height: 0.8 })
    expect(keepOutSeatChanged(node, { position: [2 + 1e-9, 1, 0], width: 1, height: 0.8 })).toBe(
      false,
    )
  })
})

describe('keepOutRect', () => {
  test('centre and size become the planner’s corners', () => {
    const rect = keepOutRect(zone({ position: [2, 1, 0], width: 1, height: 0.8 }))
    expect(rect).toEqual({ u0: 1.5, v0: 0.6, u1: 2.5, v1: 1.4 })
  })
})

describe('the edge handles', () => {
  test('there is one per edge, each resizing along its own axis', () => {
    expect(keepOutHandles).toHaveLength(4)
    expect([left.axis, right.axis, top.axis, bottom.axis]).toEqual(['x', 'x', 'y', 'y'])
  })

  test('dragging one edge leaves the opposite one exactly where it was', () => {
    const node = zone({ position: [2, 1, 0], width: 1, height: 0.8 })

    /** Where the two edges of the resized zone land, along the handle's axis. */
    const edges = (patch: Partial<KeepOutNode>, axis: 0 | 1, size: number) => {
      const centre = (patch.position as [number, number, number])[axis]
      return { low: centre - size / 2, high: centre + size / 2 }
    }

    // Right edge out to 1.6 wide: the left edge stays at u = 1.5.
    const grown = right.apply(node, 1.6, scene())
    expect(grown.width).toBe(1.6)
    expect(edges(grown, 0, 1.6).low).toBeCloseTo(1.5, 9)

    // Left edge out to 1.6 wide: the right edge stays at u = 2.5.
    expect(edges(left.apply(node, 1.6, scene()), 0, 1.6).high).toBeCloseTo(2.5, 9)

    // Top edge up to 1.4 tall: the bottom edge stays at v = 0.6.
    expect(edges(top.apply(node, 1.4, scene()), 1, 1.4).low).toBeCloseTo(0.6, 9)

    // Bottom edge down to 1.4 tall: the top edge stays at v = 1.4.
    expect(edges(bottom.apply(node, 1.4, scene()), 1, 1.4).high).toBeCloseTo(1.4, 9)
  })

  test('an edge can be dragged out to the wall but not past it', () => {
    const node = zone({ position: [2, 1, 0], width: 1, height: 0.8 })
    // Left edge anchored at u = 2.5 — 2.5 m of wall left of it.
    expect(maxOf(left, node)).toBeCloseTo(2.5, 9)
    // Right edge anchored at u = 1.5 — 3.5 m of wall right of it.
    expect(maxOf(right, node)).toBeCloseTo(3.5, 9)
    // Top edge anchored at v = 0.6, wall 2.5 tall.
    expect(maxOf(top, node)).toBeCloseTo(1.9, 9)
    // Bottom edge anchored at v = 1.4 — that much wall below it.
    expect(maxOf(bottom, node)).toBeCloseTo(1.4, 9)
  })

  test('every edge stops at the minimum size', () => {
    for (const h of keepOutHandles) expect(h.min).toBe(MIN_KEEPOUT_SIZE)
  })

  test('the arrows ride the wall, so they stay square to it at any angle', () => {
    for (const h of keepOutHandles) expect(h.portal).toBe('parent')
  })
})
