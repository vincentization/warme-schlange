import type { AnyNode, AnyNodeId, GeometryContext, WallNode } from '@pascal-app/core'
import { Box3, Mesh } from 'three'
import { describe, expect, test } from 'vitest'
import { pipeGeometry } from './geometry'
import { HeatingCircuitNode } from './schema'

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

const boundsOf = (over: Record<string, unknown> = {}) => {
  const box = new Box3()
  for (const mesh of meshes(over)) box.expandByObject(mesh)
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
})
