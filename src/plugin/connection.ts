import {
  type AnyNode,
  type AnyNodeId,
  getWallThickness,
  spatialGridManager,
  type WallNode,
} from '@pascal-app/core'
import { type RouteLeg, routeAlongWalls, type WallFace, type WallGraph, type WallPoint } from '../calc'
import { resolveFloorCircuit } from './floor-resolve'
import { manifoldModel } from './models'
import { resolveCircuit } from './resolve'
import {
  CIRCUIT_KIND,
  type ConnectionNode,
  DEFAULT_SKIRTING_HEIGHT,
  FLOOR_CIRCUIT_KIND,
  type FloorCircuitNode,
  type HeatingCircuitNode,
  type ManifoldNode,
} from './schema'
import { wallSignature } from './wall-adapter'
import { levelWallGraph, levelWalls } from './walls'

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

/** Clear gap between two connection pipes stacked on the same wall, m. */
export const LANE_GAP = 0.01

/** Distance between neighbouring outlet pairs along the manifold bars, m. */
export const OUTLET_PITCH = 0.05

/**
 * How far the upper of two stacked circuit ends steps sideways before it goes
 * down to the skirting, in pipe diameters.
 */
const END_STEP = 3

/** Horizontal step between a Vorlauf riser and its Rücklauf riser, m. */
const RISER_STEP = 0.03

/**
 * How far a corner of two offset lines may lie from where the legs end and
 * still be taken as the corner, m. Beyond it the walls meet at so shallow an
 * angle that the intersection runs away, and the two ends are joined directly.
 */
const MAX_CORNER = 1

/**
 * How far a floor circuit's end looks along its way out for the wall it is
 * taken off at, m. Further than any edge margin; beyond it the nearest wall is
 * taken instead.
 */
const FLOOR_EXIT_REACH = 3

/** What a connection run needs to know about the pipe it continues. */
type PipeSpec = Pick<HeatingCircuitNode, 'pipeOuterDiameter' | 'wallOffset'>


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
  const depth = faceOffset(circuit, thickness)
  return circuit.side === 'back' ? -depth : depth
}

