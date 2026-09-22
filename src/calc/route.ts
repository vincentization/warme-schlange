/**
 * Routes for the connection pipes, along the walls.
 *
 * On site a connection pipe is not pulled across the room: it runs along the
 * foot of the walls, round the corners, and through a wall only where it has
 * to. This file finds that route on the walls of one level.
 *
 * The walls are reduced to their centrelines in plan, `x` and `z` of the level.
 * Where walls meet — a corner, a T, a crossing — there is a **junction**, and
 * the walls leaving it split the plan around it into **sectors**: an L corner
 * has two (inside and outside), a T three, a free wall end one. A pipe lies on
 * one face of a wall, and every face touches exactly one sector at each
 * junction, so *which room the pipe is in* needs no room polygons at all: two
 * faces are in the same room at a junction when they touch the same sector.
 * Going from one sector to another means drilling through a wall.
 *
 * The search is Dijkstra over (junction, sector) nodes: running along a face
 * costs its length, a drilling costs `CROSSING_COST`. That is the shortest pipe
 * that stays in its rooms unless leaving them saves more than a drilling — not
 * the path over the fewest walls, which is what a breadth-first search over
 * walls would give.
 *
 * Pure geometry, like the rest of `src/calc`: the plugin layer extracts the
 * walls and turns the legs back into pipe.
 */

/** A point in the plan of a level, m. */
export type PlanPoint = { x: number; z: number }

/** A wall reduced to what routing needs: its centreline in plan. */
export type RouteWall = { id: string; start: PlanPoint; end: PlanPoint }

/**
 * A face of a wall. `front` is the side the wall-local `+z` points to: a
 * quarter turn on from the direction `start` → `end`, turning from `+x`
 * towards `+z`.
 */
export type WallFace = 'front' | 'back'

/** A point on one face of a wall, `u` metres from its start. */
export type WallPoint = { wallId: string; u: number; face: WallFace }

/**
 * A stretch of route on one face of one wall, from `u0` to `u1` — either way
 * round. `crossed` marks a drilling through a wall just before it.
 */
export type RouteLeg = { wallId: string; face: WallFace; u0: number; u1: number; crossed: boolean }

export type WallRoute = {
  legs: RouteLeg[]
  /** Length along the faces, m — not counting drillings. */
  length: number
  /** How many walls the route passes through. */
  crossings: number
}

/**
 * How far a wall end may be from another wall and still meet it, m. Covers a
 * wall drawn to the other one's face instead of its centreline.
 */
export const JUNCTION_TOL = 0.3

/** Wall ends this close together are one junction, m. */
const CLUSTER_TOL = 0.05

/**
 * What a drilling through a wall is worth, in metres of pipe. Enough that a
 * route keeps to its rooms when the way round is short, little enough that it
 * does not walk round a whole flat to avoid one hole.
 */
export const CROSSING_COST = 1

/** Below this a length counts as nothing. */
const EPS = 1e-6

type Member = { wall: number; u: number; point: PlanPoint }
type Ray = { wall: number; dir: 1 | -1; angle: number }
type Junction = { point: PlanPoint; rays: Ray[] }
type Portal = { u: number; junction: number }
type GraphWall = { wall: RouteWall; length: number; t: PlanPoint; portals: Portal[] }
type Edge = { to: number; cost: number; legs: RouteLeg[]; cross: boolean }

export type WallGraph = {
  walls: GraphWall[]
  byId: Map<string, number>
  junctions: Junction[]
  /** First node id of each junction; its sectors follow. */
  nodeBase: number[]
  nodeCount: number
  edges: Edge[][]
}

const other = (face: WallFace): WallFace => (face === 'front' ? 'back' : 'front')

/** How close to its end a point on a wall still counts as that end. */
const endTol = (length: number) => Math.min(JUNCTION_TOL, length / 3)

/** `0` near the start, `1` near the end, `-1` in between. */
function endClass(wall: GraphWall, u: number): -1 | 0 | 1 {
  const tol = endTol(wall.length)
  if (u <= tol) return 0
  if (u >= wall.length - tol) return 1
  return -1
}

function pointAt(wall: GraphWall, u: number): PlanPoint {
  return { x: wall.wall.start.x + wall.t.x * u, z: wall.wall.start.z + wall.t.z * u }
}

