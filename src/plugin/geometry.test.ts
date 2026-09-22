import {
  type AnyNode,
  type AnyNodeId,
  DEFAULT_WALL_THICKNESS,
  type GeometryContext,
  type WallNode,
} from '@pascal-app/core'
import { Box3, Mesh, Vector3 } from 'three'
import { describe, expect, test } from 'vitest'
import { manifoldPorts } from './connection'
import { connectionGeometry, manifoldGeometry, pipeCurve, pipeGeometry } from './geometry'
import { manifoldModel, manifoldModelSize } from './models'
import { ConnectionNode, HeatingCircuitNode, ManifoldNode } from './schema'

const THICKNESS = 0.2

/** One bare wall, plus the context `def.geometry` is handed for a child of it. */
function context(wallOver: Partial<WallNode> = {}): GeometryContext {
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
    thickness: THICKNESS,
    frontSide: 'unknown',
    backSide: 'unknown',
    ...wallOver,
  } as unknown as WallNode

  return {
    resolve: (id: AnyNodeId) => (id === 'wall_1' ? (wall as unknown as AnyNode) : undefined),
    children: [],
    siblings: [],
    parent: wall as unknown as AnyNode,
  } as unknown as GeometryContext
}

const circuit = (over: Record<string, unknown> = {}) =>
  HeatingCircuitNode.parse({ parentId: 'wall_1', ...over }) as HeatingCircuitNode

const meshes = (over: Record<string, unknown> = {}, wallOver: Partial<WallNode> = {}) => {
  const found: Mesh[] = []
  pipeGeometry(circuit(over), context(wallOver)).traverse((child) => {
    if (child instanceof Mesh) found.push(child)
  })
  return found
}

const boundsOf = (over: Record<string, unknown> = {}, wallOver: Partial<WallNode> = {}) => {
  const box = new Box3()
  for (const mesh of meshes(over, wallOver)) box.expandByObject(mesh)
  return box
}

describe('pipeGeometry', () => {
  test('draws the run as a solid tube, with both ends capped', () => {
    const found = meshes()

    const tube = found.find((mesh) => mesh.name === 'wandheizung:pipe')
    expect(tube).toBeDefined()
    expect(tube?.geometry.type).toBe('TubeGeometry')
    expect(found.filter((mesh) => mesh.name === 'wandheizung:pipe-end')).toHaveLength(2)
  })

  test('the tube is as thick as the pipe', () => {
    const box = boundsOf({ pipeOuterDiameter: 0.02 })
    expect(box.max.z - box.min.z).toBeCloseTo(0.02, 3)
  })

  test('it rests on the wall face rather than floating in front of it', () => {
    const face = THICKNESS / 2
    const box = boundsOf()

    // The near surface touches the plaster, bar the anti-z-fighting hair.
    expect(box.min.z).toBeGreaterThan(face)
    expect(box.min.z - face).toBeLessThan(0.002)
  })

  test('a wall without a stated thickness uses the host fallback, not a wider guess', () => {
    // The wall mesh is built with `DEFAULT_WALL_THICKNESS`; reading it any
    // other way leaves the pipe hanging in mid-air in front of the face.
    const face = DEFAULT_WALL_THICKNESS / 2
    const box = boundsOf({}, { thickness: undefined })

    expect(box.min.z).toBeGreaterThan(face)
    expect(box.min.z - face).toBeLessThan(0.002)
  })

  test('wallOffset stands the pipe off the face by exactly that much', () => {
    const offset = 0.02
    const near = boundsOf().min.z
    const stood = boundsOf({ wallOffset: offset }).min.z

    expect(stood - near).toBeCloseTo(offset, 6)
  })

  test('the back side mirrors it onto the other face', () => {
    const box = boundsOf({ side: 'back' })
    expect(box.max.z).toBeLessThan(-THICKNESS / 2)
    expect(Math.abs(box.max.z) - THICKNESS / 2).toBeLessThan(0.002)
  })

  test('rounding the corners does not push pipe past the laid area', () => {
    const radius = HeatingCircuitNode.parse({ parentId: 'wall_1' }).pipeOuterDiameter / 2
    const box = boundsOf()

    // The planner keeps its centreline inside a 0.1 m margin on a 5 × 2.5 wall;
    // the drawn tube may exceed that by its own radius, and by nothing else.
    // Slack because vertices come back through a float32 buffer.
    const slack = 1e-6
    expect(box.min.x).toBeGreaterThanOrEqual(0.1 - radius - slack)
    expect(box.max.x).toBeLessThanOrEqual(4.9 + radius + slack)
    expect(box.min.y).toBeGreaterThanOrEqual(0.1 - radius - slack)
    expect(box.max.y).toBeLessThanOrEqual(2.4 + radius + slack)
  })

  test('a node without a wall parent draws nothing', () => {
    const group = pipeGeometry(circuit({ parentId: null }), context())
    expect(group.children).toHaveLength(0)
  })

  test.each(['vertical', 'horizontal'] as const)(
    '%s runs stay on the wall face rather than off its edge',
    (runDirection) => {
      const box = boundsOf({ runDirection })
      // Wall is 5 m long, 2.5 m high, laid with the default 0.1 m margin; the
      // tube adds its own radius at each end.
      expect(box.min.x).toBeGreaterThan(0.1 - 0.01)
      expect(box.max.x).toBeLessThan(4.9 + 0.01)
      expect(box.min.y).toBeGreaterThan(0.1 - 0.01)
      expect(box.max.y).toBeLessThan(2.4 + 0.01)
    },
  )

  test('a horizontal layout covers the same face as a vertical one', () => {
    // Which way the runs go is a property of the polyline and is tested there.
    // What matters here is that turning the pattern still fills the face rather
    // than leaving a strip of it bare — to within one run spacing, since the
    // runs are centred across the field and only the ends are pinned to it.
    const upright = boundsOf({ runDirection: 'vertical' })
    const across = boundsOf({ runDirection: 'horizontal' })
    const spacing = 0.15

    for (const axis of ['x', 'y'] as const) {
      expect(Math.abs(across.min[axis] - upright.min[axis])).toBeLessThan(spacing)
      expect(Math.abs(across.max[axis] - upright.max[axis])).toBeLessThan(spacing)
    }
  })

})

