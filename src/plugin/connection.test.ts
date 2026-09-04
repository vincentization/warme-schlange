import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import {
  connectionRoutes,
  connectionSignature,
  distance,
  manifoldPorts,
  pipeDepth,
  type Point3,
  resolveConnection,
  routeLength,
  toLevel,
  wallFrame,
} from './connection'
import { DEFAULT_MOUNT, manifoldModel } from './models'
import { ConnectionNode, HeatingCircuitNode, ManifoldNode } from './schema'

const point = (x: number, y: number, z: number): Point3 => ({ x, y, z })

/**
 * One wall on one level, a circuit on it and a manifold hanging on the same
 * wall — the smallest scene a connection pipe can be routed in.
 */
function scene(
  wallOver: Partial<WallNode> = {},
  manifoldOver: Record<string, unknown> = {},
  circuitOver: Record<string, unknown> = {},
) {
  const wall = {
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
    ...wallOver,
  } as unknown as WallNode

  const circuit = HeatingCircuitNode.parse({
    id: 'heatingcircuit_1',
    parentId: 'wall_1',
    ...circuitOver,
  })
  const manifold = ManifoldNode.parse({
    id: 'heatingmanifold_1',
    parentId: 'wall_1',
    ...manifoldOver,
  })
  const connection = ConnectionNode.parse({
    id: 'heatingconnection_1',
    parentId: 'level_0',
    circuitId: circuit.id,
    manifoldId: manifold.id,
  })

  const nodes: Record<string, AnyNode> = {
    wall_1: wall as unknown as AnyNode,
    [circuit.id]: circuit as unknown as AnyNode,
    [manifold.id]: manifold as unknown as AnyNode,
  }

  return {
    connection,
    manifold,
    resolve: (id: AnyNodeId) => nodes[id],
    childrenOf: () => [] as AnyNode[],
  }
}

const routed = (...args: Parameters<typeof scene>) => {
  const { connection, resolve, childrenOf } = scene(...args)
  return resolveConnection(connection, resolve, childrenOf)
}

describe('wallFrame', () => {
  test('maps wall-local (u, v) onto the level the way Pascal places the wall', () => {
    // Wall along +x: u runs with x, the face normal points at +z.
    const frame = wallFrame({ start: [1, 2], end: [6, 2] }, 0)
    expect(toLevel(frame, point(3, 1, 0.1))).toEqual({ x: 4, y: 1, z: 2.1 })
  })

  test('a wall turned a quarter turn takes its local frame with it', () => {
    const frame = wallFrame({ start: [0, 0], end: [0, 5] }, 0)
    const p = toLevel(frame, point(3, 1, 0.1))

    expect(p.x).toBeCloseTo(-0.1, 9)
    expect(p.y).toBeCloseTo(1, 9)
    expect(p.z).toBeCloseTo(3, 9)
  })

  test('the wall sits on top of its slab', () => {
    const frame = wallFrame({ start: [0, 0], end: [5, 0] }, 0.05)
    expect(toLevel(frame, point(1, 0, 0)).y).toBeCloseTo(0.05, 9)
  })

  test('a wall of zero length still has a frame rather than a NaN one', () => {
    const p = toLevel(wallFrame({ start: [2, 3], end: [2, 3] }, 0), point(1, 1, 0))
    expect(Number.isFinite(p.x) && Number.isFinite(p.z)).toBe(true)
  })
})