/** Where `p` falls along `wall`, clamped onto it. */
function project(wall: GraphWall, p: PlanPoint): number {
  const u = (p.x - wall.wall.start.x) * wall.t.x + (p.z - wall.wall.start.z) * wall.t.z
  return Math.min(wall.length, Math.max(0, u))
}

const dist = (a: PlanPoint, b: PlanPoint) => Math.hypot(a.x - b.x, a.z - b.z)

/**
 * The sector a face touches at a junction, seen from one of the wall's rays
 * there. Angles grow from `+x` towards `+z`, and the front face lies at a
 * quarter turn *more* than the direction from start to end — so it is on the
 * growing side of a ray pointing towards the end, and on the other side of one
 * pointing back.
 */
function sectorOf(junction: Junction, wall: number, dir: 1 | -1, face: WallFace): number {
  const n = junction.rays.length
  const k = junction.rays.findIndex((ray) => ray.wall === wall && ray.dir === dir)
  if (k < 0) return -1
  const growing = (dir === 1) === (face === 'front')
  return growing ? k : (k - 1 + n) % n
}

/** As `sectorOf`, from whichever of the wall's rays the junction has. */
function sectorAt(junction: Junction, wall: number, prefer: 1 | -1, face: WallFace): number {
  const s = sectorOf(junction, wall, prefer, face)
  return s >= 0 ? s : sectorOf(junction, wall, prefer === 1 ? -1 : 1, face)
}

/**
 * Build the junction graph of a set of walls.
 *
 * Every wall end is a candidate junction; so is every wall end within
 * `JUNCTION_TOL` of another wall (an L or a T), and every point where two walls
 * cross. Candidates close together, or at the same end of the same wall, are
 * merged into one junction. A wall end that meets nothing is a junction of its
 * own with a single sector — which is what lets a pipe go round the end of a
 * free-standing wall without drilling it.
 */
