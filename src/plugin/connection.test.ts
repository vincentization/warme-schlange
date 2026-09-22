import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import {
  connectionSignature,
  outletOffset,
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
    const circuit = resolve('heatingcircuit_1' as AnyNodeId) as unknown as HeatingCircuitNode
    // The manifold hangs on the same wall in this scene.
    return connectionSignature(manifold, wall, [{ circuit, wall, children: [] }])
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

  test('any wall of the level can bend the route', () => {
    const { manifold, resolve } = scene()
    const wall = resolve('wall_1' as AnyNodeId) as unknown as WallNode
    const circuit = resolve('heatingcircuit_1' as AnyNodeId) as unknown as HeatingCircuitNode
    const members = [{ circuit, wall, children: [] }]

    expect(connectionSignature(manifold, wall, members, 'a')).not.toBe(
      connectionSignature(manifold, wall, members, 'b'),
    )
  })

  test('a circuit earlier in the series moves the route too', () => {
    const { manifold, resolve } = scene()
    const wall = resolve('wall_1' as AnyNodeId) as unknown as WallNode
    const circuit = HeatingCircuitNode.parse({ id: 'heatingcircuit_1', parentId: 'wall_1' })
    const before = HeatingCircuitNode.parse({ id: 'heatingcircuit_0', parentId: 'wall_0' })
    const self = { circuit, wall, children: [] }

    expect(
      connectionSignature(manifold, wall, [{ circuit: before, wall, children: [] }, self]),
    ).not.toBe(
      connectionSignature(manifold, wall, [
        { circuit: { ...before, connectionCorner: 'bottom-right' }, wall, children: [] },
        self,
      ]),
    )
  })
})

describe('outletOffset', () => {
  test('outlets spread either side of the modelled port', () => {
    expect(outletOffset(0)).toBe(0)
    expect(outletOffset(1)).toBeGreaterThan(0)
    expect(outletOffset(2)).toBeCloseTo(-outletOffset(1), 9)
    expect(outletOffset(3)).toBeCloseTo(2 * outletOffset(1), 9)
  })
})

describe('distance', () => {
  test('is measured in three dimensions', () => {
    expect(distance(point(0, 0, 0), point(3, 4, 0))).toBeCloseTo(5, 9)
    expect(distance(point(0, 0, 0), point(1, 2, 2))).toBeCloseTo(3, 9)
  })
})

/**
 * A level with a U of walls round a room — `a` along +x, `b` down +z, `c` back
 * along −x — so the room is on the front face of all three. Circuits on `a` and
 * `c`, the manifold on `b`.
 */
function room(
  options: {
    manifold?: Record<string, unknown>
    chain?: boolean
    extraWalls?: Array<Record<string, unknown>>
  } = {},
) {
  const wall = (id: string, start: [number, number], end: [number, number], children: string[]) =>
    ({
      id,
      type: 'wall',
      object: 'node',
      parentId: 'level_0',
      visible: true,
      metadata: {},
      children,
      start,
      end,
      height: 2.5,
      thickness: 0.2,
      frontSide: 'unknown',
      backSide: 'unknown',
    }) as unknown as AnyNode

  const extra = (options.extraWalls ?? []).map((over) => ({ ...wall('x', [0, 0], [1, 0], []), ...over }) as AnyNode)
  const level = {
    id: 'level_0',
    type: 'level',
    object: 'node',
    parentId: null,
    children: ['wall_a', 'wall_b', 'wall_c', ...extra.map((w) => w.id)],
  } as unknown as AnyNode

  const first = HeatingCircuitNode.parse({ id: 'heatingcircuit_a', parentId: 'wall_a' })
  const second = HeatingCircuitNode.parse({
    id: 'heatingcircuit_c',
    parentId: 'wall_c',
    feedFrom: options.chain ? first.id : '',
  })
  const manifold = ManifoldNode.parse({
    id: 'heatingmanifold_1',
    parentId: 'wall_b',
    position: [2, 0.8, 0.16],
    ...options.manifold,
  })

  const nodes: Record<string, AnyNode> = {
    level_0: level,
    wall_a: wall('wall_a', [0, 0], [5, 0], [first.id]),
    wall_b: wall('wall_b', [5, 0], [5, 4], [manifold.id]),
    wall_c: wall('wall_c', [5, 4], [0, 4], [second.id]),
    [first.id]: first as unknown as AnyNode,
    [second.id]: second as unknown as AnyNode,
    [manifold.id]: manifold as unknown as AnyNode,
  }
  for (const w of extra) nodes[w.id] = w

  const resolve = (id: AnyNodeId) => nodes[id]
  const childrenOf = (w: WallNode) =>
    (w.children ?? []).map((id) => nodes[id]).filter((n): n is AnyNode => n !== undefined)

  const connect = (circuitId: string, over: Record<string, unknown> = {}) =>
    resolveConnection(
      ConnectionNode.parse({ circuitId, manifoldId: manifold.id, parentId: 'level_0', ...over }),
      resolve,
      childrenOf,
    )

  return { nodes, resolve, childrenOf, manifold, connect }
}

