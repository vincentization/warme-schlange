import {
  type AnyNode,
  type AnyNodeId,
  getWallThickness,
  spatialGridManager,
  type WallNode,
} from '@pascal-app/core'
import { manifoldModel } from './models'
import { resolveCircuit } from './resolve'
import type { ConnectionNode, HeatingCircuitNode, ManifoldNode } from './schema'
import { wallSignature } from './wall-adapter'

/** A point in a 3-D frame, metres, `y` up. */
export type Point3 = { x: number; y: number; z: number }

/** Below this a length counts as nothing — 0.1 mm, as in `calc/area`. */
const EPS = 1e-4

/**
 * Anti-z-fighting hair between the wall face and the pipe, m.
 *
 * The pipe is drawn lying *on* the plaster surface, touching it — that is what
 * a wall-heating circuit looks like on site, before it is plastered over. A
 * tube tangent to the wall plane would be coplanar with it along its contact
 * line and flicker (z-fighting), so it is lifted by a hair. Anything more than
 * that is the circuit's own `wallOffset`, which the user sets. Neither changes
 * the thermal calculation, which still uses the real cover.
 */
export const SURFACE_CLEARANCE = 0.001

/** Vorlauf and Rücklauf, in the colours the trade draws them in. */
export const FLOW_COLOR = '#d1453b'
export const RETURN_COLOR = '#3d7fd6'


/**
 * Signed depth of the pipe centreline in the wall's local frame, m.
 *
 * Half the wall, the pipe's own radius on top of it, plus whatever stand-off
 * the circuit asks for (rail or clip thickness, normally none) — negative when
 * the circuit is laid on the back face.
 */
export function pipeDepth(
  circuit: Pick<HeatingCircuitNode, 'pipeOuterDiameter' | 'wallOffset' | 'side'>,
  thickness: number,
): number {
  const depth =
    thickness / 2 + circuit.pipeOuterDiameter / 2 + SURFACE_CLEARANCE + Math.max(0, circuit.wallOffset)
  return circuit.side === 'back' ? -depth : depth
}

/**
 * Where a wall sits inside its level: its `start` corner and the direction it
 * runs in. Pascal places a wall's group at `start`, rotated to run along the
 * wall, and lifts it onto whatever slab it stands on — so this frame is the
 * exact mapping from the wall-local `(u, v)` the planner works in to the level
 * coordinates a sibling node is drawn in.
 */
export type WallFrame = { origin: Point3; cos: number; sin: number }

export function wallFrame(wall: Pick<WallNode, 'start' | 'end'>, elevation: number): WallFrame {
  const dx = wall.end[0] - wall.start[0]
  const dz = wall.end[1] - wall.start[1]
  const length = Math.hypot(dx, dz)
  return {
    origin: { x: wall.start[0], y: elevation, z: wall.start[1] },
    cos: length > EPS ? dx / length : 1,
    sin: length > EPS ? dz / length : 0,
  }
}

/** Wall-local `(u, v, depth)` → level coordinates. */
export function toLevel(frame: WallFrame, point: Point3): Point3 {
  return {
    x: frame.origin.x + point.x * frame.cos - point.z * frame.sin,
    y: frame.origin.y + point.y,
    z: frame.origin.z + point.x * frame.sin + point.z * frame.cos,
  }
}

/**
 * Height of a wall's group above its level's floor, m.
 *
 * Read through the host's own spatial grid, the same source the wall mesh is
 * placed with — a wall standing on a raised slab is lifted by it, and reading
 * it any other way would leave the connection pipe hanging below the circuit.
 */
export function wallElevation(wall: WallNode): number {
  if (!wall.parentId) return 0
  return spatialGridManager.getSlabElevationForWall(
    wall.parentId,
    wall.start,
    wall.end,
    wall.curveOffset ?? 0,
    wall.thickness,
  )
}

/** The manifold's two bars. */
export type ManifoldPorts = { flow: Point3; ret: Point3 }

/**
 * The bars in the unit's own frame — read straight off the model that is drawn.
 *
 * Both models are baked with their bar axes measured out of the CAD geometry
 * (see `scripts/bake-manifold-models.mjs`), so the pipe arrives where the pipe
 * arrives on the real thing rather than at a point picked to look right.
 */
export function manifoldPortsLocal(manifold: Pick<ManifoldNode, 'mount'>): ManifoldPorts {
  const { ports } = manifoldModel(manifold.mount)
  const place = ([x, y, z]: readonly [number, number, number]): Point3 => ({ x, y, z })
  return { flow: place(ports.flow), ret: place(ports.ret) }
}

/**
 * The bars in the frame of the wall the manifold hangs on.
 *
 * Two steps, and the manifold is a child of the wall so they are exactly the
 * node's own transform: turn by its `y` rotation — the only axis it has, half a
 * turn on the back face — then shift by its wall-local position.
 */
export function manifoldPortsOnWall(
  manifold: Pick<ManifoldNode, 'position' | 'rotation' | 'mount'>,
): ManifoldPorts {
  const local = manifoldPortsLocal(manifold)
  const angle = manifold.rotation[1]
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const place = (p: Point3): Point3 => ({
    x: manifold.position[0] + p.x * cos + p.z * sin,
    y: manifold.position[1] + p.y,
    z: manifold.position[2] - p.x * sin + p.z * cos,
  })
  return { flow: place(local.flow), ret: place(local.ret) }
}

/**
 * The bars in the coordinates of the level, where the connection pipes are
 * drawn.
 *
 * The manifold hangs on a wall, so getting there is the same move the circuit
 * ends make: out of the wall-local frame and into the level, through the wall's
 * own placement. One helper, used for both ends of every connection.
 */
