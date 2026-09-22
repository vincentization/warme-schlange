import type { AnyNode, AnyNodeId, GeometryContext } from '@pascal-app/core'
import {
  Color,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector3,
} from 'three'
import { SURFACE_CLEARANCE } from './connection'
import { resolveFloorCircuit } from './floor-resolve'
import { buildTube } from './geometry'
import { KEEPOUT_COLOR } from './keepout'
import type { FloorCircuitNode, FloorKeepOutNode } from './schema'

/**
 * Height the zone is drawn at, m: the host's default slab top, so it lies on the
 * floor of an ordinary room rather than under it.
 */
export const FLOOR_ZONE_HEIGHT = 0.05

/** How far above the floor a zone is drawn, m — enough to beat the slab in the depth buffer. */
const ZONE_LIFT = 0.002

/**
 * The laid floor circuit as a tube on the slab.
 *
 * The node is a child of the level and the planner works in the level's plan,
 * so a point `(u, v)` is simply `(x, z)`. Height is the slab's top face plus
 * the pipe's radius — the pipe lies on the slab, the screed over it is only a
 * number in the heat calculation, as the plaster is on a wall.
 */
export function floorCircuitGeometry(node: FloorCircuitNode, ctx: GeometryContext): Group {
  const group = new Group()
  group.name = 'wandheizung:floor-circuit'

  const resolved = resolveFloorCircuit(node, (id: AnyNodeId) => ctx.resolve(id) as AnyNode | undefined)
  if (!resolved || resolved.circuit.polyline.length < 2) return group

  const y = resolved.elevation + node.pipeOuterDiameter / 2 + SURFACE_CLEARANCE
  const points = resolved.circuit.polyline.map((p) => new Vector3(p.u, y, p.v))
  group.add(buildTube(points, node.pipeOuterDiameter / 2, node.color, 'wandheizung:floor-pipe'))
  return group
}

/**
 * A floor keep-out zone: a translucent amber sheet just above the floor with a
 * solid outline, in the node's own frame — the host places and turns the group.
 * Drawn at level floor height plus a hair; a zone sits in a room, and the room's
 * slab is only a few centimetres thick.
 */
export function floorKeepOutGeometry(node: FloorKeepOutNode): Group {
  const group = new Group()
  group.name = 'wandheizung:floor-keepout'

  const plane = new PlaneGeometry(node.width, node.depth)
  plane.rotateX(-Math.PI / 2)
  const sheet = new Mesh(
    plane,
    new MeshBasicMaterial({
      color: new Color(KEEPOUT_COLOR),
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: DoubleSide,
    }),
  )
  sheet.position.y = FLOOR_ZONE_HEIGHT + ZONE_LIFT
  sheet.name = 'wandheizung:floor-keepout-sheet'
  group.add(sheet)

  const outline = new LineSegments(
    new EdgesGeometry(plane),
    new LineBasicMaterial({ color: new Color(KEEPOUT_COLOR) }),
  )
  outline.position.y = FLOOR_ZONE_HEIGHT + 2 * ZONE_LIFT
  outline.name = 'wandheizung:floor-keepout-outline'
  group.add(outline)

  return group
}