export function buildWallGraph(input: RouteWall[]): WallGraph {
  const walls: GraphWall[] = []
  for (const wall of input) {
    const dx = wall.end.x - wall.start.x
    const dz = wall.end.z - wall.start.z
    const length = Math.hypot(dx, dz)
    if (length < EPS) continue
    walls.push({ wall, length, t: { x: dx / length, z: dz / length }, portals: [] })
  }

  const candidates: Member[][] = []
  walls.forEach((wall, i) => {
    candidates.push([{ wall: i, u: 0, point: pointAt(wall, 0) }])
    candidates.push([{ wall: i, u: wall.length, point: pointAt(wall, wall.length) }])
  })

  for (let i = 0; i < walls.length; i++) {
    const a = walls[i] as GraphWall
    for (let j = 0; j < walls.length; j++) {
      if (i === j) continue
      const b = walls[j] as GraphWall
      // An end of `a` touching `b` — a corner or a T.
      for (const u of [0, a.length]) {
        const end = pointAt(a, u)
        const along = project(b, end)
        const onto = pointAt(b, along)
        if (dist(end, onto) <= JUNCTION_TOL) {
          candidates.push([
            { wall: i, u, point: end },
            { wall: j, u: along, point: end },
          ])
        }
      }
      // A crossing in the middle of both.
      if (j > i) {
        const cross = a.t.x * b.t.z - a.t.z * b.t.x
        if (Math.abs(cross) < EPS) continue
        const wx = b.wall.start.x - a.wall.start.x
        const wz = b.wall.start.z - a.wall.start.z
        const ua = (wx * b.t.z - wz * b.t.x) / cross
        const ub = (wx * a.t.z - wz * a.t.x) / cross
        if (endClass(a, ua) === -1 && endClass(b, ub) === -1) {
          const point = pointAt(a, ua)
          candidates.push([
            { wall: i, u: ua, point },
            { wall: j, u: ub, point },
          ])
        }
      }
    }
  }

  // Union-find over the candidates.
  const parent = candidates.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number
      i = parent[i] as number
    }
    return i
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }

  const endKey = (m: Member) => {
    const cls = endClass(walls[m.wall] as GraphWall, m.u)
    return cls === -1 ? null : `${m.wall}:${cls}`
  }
  const byEnd = new Map<string, number>()
  candidates.forEach((members, i) => {
    for (const m of members) {
      const key = endKey(m)
      if (key === null) continue
      const seen = byEnd.get(key)
      if (seen === undefined) byEnd.set(key, i)
      else union(seen, i)
    }
  })
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = (candidates[i] as Member[])[0] as Member
      const b = (candidates[j] as Member[])[0] as Member
      if (dist(a.point, b.point) <= CLUSTER_TOL) union(i, j)
    }
  }

  const clusters = new Map<number, Member[]>()
  candidates.forEach((members, i) => {
    const root = find(i)
    const list = clusters.get(root)
    if (list) list.push(...members)
    else clusters.set(root, [...members])
  })

  const junctions: Junction[] = []
  for (const members of clusters.values()) {
    const index = junctions.length
    let sx = 0
    let sz = 0
    for (const m of members) {
      sx += m.point.x
      sz += m.point.z
    }
    const point = { x: sx / members.length, z: sz / members.length }

    // One portal per wall end, or per point in the middle of a wall.
    const portals: Array<{ wall: number; u: number; cls: -1 | 0 | 1 }> = []
    for (const m of members) {
      const wall = walls[m.wall] as GraphWall
      const cls = endClass(wall, m.u)
      const u = cls === 0 ? 0 : cls === 1 ? wall.length : m.u
      const same = portals.find(
        (p) => p.wall === m.wall && p.cls === cls && Math.abs(p.u - u) <= endTol(wall.length),
      )
      if (!same) portals.push({ wall: m.wall, u, cls })
    }

    const rays: Ray[] = []
    for (const portal of portals) {
      const wall = walls[portal.wall] as GraphWall
      wall.portals.push({ u: portal.u, junction: index })
      const dirs: Array<1 | -1> = portal.cls === 0 ? [1] : portal.cls === 1 ? [-1] : [1, -1]
      for (const dir of dirs) {
        if (rays.some((r) => r.wall === portal.wall && r.dir === dir)) continue
        rays.push({ wall: portal.wall, dir, angle: Math.atan2(wall.t.z * dir, wall.t.x * dir) })
      }
    }
    rays.sort((a, b) => a.angle - b.angle)
    junctions.push({ point, rays })
  }

  const nodeBase: number[] = []
  let nodeCount = 0
  for (const junction of junctions) {
    nodeBase.push(nodeCount)
    nodeCount += Math.max(1, junction.rays.length)
  }

  const edges: Edge[][] = Array.from({ length: nodeCount }, () => [])
  const link = (from: number, to: number, cost: number, legs: RouteLeg[], cross: boolean) => {
    edges[from]?.push({ to, cost, legs, cross })
  }

  // Along each face, from one junction on the wall to the next.
  walls.forEach((wall, w) => {
    wall.portals.sort((a, b) => a.u - b.u)
    for (let k = 0; k + 1 < wall.portals.length; k++) {
      const p = wall.portals[k] as Portal
      const q = wall.portals[k + 1] as Portal
      if (q.u - p.u < EPS && p.junction === q.junction) continue
      for (const face of ['front', 'back'] as const) {
        const sp = sectorAt(junctions[p.junction] as Junction, w, 1, face)
        const sq = sectorAt(junctions[q.junction] as Junction, w, -1, face)
        if (sp < 0 || sq < 0) continue
        const a = (nodeBase[p.junction] as number) + sp
        const b = (nodeBase[q.junction] as number) + sq
        const id = wall.wall.id
        link(a, b, q.u - p.u, [{ wallId: id, face, u0: p.u, u1: q.u, crossed: false }], false)
        link(b, a, q.u - p.u, [{ wallId: id, face, u0: q.u, u1: p.u, crossed: false }], false)
      }
    }
  })

  // Through the walls at a junction, one wall per step round it.
  junctions.forEach((junction, j) => {
    const n = junction.rays.length
    for (let s1 = 0; s1 < n; s1++) {
      for (let s2 = 0; s2 < n; s2++) {
        if (s1 === s2) continue
        const steps = Math.min((s2 - s1 + n) % n, (s1 - s2 + n) % n)
        const base = nodeBase[j] as number
        link(base + s1, base + s2, CROSSING_COST * steps, [], true)
      }
    }
  })

  return { walls, byId: new Map(walls.map((w, i) => [w.wall.id, i])), junctions, nodeBase, nodeCount, edges }
}

