import { describe, expect, test } from 'vitest'
import {
  assignLanes,
  buildWallGraph,
  CROSSING_COST,
  type RouteLeg,
  type RouteWall,
  routeAlongWalls,
} from './route'

const W = (id: string, x0: number, z0: number, x1: number, z1: number): RouteWall => ({
  id,
  start: { x: x0, z: z0 },
  end: { x: x1, z: z1 },
})

/** Wall ids the route passes, in order, without repeats. */
const wallsOf = (legs: RouteLeg[]) =>
  legs.map((leg) => leg.wallId).filter((id, i, all) => i === 0 || all[i - 1] !== id)

/**
 * A 4 × 3 m room, walls running counter-clockwise when seen with `z` growing
 * towards the viewer — so the room is on the front face of every wall.
 *
 *   (0,0) ── a ──▶ (4,0)
 *     ▲               │
 *     d               b
 *     │               ▼
 *   (0,3) ◀── c ── (4,3)
 */
const room = [W('a', 0, 0, 4, 0), W('b', 4, 0, 4, 3), W('c', 4, 3, 0, 3), W('d', 0, 3, 0, 0)]

describe('routeAlongWalls', () => {
  test('two points on one face of one wall: straight along it', () => {
    const graph = buildWallGraph(room)
    const route = routeAlongWalls(
      graph,
      { wallId: 'a', u: 1, face: 'front' },
      { wallId: 'a', u: 3, face: 'front' },
    )

    expect(route?.legs).toEqual([{ wallId: 'a', face: 'front', u0: 1, u1: 3, crossed: false }])
    expect(route?.length).toBeCloseTo(2, 9)
  })

  test('round an inside corner, staying on the room side', () => {
    const graph = buildWallGraph(room)
    const route = routeAlongWalls(
      graph,
      { wallId: 'a', u: 3, face: 'front' },
      { wallId: 'b', u: 1, face: 'front' },
    )

    expect(wallsOf(route?.legs ?? [])).toEqual(['a', 'b'])
    expect(route?.crossings).toBe(0)
    expect(route?.length).toBeCloseTo(2, 9)
    for (const leg of route?.legs ?? []) expect(leg.face).toBe('front')
  })

  test('the room side of one wall meets the room side of the next — the outside stays outside', () => {
    const graph = buildWallGraph(room)
    const outside = routeAlongWalls(
      graph,
      { wallId: 'a', u: 3, face: 'back' },
      { wallId: 'b', u: 1, face: 'back' },
    )

    expect(outside?.crossings).toBe(0)
    for (const leg of outside?.legs ?? []) expect(leg.face).toBe('back')
  })

  test('Dijkstra takes the shorter way round the room, not the one over fewer walls', () => {
    const graph = buildWallGraph(room)
    // From near the end of `a` to near the start of `d`: one way is b + c
    // (about 7.4 m), the other straight back along a (about 3.8 m).
    const route = routeAlongWalls(
      graph,
      { wallId: 'a', u: 3.8, face: 'front' },
      { wallId: 'd', u: 2.8, face: 'front' },
    )

    expect(wallsOf(route?.legs ?? [])).toEqual(['a', 'd'])
    expect(route?.length).toBeCloseTo(3.8 + 0.2, 9)
  })

  test('passes over three walls when that is the way', () => {
    const graph = buildWallGraph(room)
    const route = routeAlongWalls(
      graph,
      { wallId: 'a', u: 2, face: 'front' },
      { wallId: 'c', u: 2, face: 'front' },
    )

    expect(route?.length).toBeCloseTo(2 + 3 + 2, 9)
    expect(route?.legs.length).toBe(3)
  })

  test('from one room into the next through the wall between them', () => {
    // Two rooms side by side, sharing wall `b` — the T-stems `a2` and `c2`
    // continue the outer walls past it.
    const walls = [...room, W('a2', 4, 0, 8, 0), W('b2', 8, 0, 8, 3), W('c2', 8, 3, 4, 3)]
    const graph = buildWallGraph(walls)
    const route = routeAlongWalls(
      graph,
      { wallId: 'a', u: 3, face: 'front' },
      { wallId: 'a2', u: 1, face: 'front' },
    )

    // The T at (4, 0) puts wall `b` between the two, so the route drills it.
    expect(route?.crossings).toBe(1)
    expect(route?.length).toBeCloseTo(2, 9)
  })

  test('a T-junction splits the face it lands on, not the far one', () => {
    // A long wall with a partition landing on its front face.
    const walls = [W('long', 0, 0, 6, 0), W('stem', 3, 0, 3, 3)]
    const graph = buildWallGraph(walls)

    const back = routeAlongWalls(
      graph,
      { wallId: 'long', u: 1, face: 'back' },
      { wallId: 'long', u: 5, face: 'back' },
    )
    const front = routeAlongWalls(
      graph,
      { wallId: 'long', u: 1, face: 'front' },
      { wallId: 'long', u: 5, face: 'front' },
    )

    expect(back?.crossings).toBe(0)
    expect(back?.legs).toHaveLength(1)
    expect(front?.crossings).toBe(1)
  })

  test('the other face of the same wall is one drilling away', () => {
    const graph = buildWallGraph(room)
    const route = routeAlongWalls(
      graph,
      { wallId: 'a', u: 2, face: 'front' },
      { wallId: 'a', u: 2.5, face: 'back' },
    )

    expect(route?.crossings).toBe(1)
    expect(route?.length).toBeCloseTo(0.5, 9)
  })

  test('a free-standing wall is walked round its end rather than drilled when that is shorter', () => {
    const graph = buildWallGraph([W('free', 0, 0, 2, 0)])
    const route = routeAlongWalls(
      graph,
      { wallId: 'free', u: 1.8, face: 'front' },
      { wallId: 'free', u: 1.8, face: 'back' },
    )

    // Round the end: 0.2 m there and 0.2 m back, less than one drilling.
    expect(route?.crossings).toBe(0)
    expect(route?.length).toBeCloseTo(0.4, 9)
    expect(0.4).toBeLessThan(CROSSING_COST)
  })

  test('a wall drawn to the face of another, not its centreline, still meets it', () => {
    const graph = buildWallGraph([W('a', 0, 0, 4, 0), W('b', 4, 0.1, 4, 3)])
    const route = routeAlongWalls(
      graph,
      { wallId: 'a', u: 3, face: 'front' },
      { wallId: 'b', u: 1, face: 'front' },
    )

    expect(route?.crossings).toBe(0)
    expect(wallsOf(route?.legs ?? [])).toEqual(['a', 'b'])
  })

  test('walls that never meet have no route', () => {
    const graph = buildWallGraph([W('a', 0, 0, 4, 0), W('far', 10, 10, 14, 10)])
    const route = routeAlongWalls(
      graph,
      { wallId: 'a', u: 1, face: 'front' },
      { wallId: 'far', u: 1, face: 'front' },
    )
    expect(route).toBeNull()
  })

  test('a wall that is not in the graph has no route', () => {
    const graph = buildWallGraph(room)
    expect(
      routeAlongWalls(graph, { wallId: 'x', u: 0, face: 'front' }, { wallId: 'a', u: 1, face: 'front' }),
    ).toBeNull()
  })

  test('crossing walls in the middle make a junction too', () => {
    const graph = buildWallGraph([W('h', 0, 0, 4, 0), W('v', 2, -2, 2, 2)])
    const route = routeAlongWalls(
      graph,
      { wallId: 'h', u: 1.5, face: 'front' },
      { wallId: 'v', u: 3, face: 'front' },
    )

    // `v` runs towards +z, so its front faces −x: the same quarter as the
    // front of `h` left of the crossing.
    expect(route).not.toBeNull()
    expect(route?.crossings).toBe(0)
    expect(route?.length).toBeCloseTo(0.5 + 1, 9)
  })
})

