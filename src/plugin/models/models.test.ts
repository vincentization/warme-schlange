import { Box3, Vector3 } from 'three'
import { describe, expect, test } from 'vitest'
import {
  MANIFOLD_MOUNTS,
  manifoldModel,
  manifoldModelGeometry,
  manifoldModelSize,
} from './index'

describe('the baked manifold models', () => {
  test.each(MANIFOLD_MOUNTS)('%s decodes to the mesh it says it holds', (mount) => {
    const model = manifoldModel(mount)
    const geometry = manifoldModelGeometry(mount)
    const position = geometry.getAttribute('position')

    expect(position.count).toBe(model.triangles * 3)
    // Resolved to one vertex per corner: that is what makes the shading flat,
    // and flat is what a manifold's edges are.
    expect(geometry.index).toBeNull()
    expect(geometry.getAttribute('normal')).toBeDefined()
  })

  test.each(MANIFOLD_MOUNTS)('%s comes back where it was measured', (mount) => {
    const model = manifoldModel(mount)
    const box = new Box3().setFromBufferAttribute(
      manifoldModelGeometry(mount).getAttribute('position') as never,
    )

    // The quantisation step is a hundredth of a millimetre; anything larger
    // would mean the frame the points were packed into has drifted.
    const tolerance = 1e-5
    expect(box.min.distanceTo(new Vector3(...model.min))).toBeLessThan(tolerance)
    expect(box.max.distanceTo(new Vector3(...model.max))).toBeLessThan(tolerance)
  })

  test.each(MANIFOLD_MOUNTS)('%s stands on the floor of its own frame', (mount) => {
    // Underside at y = 0 is what lets the node be placed by its footprint and
    // a wall unit be lifted by its mounting height alone.
    expect(manifoldModel(mount).min[1]).toBeCloseTo(0, 6)
  })

  test.each(MANIFOLD_MOUNTS)('%s carries Vorlauf above Rücklauf, inside the unit', (mount) => {
    const { ports, min, max } = manifoldModel(mount)

    expect(ports.flow[1]).toBeGreaterThan(ports.ret[1])
    for (const port of [ports.flow, ports.ret]) {
      for (const axis of [0, 1, 2]) {
        expect(port[axis]).toBeGreaterThanOrEqual(min[axis] as number)
        expect(port[axis]).toBeLessThanOrEqual(max[axis] as number)
      }
    }
  })

  test('each call hands out its own geometry, so disposing one keeps the rest', () => {
    const first = manifoldModelGeometry('wall')
    const second = manifoldModelGeometry('wall')

    expect(second).not.toBe(first)
    first.dispose()
    expect(manifoldModelGeometry('wall').getAttribute('position').count).toBe(
      second.getAttribute('position').count,
    )
  })

  test('the floor-standing cabinet is the bigger of the two', () => {
    // The wall unit is a bare manifold in brackets; the floor one is a cabinet
    // around it. Mixing the two up is what this asserts against.
    const [, wallHeight] = manifoldModelSize('wall')
    const [, floorHeight] = manifoldModelSize('floor')
    expect(floorHeight).toBeGreaterThan(wallHeight)
  })
})