/** Unsigned distance from a wall's centreline to a pipe lying on its face, m. */
export function faceOffset(
  circuit: Pick<HeatingCircuitNode, 'pipeOuterDiameter' | 'wallOffset'>,
  thickness: number,
): number {
  return (
    thickness / 2 + circuit.pipeOuterDiameter / 2 + SURFACE_CLEARANCE + Math.max(0, circuit.wallOffset)
  )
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

/**
 * One circuit's connection runs, each starting at the circuit.
 *
 * `flow` runs back to where the Vorlauf comes from — the manifold's Vorlauf
 * bar, or the free end of the circuit before it in a series. `ret` runs to the
 * Rücklauf bar, and only the last circuit of a series has one: in between, the
 * jump from one circuit to the next is the next circuit's `flow`.
 */
export type ConnectionRoutes = { flow: Point3[]; ret: Point3[] }

/**
 * Where outlet pair `k` sits along the bars, relative to the modelled port:
 * 0, +1, −1, +2, … pitches — spread either side of it, so the risers of the
 * circuits stand next to each other instead of in each other.
 */
export function outletOffset(outlet: number): number {
  const step = Math.ceil(outlet / 2)
  return (outlet % 2 === 1 ? step : -step) * OUTLET_PITCH || 0
}

/**
 * One end of a run: the point the pipe ends at, where it meets the walls, and
 * how it gets from the foot of the wall up to that point.
 */
type Anchor = {
  point: Point3
  at: WallPoint
  /** From a point at lane height below the anchor, out to `point`. */
  lift: (foot: Point3) => Point3[]
}

type Run = { points: Point3[]; legs: RouteLeg[] | null }

type LevelWalls = { graph: WallGraph; walls: Map<string, WallNode> }

/**
 * The route legs as a line in plan, on the faces the legs name.
 *
 * Each leg runs parallel to its wall's centreline, off it by the pipe's face
 * offset. Where one leg hands over to the next on another wall, the two offset
 * lines are cut with each other and the pipe turns at the intersection — the
 * inside or the outside of the corner, whichever the faces make it. Parallel
 * legs are joined end to end: straight on, or straight through a wall where the
 * route drills it. A route that goes round the free end of a wall steps out
 * past the end first.
 */
function planPath(
  legs: RouteLeg[],
  walls: Map<string, WallNode>,
  circuit: PipeSpec,
): Array<{ x: number; z: number; elevation: number }> {
  type Line = {
    leg: RouteLeg
    t: { x: number; z: number }
    a: { x: number; z: number }
    b: { x: number; z: number }
    offset: number
    length: number
    elevation: number
  }
  const lines: Line[] = []
  for (const leg of legs) {
    const wall = walls.get(leg.wallId)
    if (!wall) return []
    const dx = wall.end[0] - wall.start[0]
    const dz = wall.end[1] - wall.start[1]
    const length = Math.hypot(dx, dz)
    if (length < EPS) return []
    const t = { x: dx / length, z: dz / length }
    const side = leg.face === 'front' ? 1 : -1
    const offset = faceOffset(circuit, getWallThickness(wall))
    // Wall-local +z is (−sin, cos) in plan — see `toLevel`.
    const bx = wall.start[0] - t.z * side * offset
    const bz = wall.start[1] + t.x * side * offset
    lines.push({
      leg,
      t,
      a: { x: bx + t.x * leg.u0, z: bz + t.z * leg.u0 },
      b: { x: bx + t.x * leg.u1, z: bz + t.z * leg.u1 },
      offset,
      length,
      elevation: wallElevation(wall),
    })
  }

  const first = lines[0]
  if (!first) return []
  const out = [{ ...first.a, elevation: first.elevation }]
  const far = (p: { x: number; z: number }, q: { x: number; z: number }) =>
    Math.hypot(p.x - q.x, p.z - q.z)

  for (let i = 0; i + 1 < lines.length; i++) {
    const l = lines[i] as Line
    const m = lines[i + 1] as Line
    const cross = l.t.x * m.t.z - l.t.z * m.t.x
    if (Math.abs(cross) > 0.05) {
      const wx = m.a.x - l.b.x
      const wz = m.a.z - l.b.z
      const k = (wx * m.t.z - wz * m.t.x) / cross
      const corner = { x: l.b.x + l.t.x * k, z: l.b.z + l.t.z * k }
      if (far(corner, l.b) < MAX_CORNER && far(corner, m.a) < MAX_CORNER) {
        out.push({ ...corner, elevation: l.elevation })
        if (Math.abs(m.elevation - l.elevation) > EPS) out.push({ ...corner, elevation: m.elevation })
        continue
      }
    }

    out.push({ ...l.b, elevation: l.elevation })
    const wraps = l.leg.wallId === m.leg.wallId && l.leg.face !== m.leg.face && !m.leg.crossed
    if (wraps) {
      const outward = l.leg.u1 > l.length / 2 ? 1 : -1
      const step = { x: l.t.x * outward * l.offset, z: l.t.z * outward * l.offset }
      out.push({ x: l.b.x + step.x, z: l.b.z + step.z, elevation: l.elevation })
      out.push({ x: m.a.x + step.x, z: m.a.z + step.z, elevation: m.elevation })
    }
    out.push({ ...m.a, elevation: m.elevation })
  }

  const last = lines[lines.length - 1] as Line
  out.push({ ...last.b, elevation: last.elevation })
  return out
}

/**
 * Lay one run between two anchors at the given lane height: down from the
 * first anchor to the foot of its wall, along the walls, and up to the second.
 * Without a level to route on — or with no way along its walls — the run is
 * the straight line between the two, which is also the `direct` mode.
 */
function laidRun(
  from: Anchor,
  to: Anchor,
  height: number,
  circuit: PipeSpec,
  level: LevelWalls | null,
): Run {
  if (level) {
    const route = routeAlongWalls(level.graph, from.at, to.at)
    const plan = route ? planPath(route.legs, level.walls, circuit) : []
    if (route && plan.length > 0) {
      const feet = plan.map((p) => ({ x: p.x, y: p.elevation + height, z: p.z }))
      const start = feet[0] as Point3
      const end = feet[feet.length - 1] as Point3
      return {
        points: [...from.lift(start).reverse(), ...feet, ...to.lift(end)],
        legs: route.legs,
      }
    }
  }
  return { points: [from.point, to.point], legs: null }
}

/**
 * A circuit as its connection sees it: the pipe it is laid in, the level its
 * connection runs on, and its two ends.
 */
type LaidCircuit = { pipe: PipeSpec; levelId: string | null; ends: [Anchor, Anchor] }

type Resolve = (id: AnyNodeId) => AnyNode | undefined

/** A circuit's two pipe ends, wherever it is laid — on a wall or on a floor. */
function laidCircuit(
  id: string,
  resolve: Resolve,
  childrenOf: (wall: WallNode) => AnyNode[],
): LaidCircuit | null {
  const node = resolve(id as AnyNodeId)
  if ((node?.type as string | undefined) === FLOOR_CIRCUIT_KIND) {
    return laidFloorCircuit(node as unknown as FloorCircuitNode, resolve)
  }
  if ((node?.type as string | undefined) !== CIRCUIT_KIND) return null
  return laidWallCircuit(node as unknown as HeatingCircuitNode, resolve, childrenOf)
}

/** A wall circuit's two pipe ends, where they leave the wall face, in level coordinates. */
function laidWallCircuit(
  circuit: HeatingCircuitNode,
  resolve: Resolve,
  childrenOf: (wall: WallNode) => AnyNode[],
): LaidCircuit | null {
  if (!circuit.parentId) return null
  const wall = resolve(circuit.parentId as AnyNodeId) as unknown as WallNode | undefined
  if (!wall || wall.type !== 'wall') return null

  const resolved = resolveCircuit(circuit, resolve, childrenOf)
  const polyline = resolved?.circuit.polyline ?? []
  if (polyline.length < 2) return null

  const depth = pipeDepth(circuit, getWallThickness(wall))
  const frame = wallFrame(wall, wallElevation(wall))
  const length = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1])
  // Towards the wall edge the circuit is connected at.
  const outward = circuit.connectionCorner.endsWith('left') ? -1 : 1

  const first = polyline[0] as { u: number; v: number }
  const last = polyline[polyline.length - 1] as { u: number; v: number }

  const anchor = (p: { u: number; v: number }, other: { u: number; v: number }): Anchor => {
    const point = toLevel(frame, { x: p.u, y: p.v, z: depth })
    // Both ends usually come out one above the other. The upper one steps out
    // towards the edge before it goes down, or it would drop straight through
    // the lower one.
    const stacked = Math.abs(p.u - other.u) < 2 * circuit.pipeOuterDiameter && p.v > other.v
    const u = stacked
      ? Math.min(length, Math.max(0, p.u + outward * END_STEP * circuit.pipeOuterDiameter))
      : p.u
    return {
      point,
      at: { wallId: wall.id, u, face: circuit.side as WallFace },
      lift: (foot) => (stacked ? [{ ...foot, y: point.y }, point] : [point]),
    }
  }

  return {
    pipe: circuit,
    levelId: wall.parentId ?? null,
    ends: [anchor(first, last), anchor(last, first)],
  }
}

