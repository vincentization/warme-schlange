'use client'

import { type AnyNode, type AnyNodeId, useScene, type WallNode } from '@pascal-app/core'
import { useEffect, useRef } from 'react'
import { assignLanes, type RouteLeg } from '../calc'
import { connectionSignature, resolveConnection, type SignatureMember } from './connection'
import { feedCircuits, resolveFeeds } from './feed'
import { findCircuits, findConnections, findFloorCircuits, findManifold } from './project'
import {
  ConnectionNode,
  FLOOR_CIRCUIT_KIND,
  type FloorCircuitNode,
  type HeatingCircuitNode,
  type ManifoldNode,
} from './schema'
import { findSlab, levelChildren, slabSignature } from './slab-adapter'
import { levelWalls, wallsSignature } from './walls'

/** The fields of a connection this system decides, besides which circuit it feeds. */
type Resolved = Pick<ConnectionNode, 'chain' | 'returns' | 'outlet' | 'flowLane' | 'returnLane'>

const RESOLVED_KEYS = ['chain', 'returns', 'outlet', 'flowLane', 'returnLane'] as const

const sameResolved = (a: Resolved, b: Resolved) =>
  RESOLVED_KEYS.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]))

/**
 * Keeps one connection per circuit alive, for as long as there is a manifold to
 * connect it to — and keeps what it stores in step with the scene.
 *
 * Setting the manifold is the trigger: from that moment every circuit gets its
 * connection, laid along the walls, and a circuit added later gets one as soon
 * as it appears. Removing the manifold — or the circuit — takes it away again.
 * The user never creates or deletes one by hand, which is why the node kind is
 * not deletable.
 *
 * Three things are resolved here, where the whole scene is in view, and written
 * onto the connection so its geometry can be drawn from the node alone:
 *
 *   • the series each circuit is part of (`feedFrom`, through `resolveFeeds`),
 *   • the outlet pair each series takes on the manifold,
 *   • the lanes — which pipes along a shared stretch of wall go above which.
 *
 * Nothing about the route itself is stored, so keeping it in step is otherwise
 * only a matter of marking dirty: a connection is drawn in level coordinates
 * and runs along every wall of the level, so it has to be rebuilt whenever a
 * wall or the manifold moves or a circuit of its series changes shape.
 * `connectionSignature` is exactly that set of inputs.
 */
export default function ManifoldConnectionSystem() {
  const signatures = useRef(new Map<string, string>())
  const seen = useRef<Record<AnyNodeId, AnyNode> | null>(null)

  useEffect(() => {
    const evaluate = (nodes: Record<AnyNodeId, AnyNode>) => {
      const scene = useScene.getState()
      // A read-only scene is someone else's; leave it exactly as it loaded.
      // Nothing is remembered either, so lifting the flag syncs from scratch.
      if (scene.readOnly) return

      // Every store write notifies, marking dirty included — and zustand hands
      // out a new `nodes` object only when a node actually changed. Everything
      // below is read out of `nodes`, so an unchanged reference has nothing new
      // to say, and this also keeps our own writes from looping back in.
      if (nodes === seen.current) return
      seen.current = nodes

      const changes = syncConnections(nodes, signatures.current)
      signatures.current = changes.signatures

      if (changes.create.length > 0 || changes.remove.length > 0 || changes.update.length > 0) {
        scene.applyNodeChanges({
          create: changes.create.map((node) => ({
            node: node as unknown as AnyNode,
            parentId: node.parentId as AnyNodeId,
          })),
          update: changes.update.map(({ id, data }) => ({
            id: id as AnyNodeId,
            data: data as Partial<AnyNode>,
          })),
          delete: changes.remove as AnyNodeId[],
        })
      }
      for (const id of changes.dirty) scene.markDirty(id as AnyNodeId)
    }

    evaluate(useScene.getState().nodes)
    return useScene.subscribe((state) => evaluate(state.nodes))
  }, [])

  return null
}

/** What `syncConnections` wants done to the scene. */
export type ConnectionChanges = {
  create: ConnectionNode[]
  update: Array<{ id: string; data: Partial<ConnectionNode> }>
  remove: string[]
  /** Connections whose route moved without a write to them. */
  dirty: string[]
  /** The signatures to compare the next pass against. */
  signatures: Map<string, string>
}