/**
 * The shortest route from one wall point to another, over the faces of the
 * walls. `null` when either wall is not in the graph or the two are on walls
 * that do not meet — the caller falls back to a straight run.
 */
export function routeAlongWalls(graph: WallGraph, from: WallPoint, to: WallPoint): WallRoute | null {
  const wf = graph.byId.get(from.wallId)
  const wt = graph.byId.get(to.wallId)
  if (wf === undefined || wt === undefined) return null

  const source = graph.nodeCount
  const target = graph.nodeCount + 1
  const extra = new Map<number, Edge[]>()
  const addExtra = (node: number, edge: Edge) => {
    const list = extra.get(node)
    if (list) list.push(edge)
    else extra.set(node, [edge])
  }

  /**
   * Hook a wall point into the graph: along its own face to the junctions on
   * either side of it, and — for a drilling — along the other face too.
   */
  const attach = (w: number, point: WallPoint, outgoing: boolean) => {
    const wall = graph.walls[w] as GraphWall
    const u = Math.min(wall.length, Math.max(0, point.u))
    const below = [...wall.portals].reverse().find((p) => p.u <= u + EPS)
    const above = wall.portals.find((p) => p.u >= u - EPS)
    for (const face of [point.face, other(point.face)]) {
      const crossed = face !== point.face
      for (const [portal, dir] of [
        [below, 1],
        [above, -1],
      ] as Array<[Portal | undefined, 1 | -1]>) {
        if (!portal) continue
        const junction = graph.junctions[portal.junction] as Junction
        const sector = sectorAt(junction, w, dir, face)
        if (sector < 0) continue
        const node = (graph.nodeBase[portal.junction] as number) + sector
        const cost = Math.abs(u - portal.u) + (crossed ? CROSSING_COST : 0)
        const id = wall.wall.id
        if (outgoing) {
          const legs: RouteLeg[] = crossed
            ? [
                { wallId: id, face: point.face, u0: u, u1: u, crossed: false },
                { wallId: id, face, u0: u, u1: portal.u, crossed: true },
              ]
            : [{ wallId: id, face, u0: u, u1: portal.u, crossed: false }]
          addExtra(source, { to: node, cost, legs, cross: false })
        } else {
          const legs: RouteLeg[] = crossed
            ? [
                { wallId: id, face, u0: portal.u, u1: u, crossed: false },
                { wallId: id, face: point.face, u0: u, u1: u, crossed: true },
              ]
            : [{ wallId: id, face, u0: portal.u, u1: u, crossed: false }]
          addExtra(node, { to: target, cost, legs, cross: false })
        }
      }
    }
  }

  attach(wf, from, true)
  attach(wt, to, false)

  // Both on one wall with no junction in between: straight along it.
  if (wf === wt) {
    const wall = graph.walls[wf] as GraphWall
    const u0 = Math.min(wall.length, Math.max(0, from.u))
    const u1 = Math.min(wall.length, Math.max(0, to.u))
    const lo = Math.min(u0, u1)
    const hi = Math.max(u0, u1)
    const between = wall.portals.some((p) => p.u > lo + EPS && p.u < hi - EPS)
    if (!between) {
      const id = wall.wall.id
      const legs: RouteLeg[] =
        from.face === to.face
          ? [{ wallId: id, face: from.face, u0, u1, crossed: false }]
          : [
              { wallId: id, face: from.face, u0, u1: u0, crossed: false },
              { wallId: id, face: to.face, u0, u1, crossed: true },
            ]
      const cost = hi - lo + (from.face === to.face ? 0 : CROSSING_COST)
      addExtra(source, { to: target, cost, legs, cross: false })
    }
  }

  const count = graph.nodeCount + 2
  const best = new Array<number>(count).fill(Number.POSITIVE_INFINITY)
  const via = new Array<{ from: number; edge: Edge } | undefined>(count)
  best[source] = 0
  const heap = new MinHeap()
  heap.push(0, source)

  while (heap.size > 0) {
    const [d, node] = heap.pop()
    if (d > (best[node] as number)) continue
    if (node === target) break
    const out = [...(graph.edges[node] ?? []), ...(extra.get(node) ?? [])]
    for (const edge of out) {
      const next = d + edge.cost
      if (next < (best[edge.to] as number) - EPS) {
        best[edge.to] = next
        via[edge.to] = { from: node, edge }
        heap.push(next, edge.to)
      }
    }
  }

  if (!Number.isFinite(best[target] as number)) return null

  const path: Edge[] = []
  for (let node = target; node !== source; ) {
    const step = via[node]
    if (!step) return null
    path.push(step.edge)
    node = step.from
  }
  path.reverse()

  const legs: RouteLeg[] = []
  let pending = false
  for (const edge of path) {
    if (edge.cross) pending = true
    for (const leg of edge.legs) {
      const next = { ...leg, crossed: leg.crossed || pending }
      pending = false
      const last = legs[legs.length - 1]
      // Passing a junction on the same face, without a drilling, is still one
      // stretch of pipe.
      if (
        last &&
        !next.crossed &&
        last.wallId === next.wallId &&
        last.face === next.face &&
        Math.abs(last.u1 - next.u0) < EPS &&
        (last.u1 - last.u0) * (next.u1 - next.u0) >= 0
      ) {
        last.u1 = next.u1
      } else {
        legs.push(next)
      }
    }
  }

  return {
    legs,
    length: legs.reduce((sum, leg) => sum + Math.abs(leg.u1 - leg.u0), 0),
    crossings: legs.filter((leg) => leg.crossed).length,
  }
}