describe('resolveConnection along the walls', () => {
  test('the run goes round the corner instead of across the room', () => {
    const { connect } = room()
    const resolved = connect('heatingcircuit_a')
    const flow = resolved?.routes.flow ?? []

    expect(resolved?.offWalls).toBe(false)
    expect(flow.length).toBeGreaterThan(3)
    // Longer than the straight line it replaces.
    expect(routeLength(flow)).toBeGreaterThan(distance(flow[0] as Point3, flow[flow.length - 1] as Point3))
    // Wall `a` runs along z = 0 and `b` along x = 5; the room is on z > 0,
    // x < 5, and the pipe stays in it.
    for (const p of flow) {
      expect(p.z).toBeGreaterThan(0)
      expect(p.x).toBeLessThan(5)
    }
  })

  test('along the walls it lies at skirting height', () => {
    const { connect, manifold } = room()
    const flow = connect('heatingcircuit_a', { flowLane: 0 })?.routes.flow ?? []
    // The long level stretches are the ones along the walls; the drop from
    // the circuit and the climb to the bar are vertical.
    const long = flow.slice(1).filter((p, i) => {
      const before = flow[i] as Point3
      return Math.abs(p.y - before.y) < 1e-9 && distance(before, p) > 0.5
    })

    expect(long.length).toBeGreaterThan(1)
    for (const p of long) expect(p.y).toBeCloseTo(manifold.skirtingHeight, 9)
  })

  test('flow and return share the walls in different lanes', () => {
    const { connect, manifold } = room()
    const resolved = connect('heatingcircuit_a', { flowLane: 0, returnLane: 1 })
    const circuit = HeatingCircuitNode.parse({})

    const ret = resolved?.routes.ret ?? []
    expect(ret[1]?.y).toBeCloseTo(
      manifold.skirtingHeight + circuit.pipeOuterDiameter + 0.01,
      9,
    )
  })

  test('the runs still start at the circuit and end on the bars', () => {
    const { connect, manifold, resolve } = room()
    const resolved = connect('heatingcircuit_a')
    const ports = manifoldPorts(manifold, resolve('wall_b' as AnyNodeId) as unknown as WallNode, 0)

    const flow = resolved?.routes.flow ?? []
    const ret = resolved?.routes.ret ?? []
    expect(flow[flow.length - 1]).toEqual(ports.flow)
    expect((ret[ret.length - 1] as Point3).y).toBeCloseTo(ports.ret.y, 9)
    // The circuit is on the front of wall `a`, which faces +z.
    expect((flow[0] as Point3).z).toBeCloseTo(pipeDepth(HeatingCircuitNode.parse({}), 0.2), 9)
  })

  test('`direct` draws the straight run', () => {
    const { connect } = room({ manifold: { routing: 'direct' } })
    const resolved = connect('heatingcircuit_a')

    expect(resolved?.routes.flow).toHaveLength(2)
    expect(resolved?.offWalls).toBe(false)
  })

  test('a manifold on a wall the circuit cannot reach falls back to straight, and says so', () => {
    const { nodes, connect } = room({
      extraWalls: [{ id: 'wall_far', start: [20, 20], end: [24, 20], children: ['heatingmanifold_1'] }],
    })
    ;(nodes.heatingmanifold_1 as unknown as { parentId: string }).parentId = 'wall_far'
    const resolved = connect('heatingcircuit_a')

    expect(resolved?.routes.flow).toHaveLength(2)
    expect(resolved?.offWalls).toBe(true)
  })

  test('outlets set the risers of different circuits apart', () => {
    const { connect } = room()
    const one = connect('heatingcircuit_a', { outlet: 0 })?.routes.flow ?? []
    const two = connect('heatingcircuit_a', { outlet: 1 })?.routes.flow ?? []

    const riser = (run: Point3[]) => run[run.length - 2] as Point3
    expect(Math.abs(riser(one).z - riser(two).z)).toBeCloseTo(outletOffset(1), 9)
  })
})

describe('resolveConnection in series', () => {
  test('the first circuit of a series has no Rücklauf of its own', () => {
    const { connect } = room({ chain: true })
    const first = connect('heatingcircuit_a', { chain: ['heatingcircuit_a'], returns: false })

    expect(first?.routes.flow.length).toBeGreaterThan(1)
    expect(first?.routes.ret).toEqual([])
    expect(first?.legs.ret).toBeNull()
  })

  test('the next circuit is fed from the free end of the one before, and returns', () => {
    const { connect, manifold, resolve } = room({ chain: true })
    const first = connect('heatingcircuit_a', { chain: ['heatingcircuit_a'], returns: false })
    const second = connect('heatingcircuit_c', {
      chain: ['heatingcircuit_a', 'heatingcircuit_c'],
      returns: true,
    })
    const ports = manifoldPorts(manifold, resolve('wall_b' as AnyNodeId) as unknown as WallNode, 0)

    const firstFlow = first?.routes.flow ?? []
    const link = second?.routes.flow ?? []
    const ret = second?.routes.ret ?? []

    // The link ends on circuit `a` — at the end its own Vorlauf does not use.
    const linkEnd = link[link.length - 1] as Point3
    expect(linkEnd.z).toBeCloseTo(pipeDepth(HeatingCircuitNode.parse({}), 0.2), 9)
    expect(distance(linkEnd, firstFlow[0] as Point3)).toBeGreaterThan(0.01)
    // And the one Rücklauf of the series is the last circuit's, to the bar.
    expect((ret[ret.length - 1] as Point3).y).toBeCloseTo(ports.ret.y, 9)
  })

  test('a chain naming circuits that are gone connects straight to the manifold', () => {
    const { connect } = room()
    const alone = connect('heatingcircuit_c')
    const orphaned = connect('heatingcircuit_c', {
      chain: ['heatingcircuit_missing', 'heatingcircuit_c'],
    })

    expect(orphaned?.length).toBeCloseTo(alone?.length ?? 0, 9)
  })
})
