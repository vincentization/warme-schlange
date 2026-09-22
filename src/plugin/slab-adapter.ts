import {
  type AnyNode,
  type AnyNodeId,
  getWallThickness,
  type SlabNode,
  type WallNode,
} from '@pascal-app/core'
import {
  centroid,
  type FloorLayoutParams,
  orientedRect,
  type Polygon,
  pointInPolygon,
  type RoomInput,
  type ThermalParams,
} from '../calc'
import { FLOOR_KEEPOUT_KIND, type FloorCircuitNode, type FloorKeepOutNode } from './schema'

/** Default slab thickness in the host, m — also where its top face is. */
const DEFAULT_SLAB_ELEVATION = 0.05

type Resolve = (id: AnyNodeId) => AnyNode | undefined

/** `[x, z]` pairs as plan points. */
const toPolygon = (points: ReadonlyArray<readonly [number, number]>): Polygon =>
  points.map(([x, z]) => ({ u: x, v: z }))

/** Everything that sits directly on a level. */
export function levelChildren(resolve: Resolve, levelId: string | null | undefined): AnyNode[] {
  if (!levelId) return []
  const level = resolve(levelId as AnyNodeId) as { children?: string[] } | undefined
  return (level?.children ?? [])
    .map((id) => resolve(id as AnyNodeId))
    .filter((node): node is AnyNode => node !== undefined)
}

/**
 * The slab's outline, in level `x`/`z`, as it is stored.
 *
 * Not the host's `getRenderableSlabPolygon`: what that draws differs from the
 * stored polygon only where the slab runs under the walls, and the walls are
 * cut out of the room anyway (see `toRoomInput`). Its signature has also
 * changed between host versions — newer ones want a context argument, and
 * calling it without one throws — so the plugin stays off it.
 */
export const slabOutline = (slab: SlabNode): Polygon => toPolygon(slab.polygon)

/** Height of the slab's top face above the level, m — where the pipe is laid. */
export const slabTop = (slab: SlabNode): number => slab.elevation ?? DEFAULT_SLAB_ELEVATION

/**
 * The slab a floor circuit heats.
 *
 * By id first. A slab made from the walls can come back under a new id when
 * the walls change; then it is whichever slab of the level now lies under the
 * circuit's anchor. `null` when neither finds one.
 */
export function findSlab(
  node: Pick<FloorCircuitNode, 'slabId' | 'anchor' | 'parentId'>,
  resolve: Resolve,
): SlabNode | null {
  const byId = node.slabId ? resolve(node.slabId as AnyNodeId) : undefined
  if (byId?.type === 'slab') return byId as unknown as SlabNode

  const [x, z] = node.anchor
  for (const child of levelChildren(resolve, node.parentId)) {
    if (child.type !== 'slab') continue
    const slab = child as unknown as SlabNode
    if (slab.polygon.length >= 3 && pointInPolygon({ u: x, v: z }, slabOutline(slab))) return slab
  }
  return null
}

/** A point well inside a slab, to find it again by — its centroid if that is inside. */
export function slabAnchor(slab: SlabNode): [number, number] {
  const outline = slabOutline(slab)
  const c = centroid(outline)
  if (pointInPolygon(c, outline)) return [c.u, c.v]
  // A U-shaped room has its centroid outside: fall back to the middle of a
  // triangle that is surely inside, next to the first vertex.
  const [a, b, d] = [outline[0], outline[1], outline[outline.length - 1]]
  if (!a || !b || !d) return [c.u, c.v]
  return [(a.u + b.u + d.u) / 3, (a.v + b.v + d.v) / 3]
}

/**
 * A wall as the strip of floor it stands on.
 *
 * The slab runs under the walls — a manual slab is drawn to their centrelines
 * and pushed out under them — so its outline is not where the floor ends. The
 * walls themselves are, and they are cut out of the room like any obstacle; the
 * edge margin is then measured from their faces, as it should be.
 */
const wallFootprint = (wall: WallNode): Polygon => {
  const dx = wall.end[0] - wall.start[0]
  const dz = wall.end[1] - wall.start[1]
  return orientedRect(
    { u: (wall.start[0] + wall.end[0]) / 2, v: (wall.start[1] + wall.end[1]) / 2 },
    Math.hypot(dx, dz),
    getWallThickness(wall),
    Math.atan2(dz, dx),
  )
}

/**
 * A floor zone as a polygon in plan. The host turns a node by `rotation[1]`
 * about `+y`, which takes its `+x` towards `−z` — the other way round from a
 * turn in the plan's `x`/`z`, hence the minus.
 */
export const floorKeepOutPolygon = (zone: FloorKeepOutNode): Polygon =>
  orientedRect(
    { u: zone.position[0], v: zone.position[2] },
    zone.width,
    zone.depth,
    -(zone.rotation[1] ?? 0),
  )

