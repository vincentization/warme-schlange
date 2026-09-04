import type { AnyNode, AnyNodeId, GeometryContext, WallNode } from '@pascal-app/core'
import {
  BufferGeometry,
  Color,
  CurvePath,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineCurve3,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  QuadraticBezierCurve3,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three'
import type { Polyline } from '../calc'
import { resolveCircuit } from './resolve'
import type { HeatingCircuitNode } from './schema'

/** Default when the wall does not state a thickness, m. */
const DEFAULT_WALL_THICKNESS = 0.2

/**
 * Air gap between the wall face and the pipe, m.
 *
 * The pipe is drawn lying *on* the plaster surface, touching it — that is what
 * a wall-heating circuit looks like on site, before it is plastered over. A
 * tube tangent to the wall plane would be coplanar with it along its contact
 * line and flicker (z-fighting), so it is lifted by a hair. It changes only
 * the drawing depth; the thermal calculation still uses the real cover.
 */
const SURFACE_CLEARANCE = 0.001

/** Faces around the tube's circumference. Eight reads round at pipe scale. */
const RADIAL_SEGMENTS = 8

/** Target length of one tube segment along the run, m. */
const SEGMENT_LENGTH = 0.03

/** Floor for very short runs, so a stub is still round. */
const MIN_TUBULAR_SEGMENTS = 24

/** Below this a segment or a turn counts as nothing. */
const EPS = 1e-9

/**
 * Turn the planned pipe run into tube geometry on the wall face.
 *
 * A circuit node is a child of its wall, and Pascal puts a wall's group at the
 * wall's `start`, rotated to run along the wall — the same frame doors and
 * windows are positioned in. So the planner's wall-local `(u, v)` maps straight
 * onto local `(x, y)` here, and only the depth needs choosing: the pipe rests
 * on the chosen face, see `SURFACE_CLEARANCE`.
 */
export function pipeGeometry(node: HeatingCircuitNode, ctx: GeometryContext): Group {
  const group = new Group()
  group.name = 'wandheizung:circuit'

  const resolved = resolveCircuit(
    node,
    (id: AnyNodeId) => ctx.resolve(id) as AnyNode | undefined,
    (wall: WallNode) =>
      (wall.children ?? [])
        .map((id) => ctx.resolve(id as AnyNodeId) as AnyNode | undefined)
        .filter((child): child is AnyNode => child !== undefined),
  )
  if (!resolved || resolved.circuit.polyline.length < 2) return group

  const wall = ctx.parent as unknown as WallNode | null
  const thickness = wall?.thickness ?? DEFAULT_WALL_THICKNESS
  const radius = node.pipeOuterDiameter / 2

  // Centreline of a pipe resting on the plaster surface of the face the user
  // picked: half the wall, then the pipe's own radius on top of it.
  const depth = thickness / 2 + radius + SURFACE_CLEARANCE
  const z = node.side === 'back' ? -depth : depth

  group.add(buildPipe(resolved.circuit.polyline, z, radius, node.color))
  return group
}

/**
 * The pipe as a solid tube, with its ends capped.
 *
 * Sampling is uniform along the run, so bends and straights get the same
 * segment density — at 3 cm a 180° return bend still comes out round, and the
 * cost stays linear in pipe length rather than in vertex count.
 */
function buildPipe(polyline: Polyline, z: number, radius: number, color: string): Group {
  const group = new Group()
  const curve = pipeCurve(polyline, z)
  const segments = Math.max(
    MIN_TUBULAR_SEGMENTS,
    Math.ceil(curve.getLength() / SEGMENT_LENGTH),
  )

  const material = new MeshStandardMaterial({
    color: new Color(color),
    roughness: 0.45,
    metalness: 0.1,
  })

  const tube = new Mesh(new TubeGeometry(curve, segments, radius, RADIAL_SEGMENTS, false), material)
  tube.name = 'wandheizung:pipe'
  group.add(tube)

  // A tube is an open cylinder: without caps you look into the hollow ends
  // where the circuit runs off to the manifold.
  const cap = new SphereGeometry(radius, RADIAL_SEGMENTS, RADIAL_SEGMENTS)
  for (const end of [curve.getPoint(0), curve.getPoint(1)]) {
    const sphere = new Mesh(cap, material)
    sphere.position.copy(end)
    sphere.name = 'wandheizung:pipe-end'
    group.add(sphere)
  }

  return group
}

/**
 * The pipe centreline as a smooth curve at depth `z`.
 *
 * The planner returns square corners — a run up, a step across, a run down.
 * Real pipe cannot do that, so every corner is rounded into the longest bend
 * the two adjacent segments allow: cut back half of the shorter one and sweep
 * a quadratic through the corner, which meets both straights tangentially. On
 * a meander that consumes the whole step between two runs and the turn comes
 * out as the 180° bend it is on the wall, with the spacing as its diameter.
 */
function pipeCurve(polyline: Polyline, z: number): CurvePath<Vector3> {
  // Drop points repeating the one before them: a zero-length segment has no
  // direction, and the corner maths below divides by its length.
  const points: Vector3[] = []
  for (const point of polyline) {
    const next = new Vector3(point.u, point.v, z)
    const last = points[points.length - 1]
    if (!last || last.distanceTo(next) > EPS) points.push(next)
  }

  const path = new CurvePath<Vector3>()
  let cursor = points[0] as Vector3

  for (let i = 1; i < points.length - 1; i++) {
    const previous = points[i - 1] as Vector3
    const corner = points[i] as Vector3
    const next = points[i + 1] as Vector3

    const incoming = new Vector3().subVectors(corner, previous)
    const outgoing = new Vector3().subVectors(next, corner)
    const lengthIn = incoming.length()
    const lengthOut = outgoing.length()
    if (lengthIn < EPS || lengthOut < EPS) continue

    incoming.divideScalar(lengthIn)
    outgoing.divideScalar(lengthOut)
    // Collinear: no corner to round, the straight simply carries on.
    if (incoming.distanceToSquared(outgoing) < EPS) continue

    const cut = Math.min(lengthIn, lengthOut) / 2
    const enter = corner.clone().addScaledVector(incoming, -cut)
    const leave = corner.clone().addScaledVector(outgoing, cut)

    if (cursor.distanceTo(enter) > EPS) path.add(new LineCurve3(cursor, enter))
    path.add(new QuadraticBezierCurve3(enter, corner, leave))
    cursor = leave
  }

  const last = points[points.length - 1] as Vector3
  if (cursor.distanceTo(last) > EPS) path.add(new LineCurve3(cursor, last))
  return path
}

/**
 * Marker box for the manifold. Deliberately plain — it exists so the manifold
 * position is visible in the scene and persists with the project.
 */
export function manifoldGeometry(node: { size: [number, number, number] }): Group {
  const group = new Group()
  const [width, height, depth] = node.size
  const hw = width / 2
  const hd = depth / 2

  const corners: Array<[number, number]> = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ]

  // Each pair of consecutive numbers is one segment: bottom ring, top ring,
  // and the four uprights.
  const positions: number[] = []
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i] as [number, number]
    const [bx, bz] = corners[(i + 1) % 4] as [number, number]
    positions.push(ax, 0, az, bx, 0, bz)
    positions.push(ax, height, az, bx, height, bz)
    positions.push(ax, 0, az, ax, height, az)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  const material = new LineBasicMaterial({ color: new Color('#c8452e') })
  material.toneMapped = false

  const box = new LineSegments(geometry, material)
  box.name = 'wandheizung:manifold'
  group.add(box)
  return group
}
