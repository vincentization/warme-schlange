import type { WallNode } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import { manifoldModelSize } from './models'
import { seatChanged, seatOnWall } from './mounting'
import { ManifoldNode } from './schema'

const THICKNESS = 0.2
const HEIGHT = 2.5
const LENGTH = 5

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
    end: [LENGTH, 0],
    height: HEIGHT,
    thickness: THICKNESS,
    ...over,
  }) as unknown as WallNode

const seat = (
  along: number,
  height: number,
  side: 'front' | 'back' = 'front',
  mount: 'wall' | 'floor' = 'wall',
  over: Partial<WallNode> = {},
) => seatOnWall(wall(over), { along, height }, side, mount)

describe('seatOnWall', () => {
  test('the back of the unit lies on the face, not inside it', () => {
    const [, , depth] = manifoldModelSize('wall')
    expect(seat(2.5, 1).position[2]).toBeCloseTo(THICKNESS / 2 + depth / 2, 9)
  })

  test('the back face is the same distance out, the other way, turned round', () => {
    const front = seat(2.5, 1, 'front')
    const back = seat(2.5, 1, 'back')

    expect(back.position[2]).toBeCloseTo(-front.position[2], 9)
    // Half a turn is what puts the unit's front (local +z) out of the back.
    expect(back.rotation[1]).toBeCloseTo(Math.PI, 9)
    expect(front.rotation[1]).toBeCloseTo(0, 9)
  })

  test('it sits where it was pointed at, along the wall and up it', () => {
    const placed = seat(1.8, 1.1)
    expect(placed.position[0]).toBeCloseTo(1.8, 9)
    expect(placed.position[1]).toBeCloseTo(1.1, 9)
  })

  test('it does not overhang either end of its wall', () => {
    const [width] = manifoldModelSize('wall')
    expect(seat(-1, 1).position[0]).toBeCloseTo(width / 2, 9)
    expect(seat(99, 1).position[0]).toBeCloseTo(LENGTH - width / 2, 9)
  })

  test('a wall shorter than the unit centres it rather than giving up', () => {
    const stub = seat(99, 1, 'front', 'wall', { end: [0.3, 0] as WallNode['end'] })
    expect(stub.position[0]).toBeCloseTo(0.15, 9)
  })

  test('it does not stick out of the top of the wall either', () => {
    const [, height] = manifoldModelSize('wall')
    expect(seat(2.5, 99).position[1]).toBeCloseTo(HEIGHT - height, 9)
  })

  test('a wall too low for the unit puts it on the floor rather than below it', () => {
    const low = seat(2.5, 99, 'front', 'wall', { height: 0.2 } as Partial<WallNode>)
    expect(low.position[1]).toBeGreaterThanOrEqual(0)
  })

  test('the floor-standing cabinet stands on the floor, whatever was pointed at', () => {
    // Its feet are the mounting; the height the pointer was at is not a
    // setting it has.
    expect(seat(2.5, 1.4, 'front', 'floor').position[1]).toBe(0)
    expect(seat(2.5, 1.4, 'front', 'floor').position[0]).toBeCloseTo(2.5, 9)
  })

  test('each unit is seated by its own depth', () => {
    const [, , wallDepth] = manifoldModelSize('wall')
    const [, , floorDepth] = manifoldModelSize('floor')

    expect(seat(2.5, 1, 'front', 'wall').position[2]).toBeCloseTo(THICKNESS / 2 + wallDepth / 2, 9)
    expect(seat(2.5, 1, 'front', 'floor').position[2]).toBeCloseTo(THICKNESS / 2 + floorDepth / 2, 9)
  })
})

describe('seatChanged', () => {
  const node = (over: Record<string, unknown> = {}) => ManifoldNode.parse({ mount: 'wall', ...over })

  test('a node already at its seat is not written again', () => {
    // Both tools re-seat on every pointer move; a patch that changes nothing
    // would still be a store write.
    const placed = seat(2.5, 1)
    expect(seatChanged(node(placed), placed)).toBe(false)
  })

  test('a hair along the wall is not a move', () => {
    const placed = seat(2.5, 1)
    const nudged = { ...placed, position: [2.5 + 1e-6, 1, placed.position[2]] as [number, number, number] }
    expect(seatChanged(node(nudged), placed)).toBe(false)
  })

  test('a real move is a move', () => {
    expect(seatChanged(node(seat(2.5, 1)), seat(2.6, 1))).toBe(true)
    expect(seatChanged(node(seat(2.5, 1)), seat(2.5, 1.2))).toBe(true)
  })

  test('changing face counts, even though the seat mirrors', () => {
    expect(seatChanged(node(seat(2.5, 1, 'front')), seat(2.5, 1, 'back'))).toBe(true)
  })
})
