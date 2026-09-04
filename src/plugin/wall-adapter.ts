import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { rectFromCenter } from '../calc'
import type { LayoutParams, Rect, ThermalParams, WallInput } from '../calc'
import { keepOutRect } from './keepout'
import type { HeatingCircuitNode, KeepOutNode } from './schema'
import { KEEPOUT_KIND } from './schema'

/** Fallback when neither the wall nor its level states a height. */
const DEFAULT_WALL_HEIGHT = 2.5

/** Node kinds that punch a hole in the wall and so cannot carry pipe. */
const OPENING_TYPES = new Set(['door', 'window'])

/** Length of a wall, m. */
export const wallLength = (wall: WallNode): number =>
  Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1])

/**
 * Openings on a wall as wall-local rectangles.
 *
 * Pascal stores a door or window `position` as the centre of the opening in
 * wall-local coordinates — `x` along the wall from its start, `y` up from the
 * floor — so the conversion is just centre + size to corners.
 */
export function openingRects(children: AnyNode[]): Rect[] {
  const rects: Rect[] = []
  for (const child of children) {
    if (!OPENING_TYPES.has(child.type)) continue
    const opening = child as unknown as {
      position?: [number, number, number]
      width?: number
      height?: number
    }
    const width = opening.width
    const height = opening.height
    const position = opening.position
    if (!position || !width || !height) continue
    rects.push(rectFromCenter(position[0], position[1], width, height))
  }
  return rects
}

/**
 * The wall's keep-out zones as wall-local rectangles.
 *
 * They are children of the wall, not of a circuit, and that is deliberate: the
 * spot behind a kitchen cupboard is a fact about the wall, so a second circuit
 * on the same wall avoids it without being told and a re-split into strips
 * cannot lose it.
 */
export function keepOutRects(children: AnyNode[]): Rect[] {
  const rects: Rect[] = []
  for (const child of children) {
    if ((child.type as string) !== KEEPOUT_KIND) continue
    rects.push(keepOutRect(child as unknown as KeepOutNode))
  }
  return rects
}

/**
 * Whether the wall faces outdoors.
 *
 * The wall node labels each of its faces `interior` / `exterior` / `unknown`;
 * when either face knows it is outside, that settles it. Only when both read
 * `unknown` does the circuit's own `exposure` override decide.
 */
export function isExternalWall(wall: WallNode, exposure: HeatingCircuitNode['exposure']): boolean {
  if (exposure === 'external') return true
  if (exposure === 'internal') return false
  return wall.frontSide === 'exterior' || wall.backSide === 'exterior'
}

/** Resolve the wall's height, falling back to its level and then to a default. */
export function resolveWallHeight(
  wall: WallNode,
  resolve: (id: AnyNodeId) => AnyNode | undefined,
): number {
  if (wall.height && wall.height > 0) return wall.height
  const level = wall.parentId ? resolve(wall.parentId as AnyNodeId) : undefined
  const levelHeight = (level as { height?: number } | undefined)?.height
  return levelHeight && levelHeight > 0 ? levelHeight : DEFAULT_WALL_HEIGHT
}

/** Everything the pure planner needs about the wall this circuit sits on. */
export function toWallInput(
  circuit: HeatingCircuitNode,
  wall: WallNode,
  children: AnyNode[],
  resolve: (id: AnyNodeId) => AnyNode | undefined,
): WallInput {
  return {
    id: wall.id,
    name: wall.name ?? wall.id,
    length: wallLength(wall),
    height: resolveWallHeight(wall, resolve),
    openings: openingRects(children),
    blocked: keepOutRects(children),
    external: isExternalWall(wall, circuit.exposure),
  }
}

/**
 * The circuit's layout parameters. `stripCount` is taken from the node rather
 * than left automatic: each circuit node owns one strip, so the split is
 * already decided by the time we get here — the panel is what chooses it.
 */
export const toLayoutParams = (circuit: HeatingCircuitNode): LayoutParams => ({
  edgeMargin: circuit.edgeMargin,
  spacing: circuit.spacing,
  pattern: circuit.pattern,
  runDirection: circuit.runDirection,
  connectionCorner: circuit.connectionCorner,
  maxCircuitLength: circuit.maxCircuitLength,
  connectionLength: circuit.connectionLength,
  stripCount: circuit.stripCount,
})

export const toThermalParams = (circuit: HeatingCircuitNode): ThermalParams => ({
  flowTemp: circuit.flowTemp,
  returnTemp: circuit.returnTemp,
  roomTemp: circuit.roomTemp,
  pipeOuterDiameter: circuit.pipeOuterDiameter,
  pipeInnerDiameter: circuit.pipeInnerDiameter,
  pipeConductivity: circuit.pipeConductivity,
  coverThickness: circuit.coverThickness,
  plasterConductivity: circuit.plasterConductivity,
  surfaceCoefficient: circuit.surfaceCoefficient,
  backResistance: circuit.backResistance,
  backAmbientTemp: circuit.backAmbientTemp,
})

/**
 * A short signature of everything about a wall that changes where pipe may go.
 * The system module watches this to know when to re-lay a circuit — see
 * `system.tsx`. Keep-out zones are in it for exactly that reason: dragging one
 * has to re-lay the circuits around it, and the zone is a sibling of theirs
 * that the host's own dirty cascade knows nothing about.
 */
export function wallSignature(wall: WallNode, children: AnyNode[]): string {
  const asKey = (rects: Rect[]) =>
    rects
      .map((r) => `${r.u0.toFixed(4)},${r.v0.toFixed(4)},${r.u1.toFixed(4)},${r.v1.toFixed(4)}`)
      .sort()
      .join('|')

  return [
    wallLength(wall).toFixed(4),
    (wall.height ?? 0).toFixed(4),
    wall.thickness ?? 0,
    wall.frontSide,
    wall.backSide,
    asKey(openingRects(children)),
    asKey(keepOutRects(children)),
  ].join(';')
}