/**
 * Where a pipe leaving `from` in direction `exit` meets a wall: the first wall
 * centreline the ray crosses within `FLOOR_EXIT_REACH`, or failing that the
 * nearest wall. The face is the side of the wall `from` is on.
 */
export function floorExitPoint(
  walls: WallNode[],
  from: { x: number; z: number },
  exit: { x: number; z: number },
): WallPoint | null {
  let best: { wall: WallNode; u: number; distance: number } | null = null
  let nearest: { wall: WallNode; u: number; distance: number } | null = null

  for (const wall of walls) {
    const dx = wall.end[0] - wall.start[0]
    const dz = wall.end[1] - wall.start[1]
    const length = Math.hypot(dx, dz)
    if (length < EPS) continue
    const tx = dx / length
    const tz = dz / length

    const along = (from.x - wall.start[0]) * tx + (from.z - wall.start[1]) * tz
    const clamped = Math.min(length, Math.max(0, along))
    const gap = Math.hypot(
      from.x - (wall.start[0] + tx * clamped),
      from.z - (wall.start[1] + tz * clamped),
    )
    if (!nearest || gap < nearest.distance) nearest = { wall, u: clamped, distance: gap }

    // Ray against the centreline: from + t·exit = start + s·t̂.
    const denom = exit.x * tz - exit.z * tx
    if (Math.abs(denom) < 1e-9) continue
    const wx = wall.start[0] - from.x
    const wz = wall.start[1] - from.z
    const t = (wx * tz - wz * tx) / denom
    const sAlong = (wx * exit.z - wz * exit.x) / denom
    if (t <= 0 || t > FLOOR_EXIT_REACH || sAlong < -EPS || sAlong > length + EPS) continue
    if (!best || t < best.distance) best = { wall, u: Math.min(length, Math.max(0, sAlong)), distance: t }
  }

  const hit = best ?? nearest
  if (!hit) return null
  const dx = hit.wall.end[0] - hit.wall.start[0]
  const dz = hit.wall.end[1] - hit.wall.start[1]
  // Wall-local +z is (−sin, cos) in plan — see `toLevel`.
  const side = -(from.x - hit.wall.start[0]) * dz + (from.z - hit.wall.start[1]) * dx
  return { wallId: hit.wall.id, u: hit.u, face: side >= 0 ? 'front' : 'back' }
}