/**
 * Hand out lanes — stacked heights along the skirting — so that pipes sharing
 * a stretch of wall lie above one another instead of inside one another.
 *
 * Greedy, in the order given: each run takes the lowest lane no earlier run
 * uses on any stretch of face it shares with it. A run without legs (drawn
 * straight) takes lane 0 and blocks nothing.
 */
export function assignLanes(
  runs: Array<{ key: string; legs: RouteLeg[] | null }>,
  margin = 0.1,
): Map<string, number> {
  const taken = new Map<string, Array<{ lo: number; hi: number; lane: number }>>()
  const lanes = new Map<string, number>()

  for (const run of runs) {
    const spans = (run.legs ?? [])
      .filter((leg) => Math.abs(leg.u1 - leg.u0) > EPS)
      .map((leg) => ({
        key: `${leg.wallId}:${leg.face}`,
        lo: Math.min(leg.u0, leg.u1) - margin,
        hi: Math.max(leg.u0, leg.u1) + margin,
      }))

    let lane = 0
    while (
      spans.some((span) =>
        (taken.get(span.key) ?? []).some(
          (other) => other.lane === lane && other.lo < span.hi && span.lo < other.hi,
        ),
      )
    ) {
      lane++
    }

    for (const span of spans) {
      const list = taken.get(span.key)
      const entry = { lo: span.lo, hi: span.hi, lane }
      if (list) list.push(entry)
      else taken.set(span.key, [entry])
    }
    lanes.set(run.key, lane)
  }

  return lanes
}

/** A binary min-heap of `[priority, node]`. */
class MinHeap {
  private items: Array<[number, number]> = []

  get size() {
    return this.items.length
  }

  push(priority: number, node: number) {
    const items = this.items
    items.push([priority, node])
    let i = items.length - 1
    while (i > 0) {
      const up = (i - 1) >> 1
      if ((items[up] as [number, number])[0] <= priority) break
      items[i] = items[up] as [number, number]
      i = up
    }
    items[i] = [priority, node]
  }

  pop(): [number, number] {
    const items = this.items
    const top = items[0] as [number, number]
    const last = items.pop() as [number, number]
    if (items.length > 0) {
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        const pm = () => (m === i ? last[0] : (items[m] as [number, number])[0])
        if (l < items.length && (items[l] as [number, number])[0] < pm()) m = l
        if (r < items.length && (items[r] as [number, number])[0] < pm()) m = r
        if (m === i) break
        items[i] = items[m] as [number, number]
        i = m
      }
      items[i] = last
    }
    return top
  }
}