describe('manifoldPorts', () => {
  // The bars are a property of the model, not of the node — the test reads
  // them from there rather than restating numbers the model owns.
  const bars = manifoldModel(DEFAULT_MOUNT).ports
  /** The wall the manifold hangs on: along +x through the origin. */
  const host = { start: [0, 0], end: [5, 0] } as Pick<WallNode, 'start' | 'end'>

  test('Vorlauf sits above Rücklauf, both carried to where the unit hangs', () => {
    const manifold = ManifoldNode.parse({ position: [2, 1, 0.16] })
    const ports = manifoldPorts(manifold, host, 0)

    expect(ports.flow.y).toBeGreaterThan(ports.ret.y)
    // The wall runs along +x from the origin, so wall-local maps straight on.
    expect(ports.flow.x).toBeCloseTo(2 + bars.flow[0], 9)
    expect(ports.flow.y).toBeCloseTo(1 + bars.flow[1], 9)
    expect(ports.flow.z).toBeCloseTo(0.16 + bars.flow[2], 9)
  })

  test('on the back face the bars come out the back, turned round with it', () => {
    const front = manifoldPorts(ManifoldNode.parse({ position: [2, 1, 0.16] }), host, 0)
    const back = manifoldPorts(
      ManifoldNode.parse({ position: [2, 1, -0.16], rotation: [0, Math.PI, 0], side: 'back' }),
      host,
      0,
    )

    expect(back.flow.z).toBeCloseTo(-front.flow.z, 9)
    expect(back.flow.x).toBeCloseTo(2 - bars.flow[0], 9)
  })

  test('the wall it hangs on carries it: a turned wall turns the bars', () => {
    const turned = { start: [0, 0], end: [0, 5] } as Pick<WallNode, 'start' | 'end'>
    const ports = manifoldPorts(ManifoldNode.parse({ position: [2, 1, 0.16] }), turned, 0)

    // Wall-local x runs along +z now, and the face normal along −x.
    expect(ports.flow.z).toBeCloseTo(2 + bars.flow[0], 9)
    expect(ports.flow.x).toBeCloseTo(-(0.16 + bars.flow[2]), 9)
  })

  test('a unit hung higher takes its bars up with it', () => {
    const low = manifoldPorts(ManifoldNode.parse({ position: [2, 0, 0.16] }), host, 0)
    const high = manifoldPorts(ManifoldNode.parse({ position: [2, 0.8, 0.16] }), host, 0)

    expect(high.flow.y - low.flow.y).toBeCloseTo(0.8, 9)
  })

  test('and it stands on whatever its wall stands on', () => {
    const raised = manifoldPorts(ManifoldNode.parse({ position: [2, 0, 0.16] }), host, 0.35)
    const flat = manifoldPorts(ManifoldNode.parse({ position: [2, 0, 0.16] }), host, 0)

    expect(raised.flow.y - flat.flow.y).toBeCloseTo(0.35, 9)
  })
})

describe('connectionRoutes', () => {
  const ports = { flow: point(0, 1, 0), ret: point(0, 0, 0) }

  test('each run is a straight line — there is nothing shorter', () => {
    const routes = connectionRoutes([point(3, 1, 0), point(3, 0, 0)], ports)

    expect(routes.flow).toHaveLength(2)
    expect(routeLength(routes.flow)).toBeCloseTo(3, 9)
  })

  test('the end nearer the Vorlauf bar becomes the Vorlauf', () => {
    const high = point(3, 1, 0)
    const low = point(3, 0, 0)

    // Laid the other way round, the pipe would cross itself for no reason.
    expect(connectionRoutes([low, high], ports).flow[0]).toEqual(high)
    expect(connectionRoutes([low, high], ports).ret[0]).toEqual(low)
  })

  test('it keeps the pairing when swapping would be longer', () => {
    const routes = connectionRoutes([point(3, 1, 0), point(3, 0, 0)], ports)
    expect(routes.flow[0]).toEqual(point(3, 1, 0))
  })
})

describe('pipeDepth', () => {
  test('the run and its connection leave the wall at the same depth', () => {
    const circuit = HeatingCircuitNode.parse({})
    const depth = pipeDepth(circuit, 0.2)

    expect(depth).toBeCloseTo(0.1 + circuit.pipeOuterDiameter / 2 + 0.001, 9)
    expect(pipeDepth({ ...circuit, side: 'back' }, 0.2)).toBeCloseTo(-depth, 9)
  })
})