/** The same wall, with a circuit on it and a manifold hanging further along. */
function connectionContext(manifoldOver: Record<string, unknown> = {}) {
  const base = context()
  const circuit = HeatingCircuitNode.parse({ id: 'heatingcircuit_1', parentId: 'wall_1' })
  const manifold = ManifoldNode.parse({
    id: 'heatingmanifold_1',
    parentId: 'wall_1',
    position: [4, 1, 0.16],
    ...manifoldOver,
  })

  const ctx = {
    ...base,
    parent: null,
    resolve: (id: AnyNodeId) => {
      if ((id as string) === circuit.id) return circuit as unknown as AnyNode
      if ((id as string) === manifold.id) return manifold as unknown as AnyNode
      return base.resolve(id)
    },
  } as unknown as GeometryContext

  const node = ConnectionNode.parse({
    parentId: 'level_0',
    circuitId: circuit.id,
    manifoldId: manifold.id,
  })

  return { ctx, node, manifold }
}

describe('connectionGeometry', () => {
  test('draws a Vorlauf and a Rücklauf, each as a capped tube', () => {
    const { ctx, node } = connectionContext()
    const found: Mesh[] = []
    connectionGeometry(node, ctx).traverse((child) => {
      if (child instanceof Mesh) found.push(child)
    })

    expect(found.filter((mesh) => mesh.name === 'wandheizung:flow')).toHaveLength(1)
    expect(found.filter((mesh) => mesh.name === 'wandheizung:return')).toHaveLength(1)
    expect(found.filter((mesh) => mesh.name.endsWith('-end'))).toHaveLength(4)
  })

  test('the runs reach from the circuit to the manifold bars', () => {
    const { ctx, node, manifold } = connectionContext()
    const box = new Box3()
    connectionGeometry(node, ctx).traverse((child) => {
      if (child instanceof Mesh) box.expandByObject(child)
    })

    // Circuit and manifold hang on the same wall, which runs along x through
    // the origin — so the run stretches along x to where the unit is, at 4 m.
    const wall = ctx.resolve('wall_1' as AnyNodeId) as unknown as WallNode
    const ports = manifoldPorts(manifold, wall, 0)
    expect(box.max.x).toBeGreaterThanOrEqual(ports.flow.x - 0.05)
    expect(box.max.y).toBeGreaterThanOrEqual(ports.flow.y - 0.05)
  })

  test('a circuit in the middle of a series draws its Vorlauf only', () => {
    const { ctx, node } = connectionContext()
    const found: Mesh[] = []
    connectionGeometry({ ...node, chain: [node.circuitId], returns: false }, ctx).traverse(
      (child) => {
        if (child instanceof Mesh) found.push(child)
      },
    )

    expect(found.filter((mesh) => mesh.name === 'wandheizung:flow')).toHaveLength(1)
    expect(found.filter((mesh) => mesh.name === 'wandheizung:return')).toHaveLength(0)
  })

  test('a connection whose manifold is gone draws nothing', () => {
    const { ctx } = connectionContext()
    const orphan = ConnectionNode.parse({
      circuitId: 'heatingcircuit_1',
      manifoldId: 'heatingmanifold_missing',
    })
    expect(connectionGeometry(orphan, ctx).children).toHaveLength(0)
  })
})