export function manifoldPorts(
  manifold: Pick<ManifoldNode, 'position' | 'rotation' | 'mount'>,
  wall: Pick<WallNode, 'start' | 'end'>,
  elevation: number,
): ManifoldPorts {
  const onWall = manifoldPortsOnWall(manifold)
  const frame = wallFrame(wall, elevation)
  return { flow: toLevel(frame, onWall.flow), ret: toLevel(frame, onWall.ret) }
}

export const distance = (a: Point3, b: Point3): number =>
  Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)

/** Length of a run, m. */
export const routeLength = (points: Point3[]): number => {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    total += distance(points[i - 1] as Point3, points[i] as Point3)
  }
  return total
}

/** One circuit's pair of runs to the manifold. */
export type ConnectionRoutes = { flow: Point3[]; ret: Point3[] }

/**
 * Join a circuit's two ends to the manifold's two bars, on the shortest route.
 *
 * Shortest means two things here. Each run is a straight line — nothing beats
 * it for length, and the pipe is a flexible one that is pulled the way it lies.
 * And the pairing is free: a meander flows either way round, so the end nearer
 * the Vorlauf bar becomes the Vorlauf, whichever end of the run it is. The two
 * bars sit at different heights, so the choice is not always the obvious one.
 */
export function connectionRoutes(ends: [Point3, Point3], ports: ManifoldPorts): ConnectionRoutes {
  const [a, b] = ends
  const asLaid = distance(a, ports.flow) + distance(b, ports.ret)
  const swapped = distance(b, ports.flow) + distance(a, ports.ret)
  return swapped < asLaid
    ? { flow: [b, ports.flow], ret: [a, ports.ret] }
    : { flow: [a, ports.flow], ret: [b, ports.ret] }
}

export type ResolvedConnection = {
  routes: ConnectionRoutes
  /** Pipe radius, m — the circuit's, so both ends of a joint match. */
  radius: number
  /** Vorlauf plus Rücklauf, m. */
  length: number
}

/**
 * Route one connection node: circuit ends out of the wall frame, manifold bars
 * out of the manifold frame, both into the level both nodes are drawn in.
 *
 * Returns `null` whenever anything it depends on is missing or the circuit came
 * out empty — a connection with nothing to connect draws nothing.
 */
export function resolveConnection(
  connection: Pick<ConnectionNode, 'circuitId' | 'manifoldId'>,
  resolve: (id: AnyNodeId) => AnyNode | undefined,
  childrenOf: (wall: WallNode) => AnyNode[],
): ResolvedConnection | null {
  const circuit = resolve(connection.circuitId as AnyNodeId) as unknown as
    | HeatingCircuitNode
    | undefined
  const manifold = resolve(connection.manifoldId as AnyNodeId) as unknown as
    | ManifoldNode
    | undefined
  if (!circuit || !manifold || !circuit.parentId || !manifold.parentId) return null

  const wall = resolve(circuit.parentId as AnyNodeId) as unknown as WallNode | undefined
  if (!wall || wall.type !== 'wall') return null

  // The manifold hangs on a wall of its own, which need not be this one.
  const manifoldWall = resolve(manifold.parentId as AnyNodeId) as unknown as WallNode | undefined
  if (!manifoldWall || manifoldWall.type !== 'wall') return null

  const resolved = resolveCircuit(circuit, resolve, childrenOf)
  const polyline = resolved?.circuit.polyline ?? []
  if (polyline.length < 2) return null

  const first = polyline[0] as { u: number; v: number }
  const last = polyline[polyline.length - 1] as { u: number; v: number }
  const depth = pipeDepth(circuit, getWallThickness(wall))
  const frame = wallFrame(wall, wallElevation(wall))

  const ends: [Point3, Point3] = [
    toLevel(frame, { x: first.u, y: first.v, z: depth }),
    toLevel(frame, { x: last.u, y: last.v, z: depth }),
  ]

  const routes = connectionRoutes(
    ends,
    manifoldPorts(manifold, manifoldWall, wallElevation(manifoldWall)),
  )
  return {
    routes,
    radius: circuit.pipeOuterDiameter / 2,
    length: routeLength(routes.flow) + routeLength(routes.ret),
  }
}

/**
 * Everything that moves a connection pipe, as one string.
 *
 * A connection is drawn in level coordinates, so unlike a circuit it does not
 * ride its wall's frame — a wall that only *moves* still leaves it behind.
 * Hence the wall's placement is in here alongside its shape, and so is the
 * manifold's, and the circuit fields that decide where the run ends up.
 */
export function connectionSignature(
  manifold: ManifoldNode,
  manifoldWall: WallNode | undefined,
  circuit: HeatingCircuitNode,
  wall: WallNode,
  children: AnyNode[],
): string {
  return [
    manifold.position.join(','),
    manifold.rotation.join(','),
    manifold.mount,
    // The manifold rides its own wall, so that wall's placement moves it.
    manifoldWall?.start.join(',') ?? '',
    manifoldWall?.end.join(',') ?? '',
    wall.start.join(','),
    wall.end.join(','),
    wall.curveOffset ?? 0,
    wallSignature(wall, children),
    circuit.side,
    circuit.wallOffset,
    circuit.spacing,
    circuit.pattern,
    circuit.runDirection,
    circuit.connectionCorner,
    circuit.edgeMargin,
    circuit.maxCircuitLength,
    circuit.stripIndex,
    circuit.stripCount,
    circuit.pipeOuterDiameter,
  ].join(';')
}