/**
 * One pass of the system, without touching the store: given the scene and the
 * signatures of the last pass, what to create, update, delete and mark dirty.
 */
export function syncConnections(
  nodes: Record<AnyNodeId, AnyNode>,
  previous: Map<string, string>,
): ConnectionChanges {
  const connections = findConnections(nodes)
  const manifold = findManifold(nodes)

  if (!manifold) {
    return {
      create: [],
      update: [],
      remove: connections.map((connection) => connection.id),
      dirty: [],
      signatures: new Map(),
    }
  }

  const topology = resolveFeeds(feedCircuits(nodes), [manifold.id])
  const outletOf = new Map(topology.roots.map((id, index) => [id, index]))

  const create: ConnectionNode[] = []
  const remove = new Set<string>()
  /** Every surviving connection as it is about to be. */
  const desired = new Map<string, { node: ConnectionNode; levelId: string }>()

  const byCircuit = new Map<string, typeof connections>()
  for (const connection of connections) {
    const list = byCircuit.get(connection.circuitId)
    if (list) list.push(connection)
    else byCircuit.set(connection.circuitId, [connection])
  }

  const circuits = [...findCircuits(nodes), ...findFloorCircuits(nodes)]
  const known = new Set<string>(circuits.map((circuit) => circuit.id))

  /** The level a circuit's connection is drawn on: its wall's, or its own for a floor. */
  const levelOf = (circuit: { parentId: string | null; type: string }): string | null => {
    if (!circuit.parentId) return null
    const parent = nodes[circuit.parentId as AnyNodeId]
    if ((circuit.type as string) === FLOOR_CIRCUIT_KIND) {
      return parent?.type === 'level' ? circuit.parentId : null
    }
    const wall = parent as unknown as WallNode | undefined
    return wall?.type === 'wall' && wall.parentId ? wall.parentId : null
  }

  for (const circuit of circuits) {
    // A circuit that is not on a wall of a level, or on a level, has no frame
    // to be drawn in — skip it rather than guess one.
    const levelId = levelOf(circuit)
    if (!levelId) continue

    const existing = byCircuit.get(circuit.id) ?? []
    // Exactly one survivor per circuit: the first that still names this
    // manifold and sits in the level the wall is on. Everything else is left
    // over from a manifold that was replaced or a wall that moved level, and
    // would otherwise draw a second pipe on top of the first.
    const kept = existing.find(
      (connection) => connection.manifoldId === manifold.id && connection.parentId === levelId,
    )
    for (const connection of existing) {
      if (connection !== kept) remove.add(connection.id)
    }

    const chain = topology.chains.get(circuit.id) ?? [circuit.id]
    const topologyFields = {
      chain,
      returns: !topology.successor.has(circuit.id),
      outlet: outletOf.get(chain[0] as string) ?? 0,
    }

    if (kept) {
      desired.set(kept.id, { node: { ...kept, ...topologyFields }, levelId })
    } else {
      const node = ConnectionNode.parse({
        parentId: levelId,
        circuitId: circuit.id,
        manifoldId: manifold.id,
        ...topologyFields,
      })
      create.push(node)
      desired.set(node.id, { node, levelId })
    }
  }

  for (const connection of connections) {
    if (!known.has(connection.circuitId)) remove.add(connection.id)
  }

  // What moves each pipe, against the scene as it is about to be.
  const view: Record<string, AnyNode> = { ...nodes }
  for (const { node } of desired.values()) view[node.id] = node as unknown as AnyNode
  const resolve = (id: AnyNodeId) => view[id]
  const childrenOf = (wall: WallNode) =>
    (wall.children ?? [])
      .map((id) => view[id as AnyNodeId])
      .filter((child): child is AnyNode => child !== undefined)

  const levelSignatures = new Map<string, string>()
  const wallsOf = (levelId: string) => {
    let signature = levelSignatures.get(levelId)
    if (signature === undefined) {
      signature = wallsSignature(levelWalls(resolve, levelId))
      levelSignatures.set(levelId, signature)
    }
    return signature
  }
  const manifoldWall = manifold.parentId
    ? (nodes[manifold.parentId as AnyNodeId] as unknown as WallNode | undefined)
    : undefined

  const signatures = new Map<string, string>()
  for (const { node, levelId } of desired.values()) {
    signatures.set(
      node.id,
      signatureOf(manifold, manifoldWall, node, levelId, view, childrenOf, wallsOf),
    )
  }

  // Lanes depend on every route at once, so they are handed out again whenever
  // anything a route depends on has changed — and only then.
  const current = (id: string) => nodes[id as AnyNodeId] as unknown as ConnectionNode | undefined
  const moved =
    [...desired.values()].some(({ node }) => {
      const now = current(node.id)
      return !now || !sameResolved(now, node)
    }) ||
    signatures.size !== previous.size ||
    [...signatures].some(([id, signature]) => previous.get(id) !== signature)

  if (moved) {
    const ordered = [...desired.values()]
      .map(({ node }) => node)
      .sort(
        (a, b) =>
          a.outlet - b.outlet ||
          a.chain.length - b.chain.length ||
          a.circuitId.localeCompare(b.circuitId),
      )
    const runs: Array<{ key: string; legs: RouteLeg[] | null }> = []
    for (const node of ordered) {
      const routed = resolveConnection(node, resolve, childrenOf)
      runs.push({ key: `${node.id}:flow`, legs: routed?.legs.flow ?? null })
      if (node.returns) runs.push({ key: `${node.id}:ret`, legs: routed?.legs.ret ?? null })
    }
    const lanes = assignLanes(runs)
    for (const node of ordered) {
      node.flowLane = lanes.get(`${node.id}:flow`) ?? 0
      // A circuit with no Rücklauf of its own keeps the lane it had.
      if (node.returns) {
        const ret = lanes.get(`${node.id}:ret`) ?? 1
        node.returnLane = ret === node.flowLane ? ret + 1 : ret
      }
    }
  }

  const update: ConnectionChanges['update'] = []
  for (const { node } of desired.values()) {
    const now = current(node.id)
    if (now && !sameResolved(now, node)) {
      update.push({
        id: node.id,
        data: {
          chain: node.chain,
          returns: node.returns,
          outlet: node.outlet,
          flowLane: node.flowLane,
          returnLane: node.returnLane,
        },
      })
    }
  }

  // A connection written to is dirtied by the write; one that is new mounts
  // dirty. Everything else whose inputs moved has to be told.
  const written = new Set(update.map(({ id }) => id))
  const dirty = [...signatures]
    .filter(([id, signature]) => {
      const before = previous.get(id)
      return before !== undefined && before !== signature && !written.has(id)
    })
    .map(([id]) => id)

  return { create, update, remove: [...remove], dirty, signatures }
}