describe('assignLanes', () => {
  const leg = (wallId: string, u0: number, u1: number): RouteLeg => ({
    wallId,
    face: 'front',
    u0,
    u1,
    crossed: false,
  })

  test('runs sharing a stretch of wall get different lanes', () => {
    const lanes = assignLanes([
      { key: 'flow', legs: [leg('a', 0, 3)] },
      { key: 'ret', legs: [leg('a', 0.2, 3)] },
    ])
    expect(lanes.get('flow')).toBe(0)
    expect(lanes.get('ret')).toBe(1)
  })

  test('runs on separate stretches share the lowest lane', () => {
    const lanes = assignLanes([
      { key: 'one', legs: [leg('a', 0, 1)] },
      { key: 'two', legs: [leg('a', 2, 3)] },
      { key: 'three', legs: [leg('b', 0, 3)] },
    ])
    expect([...lanes.values()]).toEqual([0, 0, 0])
  })

  test('a lane freed on one wall is reused', () => {
    const lanes = assignLanes([
      { key: 'one', legs: [leg('a', 0, 3)] },
      { key: 'two', legs: [leg('a', 0, 3)] },
      { key: 'three', legs: [leg('a', 1, 2), leg('b', 0, 1)] },
    ])
    expect(lanes.get('three')).toBe(2)
  })

  test('a straight run takes lane 0 and blocks nothing', () => {
    const lanes = assignLanes([
      { key: 'straight', legs: null },
      { key: 'walled', legs: [leg('a', 0, 3)] },
    ])
    expect(lanes.get('straight')).toBe(0)
    expect(lanes.get('walled')).toBe(0)
  })
})
