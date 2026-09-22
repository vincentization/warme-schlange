import {
  type AnyNode,
  type AnyNodeId,
  DEFAULT_WALL_THICKNESS,
  type GeometryContext,
  getWallThickness,
  type WallNode,
} from '@pascal-app/core'
import {
  Color,
  CurvePath,
  Group,
  LineCurve3,
  Mesh,
  MeshStandardMaterial,
  QuadraticBezierCurve3,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three'
import type { Polyline } from '../calc'
import {
  type ConnectionRoutes,
  FLOW_COLOR,
  manifoldPortsLocal,
  pipeDepth,
  type Point3,
  resolveConnection,
  RETURN_COLOR,
} from './connection'
import { manifoldModelGeometry } from './models'
import { resolveCircuit } from './resolve'
import type { ConnectionNode, HeatingCircuitNode, ManifoldNode } from './schema'

/** Faces around the tube's circumference. Eight reads round at pipe scale. */
const RADIAL_SEGMENTS = 8

/** Target length of one tube segment along the run, m. */
const SEGMENT_LENGTH = 0.03

/** Floor for very short runs, so a stub is still round. */
const MIN_TUBULAR_SEGMENTS = 24

/** Radius of the dot marking a manifold bar, m. */
const PORT_MARKER_RADIUS = 0.02

/** Nickel-plated brass, which is what a manifold is made of. */
const MANIFOLD_COLOR = '#b9bec6'

/**
 * Bend radius of a connection pipe at a corner, as a multiple of its outer
 * diameter — what a multilayer composite pipe is bent to by hand or spring.
 */
const CONNECTION_BEND_FACTOR = 5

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
  // Through the host's own accessor, so a wall that states no thickness gets
  // the same fallback the wall mesh is built with — read it as anything else
  // and the pipe floats in front of the face by half the difference.
  const thickness = wall ? getWallThickness(wall) : DEFAULT_WALL_THICKNESS
  const radius = node.pipeOuterDiameter / 2

  // The connection pipes start where this run ends, so both read the depth
  // from the same place — see `pipeDepth`.
  const z = pipeDepth(node, thickness)

  group.add(buildPipe(resolved.circuit.polyline, z, radius, node.color))
  return group
}

/**
 * The two runs from a circuit to the manifold, drawn in level coordinates.
 *
 * Vorlauf red, Rücklauf blue, as the trade draws them — the circuit's own hue
 * stays on the meander, where it tells circuits apart. Both runs are as thick
 * as the circuit's pipe, because they are the same pipe.
 */
export function connectionGeometry(node: ConnectionNode, ctx: GeometryContext): Group {
  const group = new Group()
  group.name = 'wandheizung:connection'

  const resolved = resolveConnection(
    node,
    (id: AnyNodeId) => ctx.resolve(id) as AnyNode | undefined,
    (wall: WallNode) =>
      (wall.children ?? [])
        .map((id) => ctx.resolve(id as AnyNodeId) as AnyNode | undefined)
        .filter((child): child is AnyNode => child !== undefined),
  )
  if (!resolved) return group

  const runs: Array<[keyof ConnectionRoutes, string, string]> = [
    ['flow', FLOW_COLOR, 'wandheizung:flow'],
    ['ret', RETURN_COLOR, 'wandheizung:return'],
  ]
  // A pipe round a wall corner bends like a pipe, not like a meander turn —
  // see `pipeCurve`.
  const bend = CONNECTION_BEND_FACTOR * resolved.radius * 2
  for (const [key, color, name] of runs) {
    // A circuit in the middle of a series has no Rücklauf of its own.
    if (resolved.routes[key].length < 2) continue
    const points = resolved.routes[key].map((p: Point3) => new Vector3(p.x, p.y, p.z))
    group.add(buildTube(points, resolved.radius, color, name, bend))
  }

  return group
}

/**
 * The pipe as a solid tube, with its ends capped.
 *
 * Sampling is uniform along the run, so bends and straights get the same
 * segment density — at 3 cm a 180° return bend still comes out round, and the
 * cost stays linear in pipe length rather than in vertex count.
 */
