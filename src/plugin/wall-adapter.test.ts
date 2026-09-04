import type { AnyNode, WallNode } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import { HeatingCircuitNode, KeepOutNode } from './schema'
import {
  isExternalWall,
  keepOutRects,
  openingRects,
  resolveWallHeight,
  toWallInput,
  wallLength,
  wallSignature,
} from './wall-adapter'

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
    frontSide: 'unknown',
    backSide: 'unknown',
    ...over,
  }) as unknown as WallNode

const opening = (
  type: 'door' | 'window',
  position: [number, number, number],
  width: number,
  height: number,
): AnyNode => ({ id: `${type}_1`, type, position, width, height }) as unknown as AnyNode

const circuit = (over: Record<string, unknown> = {}) =>
  HeatingCircuitNode.parse({ ...over }) as HeatingCircuitNode

/** A keep-out zone as it sits on the wall: centre + size, like a window. */
const zone = (position: [number, number, number], width: number, height: number): AnyNode =>
  KeepOutNode.parse({ position, width, height }) as unknown as AnyNode

describe('wallLength', () => {
  test('measures the wall from start to end, including diagonals', () => {
    expect(wallLength(wall())).toBeCloseTo(5, 9)
    expect(wallLength(wall({ start: [0, 0], end: [3, 4] }))).toBeCloseTo(5, 9)
  })
})

describe('openingRects', () => {
  test('converts a window from its wall-local centre to corners', () => {
    // Window 1.2 × 1.4 centred at u = 2, v = 1.1.
    const rects = openingRects([opening('window', [2, 1.1, 0], 1.2, 1.4)])
    expect(rects).toHaveLength(1)
    expect(rects[0]?.u0).toBeCloseTo(1.4, 9)
    expect(rects[0]?.u1).toBeCloseTo(2.6, 9)
    expect(rects[0]?.v0).toBeCloseTo(0.4, 9)
    expect(rects[0]?.v1).toBeCloseTo(1.8, 9)
  })

  test('a door sits on the floor, so its rect starts at v = 0', () => {
    // Pascal stores a door centre at Y = height / 2.
    const rects = openingRects([opening('door', [1, 1.05, 0], 0.9, 2.1)])
    expect(rects[0]?.v0).toBeCloseTo(0, 9)
    expect(rects[0]?.v1).toBeCloseTo(2.1, 9)
  })

  test('ignores children that are not openings', () => {
    const shelf = { id: 'item_1', type: 'item', position: [1, 1, 0], width: 1, height: 1 }
    expect(openingRects([shelf as unknown as AnyNode])).toEqual([])
  })

  test('skips openings missing a size rather than emitting a degenerate rect', () => {
    const broken = { id: 'window_2', type: 'window', position: [1, 1, 0] }
    expect(openingRects([broken as unknown as AnyNode])).toEqual([])
  })
})

describe('keepOutRects', () => {
  test('converts a zone from its wall-local centre to corners', () => {
    const rects = keepOutRects([zone([2, 1, 0], 1, 0.8)])
    expect(rects).toHaveLength(1)
    expect(rects[0]?.u0).toBeCloseTo(1.5, 9)
    expect(rects[0]?.u1).toBeCloseTo(2.5, 9)
    expect(rects[0]?.v0).toBeCloseTo(0.6, 9)
    expect(rects[0]?.v1).toBeCloseTo(1.4, 9)
  })

  test('ignores children that are not zones', () => {
    expect(keepOutRects([opening('window', [2, 1.1, 0], 1.2, 1.4)])).toEqual([])
  })
})

describe('toWallInput', () => {
  test('blocks the wall where its zones are, not where the circuit says', () => {
    const input = toWallInput(
      circuit(),
      wall(),
      [zone([2, 1, 0], 1, 0.8), opening('window', [4, 1.1, 0], 1.2, 1.4)],
      () => undefined,
    )
    expect(input.blocked).toHaveLength(1)
    expect(input.blocked[0]?.u0).toBeCloseTo(1.5, 9)
    // The window is an opening, not a keep-out — the two stay apart.
    expect(input.openings).toHaveLength(1)
  })

  test('a wall with no zones blocks nothing', () => {
    expect(toWallInput(circuit(), wall(), [], () => undefined).blocked).toEqual([])
  })
})