/** Everything that moves one connection, down its whole series. */
function signatureOf(
  manifold: ManifoldNode,
  manifoldWall: WallNode | undefined,
  connection: ConnectionNode,
  levelId: string,
  view: Record<string, AnyNode>,
  childrenOf: (wall: WallNode) => AnyNode[],
  wallsOf: (levelId: string) => string,
): string {
  const members: SignatureMember[] = []
  const ids = connection.chain.length > 0 ? connection.chain : [connection.circuitId]
  const levels = new Set([levelId])
  const resolve = (id: AnyNodeId) => view[id]
  for (const id of ids) {
    if ((view[id]?.type as string | undefined) === FLOOR_CIRCUIT_KIND) {
      const floor = view[id] as unknown as FloorCircuitNode
      const slab = findSlab(floor, resolve)
      if (floor.parentId) levels.add(floor.parentId)
      members.push({
        floor,
        room: slab ? slabSignature(slab, levelChildren(resolve, floor.parentId)) : '',
      })
      continue
    }
    const circuit = view[id] as unknown as HeatingCircuitNode | undefined
    const wall = circuit?.parentId
      ? (view[circuit.parentId] as unknown as WallNode | undefined)
      : undefined
    if (!circuit || !wall || wall.type !== 'wall') continue
    if (wall.parentId) levels.add(wall.parentId)
    members.push({ circuit, wall, children: childrenOf(wall) })
  }
  const walls = [...levels].map(wallsOf).join('/')
  return connectionSignature(manifold, manifoldWall, members, walls)
}