export function buildTube(
  points: Vector3[],
  radius: number,
  color: string,
  name: string,
  maxCut = Number.POSITIVE_INFINITY,
): Group {
  const group = new Group()
  const curve = pipeCurve(points, maxCut)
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
  tube.name = name
  group.add(tube)

  // A tube is an open cylinder: without caps you look into the hollow ends
  // where the circuit runs off to the manifold.
  const cap = new SphereGeometry(radius, RADIAL_SEGMENTS, RADIAL_SEGMENTS)
  for (const end of [curve.getPoint(0), curve.getPoint(1)]) {
    const sphere = new Mesh(cap, material)
    sphere.position.copy(end)
    sphere.name = `${name}-end`
    group.add(sphere)
  }

  return group
}

/** The laid meander: a wall-local polyline, all of it at the same depth. */
function buildPipe(polyline: Polyline, z: number, radius: number, color: string): Group {
  return buildTube(
    polyline.map((point) => new Vector3(point.u, point.v, z)),
    radius,
    color,
    'wandheizung:pipe',
  )
}

/**
 * The pipe centreline as a smooth curve.
 *
 * The planner returns square corners — a run up, a step across, a run down.
 * Real pipe cannot do that, so every corner is rounded into the longest bend
 * the two adjacent segments allow: cut back half of the shorter one and sweep
 * a quadratic through the corner, which meets both straights tangentially. On
 * a meander that consumes the whole step between two runs and the turn comes
 * out as the 180° bend it is on the wall, with the spacing as its diameter.
 *
 * A connection run along the walls is the opposite case: its legs are metres
 * long, and half the shorter one would round a room corner into a bow the size
 * of a sofa. `maxCut` caps the cut-back there, so the corner comes out as the
 * bend radius the pipe actually has.
 */
export function pipeCurve(
  source: Vector3[],
  maxCut = Number.POSITIVE_INFINITY,
): CurvePath<Vector3> {
  // Drop points repeating the one before them: a zero-length segment has no
  // direction, and the corner maths below divides by its length.
  const points: Vector3[] = []
  for (const next of source) {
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

    const cut = Math.min(Math.min(lengthIn, lengthOut) / 2, maxCut)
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
 * The manifold itself: the bracket-mounted set or the cabinet, whichever the
 * node's `mount` asks for.
 *
 * The mesh comes out of `plugin/models` — the two example units, baked from
 * their STL exports into a compact indexed net. Drawing the real thing rather
 * than a box is not decoration: the cabinet is 0.51 × 0.70 m and 0.12 m deep,
 * and whether that fits between a door and a corner is a question the plan has
 * to be able to answer.
 *
 * Nothing is placed here. The model is baked with its origin centred over the
 * footprint, its underside on `y = 0` and its front towards `+z`, and the node
 * carries the rest: it is a child of its wall, positioned in the wall's frame
 * and turned half round on the back face. Height included — the cabinet's zero
 * puts it on the floor, the wall unit's is how high it hangs.
 */
export function manifoldGeometry(node: Pick<ManifoldNode, 'mount'>): Group {
  const group = new Group()
  group.name = 'wandheizung:manifold'

  const body = new Mesh(
    manifoldModelGeometry(node.mount),
    new MeshStandardMaterial({ color: new Color(MANIFOLD_COLOR), metalness: 0.6, roughness: 0.4 }),
  )
  body.name = 'wandheizung:manifold-body'
  body.castShadow = true
  body.receiveShadow = true
  group.add(body)

  // The two bars the connection pipes run to, so it is visible where they
  // attach and which one is which.
  const ports = manifoldPortsLocal(node)
  const marker = new SphereGeometry(PORT_MARKER_RADIUS, 12, 12)
  for (const [port, color, name] of [
    [ports.flow, FLOW_COLOR, 'wandheizung:manifold-flow'],
    [ports.ret, RETURN_COLOR, 'wandheizung:manifold-return'],
  ] as Array<[typeof ports.flow, string, string]>) {
    const dot = new Mesh(marker, new MeshStandardMaterial({ color: new Color(color) }))
    dot.position.set(port.x, port.y, port.z)
    dot.name = name
    group.add(dot)
  }

  return group
}