/**
 * A floor circuit's two pipe ends, on the floor, and the wall each is taken off
 * at.
 *
 * Both ends leave the room's connection corner the same way — the planner hands
 * that direction back as `exit` — so both are taken to the wall that lies that
 * way, side by side. The run then comes in along that wall at its lane height,
 * drops to the floor at the wall face and crosses the edge margin to the end:
 * the strip the margin keeps free is where the connection pipes lie.
 */
function laidFloorCircuit(node: FloorCircuitNode, resolve: Resolve): LaidCircuit | null {
  const resolved = resolveFloorCircuit(node, resolve)
  const polyline = resolved?.circuit.polyline ?? []
  if (!resolved || polyline.length < 2) return null

  const y = resolved.elevation + node.pipeOuterDiameter / 2 + SURFACE_CLEARANCE
  const walls = node.parentId ? levelWalls(resolve, node.parentId) : []
  const exit = { x: resolved.circuit.exit.u, z: resolved.circuit.exit.v }

  const anchor = (p: { u: number; v: number }): Anchor => {
    const point = { x: p.u, y, z: p.v }
    return {
      point,
      at: floorExitPoint(walls, point, exit) ?? { wallId: '', u: 0, face: 'front' },
      lift: (foot) => [{ ...foot, y }, point],
    }
  }

  const first = polyline[0] as { u: number; v: number }
  const last = polyline[polyline.length - 1] as { u: number; v: number }
  return {
    pipe: { pipeOuterDiameter: node.pipeOuterDiameter, wallOffset: 0 },
    levelId: node.parentId ?? null,
    ends: [anchor(first), anchor(last)],
  }
}

/**
 * The manifold's two bars as anchors, for one outlet pair.
 *
 * The run comes up the wall under its outlet and turns out onto the bar. The
 * Rücklauf riser stands a step along from the Vorlauf one, so the pair of a
 * circuit does not share a riser either.
 */
function manifoldAnchors(
  manifold: Pick<ManifoldNode, 'position' | 'rotation' | 'mount' | 'side'>,
  wall: WallNode,
  outlet: number,
): { flow: Anchor; ret: Anchor } {
  const onWall = manifoldPortsOnWall(manifold)
  const shift = outletOffset(outlet)
  const frame = wallFrame(wall, wallElevation(wall))
  const make = (port: Point3, step: number): Anchor => {
    const along = port.x + shift
    const point = toLevel(frame, { ...port, x: along })
    return {
      point,
      at: { wallId: wall.id, u: along + step, face: manifold.side as WallFace },
      lift: (foot) => [{ ...foot, y: point.y }, point],
    }
  }
  return { flow: make(onWall.flow, 0), ret: make(onWall.ret, RISER_STEP) }
}

export type ResolvedConnection = {
  routes: ConnectionRoutes
  /** Pipe radius, m — the circuit's, so both ends of a joint match. */
  radius: number
  /** Vorlauf plus Rücklauf, m. */
  length: number
  /** The legs along the walls of each run; `null` for a run drawn straight. */
  legs: { flow: RouteLeg[] | null; ret: RouteLeg[] | null }
  /** Asked to follow the walls, but at least one run found no way along them. */
  offWalls: boolean
}

type ConnectionInput = Pick<ConnectionNode, 'circuitId' | 'manifoldId'> &
  Partial<Pick<ConnectionNode, 'chain' | 'returns' | 'outlet' | 'flowLane' | 'returnLane'>>

/**
 * Route one connection node: circuit ends out of their wall frames, manifold
 * bars out of the manifold's, both into the level the pipes are drawn in, and
 * along the walls between them.
 *
 * In a series the chain is walked from the manifold down: at each circuit the
 * end that is reached on the shorter route takes the Vorlauf, and the other is
 * where the next circuit is fed from. The choice is made at the lowest lane, so
 * a lane handed out later cannot change which end it is. The last circuit pairs
 * both its ends at once — a meander flows either way round.
 *
 * Returns `null` whenever anything it depends on is missing or the circuit came
 * out empty — a connection with nothing to connect draws nothing. A circuit
 * earlier in the chain that has nothing laid is passed over.
 */
