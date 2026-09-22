import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import { buildWallGraph, type RouteWall, type WallGraph } from '../calc'

/** Below this a wall's bow counts as straight, m. */
const CURVE_EPS = 1e-4

/** How many level graphs are kept — one per level being edited is plenty. */
const CACHE_SIZE = 8

/**
 * The walls of a level a connection pipe may run along.
 *
 * Straight, visible walls only. A curved wall can carry a circuit, but a pipe
 * along its foot would have to follow the curve, and the routing works on
 * straight centrelines — so it is left out, as `plugin-bones` leaves it out,
 * and a route that needs it falls back to the straight run.
 */
export function levelWalls(
  resolve: (id: AnyNodeId) => AnyNode | undefined,
  levelId: string,
): WallNode[] {
  const level = resolve(levelId as AnyNodeId) as { children?: string[] } | undefined
  const walls: WallNode[] = []
  for (const id of level?.children ?? []) {
    const node = resolve(id as AnyNodeId)
    if (!node || node.type !== 'wall') continue
    const wall = node as unknown as WallNode
    if (wall.visible === false) continue
    if (Math.abs(wall.curveOffset ?? 0) > CURVE_EPS) continue
    walls.push(wall)
  }
  return walls
}

export const routeWall = (wall: WallNode): RouteWall => ({
  id: wall.id,
  start: { x: wall.start[0], z: wall.start[1] },
  end: { x: wall.end[0], z: wall.end[1] },
})

/**
 * Everything about a level's walls that moves a connection route, as one
 * string: where each wall runs and how thick it is — the thickness decides how
 * far off the centreline the pipe lies.
 */
export function wallsSignature(walls: WallNode[]): string {
  return walls
    .map((wall) => `${wall.id}:${wall.start.join(',')}:${wall.end.join(',')}:${wall.thickness ?? ''}`)
    .join('|')
}

const cache = new Map<string, WallGraph>()

/**
 * The routing graph of a level, and the wall nodes it was built from.
 *
 * Every connection on a level is routed on the same graph, and each is rebuilt
 * on every dirty mark — so the graph is kept by signature rather than rebuilt
 * per pipe. `null` when the level cannot be resolved.
 */
export function levelWallGraph(
  resolve: (id: AnyNodeId) => AnyNode | undefined,
  levelId: string,
): { graph: WallGraph; walls: Map<string, WallNode> } | null {
  if (!resolve(levelId as AnyNodeId)) return null
  const walls = levelWalls(resolve, levelId)
  const key = `${levelId}#${wallsSignature(walls)}`

  let graph = cache.get(key)
  if (graph) {
    // Most recently used goes to the back.
    cache.delete(key)
  } else {
    graph = buildWallGraph(walls.map(routeWall))
    if (cache.size >= CACHE_SIZE) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }
  cache.set(key, graph)

  return { graph, walls: new Map(walls.map((wall) => [wall.id as string, wall])) }
}