/** Whether a ring's bounding box comes near another's, with `pad` to spare. */
function near(a: Polygon, b: Polygon, pad: number): boolean {
  const box = (p: Polygon) => ({
    u0: Math.min(...p.map((q) => q.u)) - pad,
    v0: Math.min(...p.map((q) => q.v)) - pad,
    u1: Math.max(...p.map((q) => q.u)) + pad,
    v1: Math.max(...p.map((q) => q.v)) + pad,
  })
  const x = box(a)
  const y = box(b)
  return x.u0 <= y.u1 && y.u0 <= x.u1 && x.v0 <= y.v1 && y.v0 <= x.v1
}

/** The room's name: the slab's own, else the zone the room lies in, else a number. */
function roomName(slab: SlabNode, siblings: AnyNode[], outline: Polygon): string {
  if (slab.name) return slab.name
  const c = centroid(outline)
  for (const node of siblings) {
    if (node.type !== 'zone') continue
    const zone = node as unknown as { name?: string; polygon?: Array<[number, number]> }
    if (zone.name && zone.polygon && pointInPolygon(c, toPolygon(zone.polygon))) return zone.name
  }
  const slabs = siblings.filter((node) => node.type === 'slab')
  return `Raum ${slabs.findIndex((node) => node.id === slab.id) + 1 || 1}`
}

/**
 * How a floor circuit is named in the table and the inspector: the room, and
 * which of its circuits this is when there are several.
 */
export function floorCircuitLabel(
  node: Pick<FloorCircuitNode, 'parentId' | 'stripIndex' | 'stripCount'>,
  slab: SlabNode,
  resolve: Resolve,
): string {
  const name = roomName(slab, levelChildren(resolve, node.parentId), slabOutline(slab))
  return node.stripCount > 1 ? `${name} ${node.stripIndex + 1}/${node.stripCount}` : name
}

/** Everything the pure planner needs about the room this circuit heats. */
export function toRoomInput(
  node: Pick<FloorCircuitNode, 'exposure' | 'edgeMargin'>,
  slab: SlabNode,
  siblings: AnyNode[],
): RoomInput {
  const outline = slabOutline(slab)
  const pad = Math.max(0.5, node.edgeMargin * 2)
  const blocked: Polygon[] = []
  for (const sibling of siblings) {
    if (sibling.type === 'wall') {
      const wall = sibling as unknown as WallNode
      if (wall.visible === false) continue
      const footprint = wallFootprint(wall)
      if (near(footprint, outline, pad)) blocked.push(footprint)
    } else if ((sibling.type as string) === FLOOR_KEEPOUT_KIND) {
      const zone = floorKeepOutPolygon(sibling as unknown as FloorKeepOutNode)
      if (near(zone, outline, pad)) blocked.push(zone)
    }
  }

  return {
    id: slab.id,
    name: roomName(slab, siblings, outline),
    outline,
    holes: (slab.holes ?? []).filter((hole) => hole.length >= 3).map(toPolygon),
    blocked,
    external: node.exposure === 'external',
  }
}

const DEG = Math.PI / 180

export const toFloorLayoutParams = (node: FloorCircuitNode): FloorLayoutParams => ({
  edgeMargin: node.edgeMargin,
  spacing: node.spacing,
  pattern: node.pattern,
  runAngle: node.runAngle * DEG,
  connectionCorner: node.connectionCorner,
  maxCircuitLength: node.maxCircuitLength,
  connectionLength: node.connectionLength,
  stripIndex: node.stripIndex,
  stripCount: node.stripCount,
})

export const toFloorThermalParams = (node: FloorCircuitNode): ThermalParams => ({
  flowTemp: node.flowTemp,
  returnTemp: node.returnTemp,
  roomTemp: node.roomTemp,
  pipeOuterDiameter: node.pipeOuterDiameter,
  pipeInnerDiameter: node.pipeInnerDiameter,
  pipeConductivity: node.pipeConductivity,
  coverThickness: node.coverThickness,
  plasterConductivity: node.plasterConductivity,
  surfaceCoefficient: node.surfaceCoefficient,
  backResistance: node.backResistance,
  backAmbientTemp: node.backAmbientTemp,
})

/**
 * Everything about a room that changes where floor pipe may go, as one string:
 * the slab, the walls around it and the floor zones on the level. The floor
 * system watches it the way `wallSignature` is watched for wall circuits.
 */
export function slabSignature(slab: SlabNode, siblings: AnyNode[]): string {
  const walls = siblings
    .filter((node) => node.type === 'wall')
    .map((node) => {
      const wall = node as unknown as WallNode
      return `${wall.start.join(',')}:${wall.end.join(',')}:${wall.thickness ?? ''}:${wall.visible !== false}`
    })
  const zones = siblings
    .filter((node) => (node.type as string) === FLOOR_KEEPOUT_KIND)
    .map((node) => {
      const zone = node as unknown as FloorKeepOutNode
      return `${zone.position.join(',')}:${zone.rotation[1]}:${zone.width}:${zone.depth}`
    })
  return [
    slab.id,
    slab.name ?? '',
    JSON.stringify(slab.polygon),
    JSON.stringify(slab.holes ?? []),
    slabTop(slab),
    slab.autoFromWalls,
    walls.join('|'),
    zones.join('|'),
  ].join('#')
}