export function resolveConnection(
  connection: ConnectionInput,
  resolve: (id: AnyNodeId) => AnyNode | undefined,
  childrenOf: (wall: WallNode) => AnyNode[],
): ResolvedConnection | null {
  const manifold = resolve(connection.manifoldId as AnyNodeId) as unknown as
    | ManifoldNode
    | undefined
  if (!manifold?.parentId) return null
  // The manifold hangs on a wall of its own, which need not be the circuit's.
  const manifoldWall = resolve(manifold.parentId as AnyNodeId) as unknown as WallNode | undefined
  if (!manifoldWall || manifoldWall.type !== 'wall') return null

  const self = laidCircuit(connection.circuitId, resolve, childrenOf)
  if (!self) return null

  const chain = connection.chain ?? []
  const upstream = (chain[chain.length - 1] === connection.circuitId ? chain.slice(0, -1) : [])
    .map((id) => laidCircuit(id, resolve, childrenOf))
    .filter((laid): laid is LaidCircuit => laid !== null)

  const walled = (manifold.routing ?? 'walls') === 'walls'
  const level = walled && self.levelId ? levelWallGraph(resolve, self.levelId) : null
  const skirting = manifold.skirtingHeight ?? DEFAULT_SKIRTING_HEIGHT
  const heightOf = (lane: number) => skirting + lane * (self.pipe.pipeOuterDiameter + LANE_GAP)

  const ports = manifoldAnchors(manifold, manifoldWall, connection.outlet ?? 0)
  const probe = (from: Anchor, to: Anchor, pipe: PipeSpec) =>
    routeLength(laidRun(from, to, skirting, pipe, level).points)

  let source = ports.flow
  for (const member of upstream) {
    const [a, b] = member.ends
    source = probe(b, source, member.pipe) < probe(a, source, member.pipe) - EPS ? a : b
  }

  const returns = connection.returns ?? true
  let [flowEnd, retEnd] = self.ends
  if (returns) {
    const asLaid = probe(flowEnd, source, self.pipe) + probe(retEnd, ports.ret, self.pipe)
    const swapped = probe(retEnd, source, self.pipe) + probe(flowEnd, ports.ret, self.pipe)
    if (swapped < asLaid - EPS) [flowEnd, retEnd] = [retEnd, flowEnd]
  } else if (probe(retEnd, source, self.pipe) < probe(flowEnd, source, self.pipe) - EPS) {
    ;[flowEnd, retEnd] = [retEnd, flowEnd]
  }

  const flow = laidRun(flowEnd, source, heightOf(connection.flowLane ?? 0), self.pipe, level)
  const ret: Run = returns
    ? laidRun(retEnd, ports.ret, heightOf(connection.returnLane ?? 1), self.pipe, level)
    : { points: [], legs: null }

  return {
    routes: { flow: flow.points, ret: ret.points },
    radius: self.pipe.pipeOuterDiameter / 2,
    length: routeLength(flow.points) + routeLength(ret.points),
    legs: { flow: flow.legs, ret: ret.legs },
    offWalls: walled && (flow.legs === null || (returns && ret.legs === null)),
  }
}

/**
 * A circuit taking part in a connection: a wall circuit with the wall it is laid
 * on, or a floor circuit with its room's `slabSignature`.
 */
export type SignatureMember =
  | { circuit: HeatingCircuitNode; wall: WallNode; children: AnyNode[] }
  | { floor: FloorCircuitNode; room: string }

/**
 * Everything that moves a connection pipe, as one string.
 *
 * A connection is drawn in level coordinates, so unlike a circuit it does not
 * ride its wall's frame — a wall that only *moves* still leaves it behind. And
 * it runs along the walls, so *any* wall of the level can bend it: `walls` is
 * the level's `wallsSignature`, worked out once per pass rather than per pipe.
 * Beyond that it is the manifold and its wall, and for every circuit of the
 * chain down to this one the fields that decide where its ends come out.
 */
export function connectionSignature(
  manifold: ManifoldNode,
  manifoldWall: WallNode | undefined,
  members: SignatureMember[],
  walls = '',
): string {
  return [
    manifold.position.join(','),
    manifold.rotation.join(','),
    manifold.mount,
    manifold.side,
    manifold.routing,
    manifold.skirtingHeight,
    // The manifold rides its own wall, so that wall's placement moves it.
    manifoldWall?.start.join(',') ?? '',
    manifoldWall?.end.join(',') ?? '',
    walls,
    ...members.map((member) => {
      if ('floor' in member) {
        const { floor, room } = member
        return [
          floor.id,
          room,
          floor.spacing,
          floor.pattern,
          floor.runAngle,
          floor.connectionCorner,
          floor.edgeMargin,
          floor.stripIndex,
          floor.stripCount,
          floor.pipeOuterDiameter,
        ].join(';')
      }
      const { circuit, wall, children } = member
      return [
        circuit.id,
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
        circuit.pipeOuterDiameter,
      ].join(';')
    }),
  ].join('#')
}