describe('isExternalWall', () => {
  test('trusts the wall when it knows which side faces out', () => {
    expect(isExternalWall(wall({ frontSide: 'exterior' }), 'auto')).toBe(true)
    expect(isExternalWall(wall({ backSide: 'exterior' }), 'auto')).toBe(true)
    expect(isExternalWall(wall({ frontSide: 'interior', backSide: 'interior' }), 'auto')).toBe(
      false,
    )
  })

  test('falls back to the manual override when both sides are unknown', () => {
    expect(isExternalWall(wall(), 'auto')).toBe(false)
    expect(isExternalWall(wall(), 'external')).toBe(true)
  })

  test('an explicit override beats what the wall says', () => {
    expect(isExternalWall(wall({ frontSide: 'exterior' }), 'internal')).toBe(false)
  })
})

describe('resolveWallHeight', () => {
  test('prefers the wall height', () => {
    expect(resolveWallHeight(wall({ height: 2.8 }), () => undefined)).toBe(2.8)
  })

  test('falls back to the level height, then to a default', () => {
    const level = { id: 'level_0', type: 'level', height: 3.1 } as unknown as AnyNode
    expect(resolveWallHeight(wall({ height: undefined }), () => level)).toBe(3.1)
    expect(resolveWallHeight(wall({ height: undefined }), () => undefined)).toBe(2.5)
  })
})

describe('wallSignature', () => {
  test('changes when the wall is stretched', () => {
    const before = wallSignature(wall(), [])
    const after = wallSignature(wall({ end: [6, 0] }), [])
    expect(after).not.toBe(before)
  })

  test('changes when an opening moves', () => {
    const before = wallSignature(wall(), [opening('window', [2, 1.1, 0], 1.2, 1.4)])
    const after = wallSignature(wall(), [opening('window', [3, 1.1, 0], 1.2, 1.4)])
    expect(after).not.toBe(before)
  })

  test('is stable when the wall merely moves in the level', () => {
    // A translated wall keeps its shape — circuits ride along with the parent
    // group, so this must NOT trigger a re-lay.
    const before = wallSignature(wall({ start: [0, 0], end: [5, 0] }), [])
    const after = wallSignature(wall({ start: [10, 7], end: [15, 7] }), [])
    expect(after).toBe(before)
  })

  test('does not depend on the order the openings come in', () => {
    const a = opening('window', [2, 1.1, 0], 1.2, 1.4)
    const b = opening('door', [4, 1.05, 0], 0.9, 2.1)
    expect(wallSignature(wall(), [a, b])).toBe(wallSignature(wall(), [b, a]))
  })

  test('changes when a keep-out zone is added, moved or resized', () => {
    const bare = wallSignature(wall(), [])
    const placed = wallSignature(wall(), [zone([2, 1, 0], 1, 0.8)])
    const moved = wallSignature(wall(), [zone([3, 1, 0], 1, 0.8)])
    const resized = wallSignature(wall(), [zone([2, 1, 0], 1.4, 0.8)])
    expect(placed).not.toBe(bare)
    expect(moved).not.toBe(placed)
    expect(resized).not.toBe(placed)
  })

  test('a zone and an opening of the same rect are not interchangeable', () => {
    // Both land at the same corners; the signature must still tell them apart,
    // because one carries pipe over its lintel and the other does not.
    const asOpening = wallSignature(wall(), [opening('window', [2, 1, 0], 1, 0.8)])
    const asZone = wallSignature(wall(), [zone([2, 1, 0], 1, 0.8)])
    expect(asZone).not.toBe(asOpening)
  })
})

describe('HeatingCircuitNode schema', () => {
  test('parses to sane defaults with no input', () => {
    const node = circuit()
    expect(node.spacing).toBe(0.15)
    expect(node.edgeMargin).toBe(0.1)
    expect(node.maxCircuitLength).toBe(100)
    expect(node.stripIndex).toBe(0)
    expect(node.stripCount).toBe(1)
    expect(node.type).toBe('wandheizung:heatingCircuit')
    expect(node.id).toMatch(/^heatingcircuit_/)
  })

  test('16 × 2 mm pipe is the default', () => {
    const node = circuit()
    expect(node.pipeOuterDiameter).toBe(0.016)
    expect(node.pipeInnerDiameter).toBe(0.012)
  })
})