describe('resolveConnection', () => {
  test('routes both runs from the circuit ends to the manifold', () => {
    const resolved = routed()

    expect(resolved).not.toBeNull()
    expect(resolved?.routes.flow).toHaveLength(2)
    expect(resolved?.routes.ret).toHaveLength(2)
    expect(resolved?.length).toBeGreaterThan(0)
  })

  test('the runs start on the wall face, where the meander ends', () => {
    const resolved = routed()
    const depth = pipeDepth(HeatingCircuitNode.parse({}), 0.2)

    // Wall along +x through the origin: the face is at z = depth.
    for (const run of [resolved?.routes.flow, resolved?.routes.ret]) {
      expect((run?.[0] as Point3).z).toBeCloseTo(depth, 9)
    }
  })

  test('the runs end on the manifold bars', () => {
    const { connection, manifold, resolve, childrenOf } = scene({}, { position: [2, 1, 0.16] })
    const resolved = resolveConnection(connection, resolve, childrenOf)
    // The manifold hangs on the same wall here, so its bars come out of that
    // wall's frame — the same journey the circuit's own ends make.
    const wall = resolve('wall_1' as AnyNodeId) as unknown as WallNode
    const ports = manifoldPorts(manifold, wall, 0)

    expect(resolved?.routes.flow[1]).toEqual(ports.flow)
    expect(resolved?.routes.ret[1]).toEqual(ports.ret)
  })

  test('sliding the manifold along its wall makes the runs longer', () => {
    const near = routed({}, { position: [0.3, 1, 0.16] })
    const far = routed({}, { position: [4.7, 1, 0.16] })

    expect(far?.length).not.toBeCloseTo(near?.length ?? 0, 3)
  })

  test('a manifold that hangs on nothing is not routed', () => {
    // Its wall is what puts it in the level; without one there is no frame to
    // draw the run in, and drawing it from the origin would be a guess.
    const { connection, resolve, childrenOf } = scene({}, { parentId: null })
    expect(resolveConnection(connection, resolve, childrenOf)).toBeNull()
  })

  test('the run is as thick as the circuit it feeds', () => {
    const resolved = routed({}, {}, { pipeOuterDiameter: 0.02 })
    expect(resolved?.radius).toBeCloseTo(0.01, 9)
  })

  test('length is the two runs added up', () => {
    const resolved = routed()
    const expected =
      routeLength(resolved?.routes.flow ?? []) + routeLength(resolved?.routes.ret ?? [])
    expect(resolved?.length).toBeCloseTo(expected, 9)
  })

  test('a circuit with no wall under it is not routed', () => {
    const { connection, resolve, childrenOf } = scene()
    const orphan = ConnectionNode.parse({
      circuitId: 'heatingcircuit_missing',
      manifoldId: connection.manifoldId,
    })
    expect(resolveConnection(orphan, resolve, childrenOf)).toBeNull()
  })

  test('a wall with no usable area leaves nothing to connect', () => {
    // A 0.15 m wall is narrower than the edge margin on both sides.
    expect(routed({ end: [0.15, 0] })).toBeNull()
  })

  test.each(['meander', 'spiral'] as const)(
    'the %s brings both ends out at the same corner, so the two runs start together',
    (pattern) => {
      const resolved = routed({}, {}, { pattern })
      const flow = resolved?.routes.flow[0] as Point3
      const ret = resolved?.routes.ret[0] as Point3

      // Whatever the pattern, flow and return leave the circuit within a couple
      // of run spacings of each other — that is what makes a tidy connection to
      // the manifold possible. Without it they would be 4.8 m apart, at
      // opposite ends of the wall.
      expect(distance(flow, ret)).toBeLessThan(2 * 0.15)
    },
  )

  test('the connection corner is where the two runs actually leave from', () => {
    const left = routed({}, {}, { connectionCorner: 'bottom-left' })
    const right = routed({}, {}, { connectionCorner: 'bottom-right' })

    // Wall along +x from the origin: u maps onto x.
    expect((left?.routes.flow[0] as Point3).x).toBeLessThan(1)
    expect((right?.routes.flow[0] as Point3).x).toBeGreaterThan(4)
  })
})

describe('connectionSignature', () => {
  const signatureOf = (circuitOver: Record<string, unknown> = {}) => {
    const { manifold, resolve } = scene({}, {}, circuitOver)
    const wall = resolve('wall_1' as AnyNodeId) as unknown as WallNode
    const circuit = resolve('heatingcircuit_1' as AnyNodeId) as unknown as Parameters<
      typeof connectionSignature
    >[2]
    // The manifold hangs on the same wall in this scene.
    return connectionSignature(manifold, wall, circuit, wall, [])
  }

  // Each of these moves the circuit's ends, so a connection routed against the
  // old value is pointing at pipe that is no longer there.
  test.each([
    ['pattern', { pattern: 'spiral' }],
    ['runDirection', { runDirection: 'horizontal' }],
    ['connectionCorner', { connectionCorner: 'top-right' }],
  ])('changing %s re-routes the connection', (_name, over) => {
    expect(signatureOf(over)).not.toBe(signatureOf())
  })
})

describe('distance', () => {
  test('is measured in three dimensions', () => {
    expect(distance(point(0, 0, 0), point(3, 4, 0))).toBeCloseTo(5, 9)
    expect(distance(point(0, 0, 0), point(1, 2, 2))).toBeCloseTo(3, 9)
  })
})