describe('pipeCurve', () => {
  // Two long legs meeting at a right angle, like a pipe round a room corner.
  const corner = [new Vector3(0, 0, 0), new Vector3(4, 0, 0), new Vector3(4, 0, 3)]

  test('left alone, a corner is rounded into the longest bend the legs allow', () => {
    const curve = pipeCurve(corner)
    // Half of the 3 m leg is cut back: the bow passes far inside the corner.
    const mid = curve.getPointAt(4 / 7)
    expect(mid.distanceTo(new Vector3(4, 0, 0))).toBeGreaterThan(0.3)
  })

  test('capped, it is a pipe bend at the corner and straight everywhere else', () => {
    const curve = pipeCurve(corner, 0.08)
    expect(curve.getLength()).toBeGreaterThan(7 - 0.05)
    expect(curve.getPointAt(0.25).z).toBeCloseTo(0, 9)
    expect(curve.getPointAt(0.75).x).toBeCloseTo(4, 9)
  })
})

describe('manifoldGeometry', () => {
  test('marks the two bars the connection pipes run to', () => {
    const manifold = ManifoldNode.parse({})
    const dots: Mesh[] = []
    manifoldGeometry(manifold).traverse((child) => {
      if (child instanceof Mesh) dots.push(child)
    })

    const flow = dots.find((dot) => dot.name === 'wandheizung:manifold-flow')
    const ret = dots.find((dot) => dot.name === 'wandheizung:manifold-return')
    expect(flow).toBeDefined()
    expect(ret).toBeDefined()
    // Vorlauf above Rücklauf, and both on the unit rather than beside it.
    expect(flow?.position.y).toBeGreaterThan(ret?.position.y ?? 0)
    expect(flow?.position.y).toBeLessThan(manifoldModelSize(manifold.mount)[1])
    expect(ret?.position.y).toBeGreaterThan(0)
  })

  test.each(['wall', 'floor'] as const)('%s mounting draws that unit, not a box', (mount) => {
    const body = manifoldBody(ManifoldNode.parse({ mount }))

    expect(body).toBeDefined()
    expect(body?.geometry.getAttribute('position').count).toBe(manifoldModel(mount).triangles * 3)
  })

  test('switching the mounting swaps the unit under it', () => {
    const brackets = manifoldBody(ManifoldNode.parse({ mount: 'wall' }))
    const cabinet = manifoldBody(ManifoldNode.parse({ mount: 'floor' }))

    const size = (body?: Mesh) => new Box3().setFromObject(body as Mesh).getSize(new Vector3())
    expect(size(cabinet).y).toBeGreaterThan(size(brackets).y)
  })

  test.each(['wall', 'floor'] as const)('%s is drawn on its own underside', (mount) => {
    // Nothing is placed in the geometry: the node hangs on a wall and its
    // position carries the height. So the drawing starts at its own zero, and
    // the same builder serves a unit at working height and a cabinet on the
    // floor.
    const box = new Box3().setFromObject(manifoldGeometry(ManifoldNode.parse({ mount })))
    expect(box.min.y).toBeCloseTo(0, 6)
  })
})

/** The unit's own mesh, without the two bar markers around it. */
function manifoldBody(node: ManifoldNode): Mesh | undefined {
  let found: Mesh | undefined
  manifoldGeometry(node).traverse((child) => {
    if (child instanceof Mesh && child.name === 'wandheizung:manifold-body') found = child
  })
  return found
}
