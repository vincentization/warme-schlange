import type { AnyNode, AnyNodeId, WallNode } from '@pascal-app/core'
import type { Warning } from '../calc'
import { CIRCUIT_KIND, FLOOR_CIRCUIT_KIND, type FloorCircuitNode, type HeatingCircuitNode } from './schema'
import { findSlab, floorCircuitLabel } from './slab-adapter'

/** A circuit as far as feeding is concerned: who it is, and whom it asks for. */
export type FeedCircuit = { id: string; feedFrom: string; label: string }

/**
 * How every circuit in the project is fed, resolved.
 *
 * Each circuit has at most one predecessor and at most one successor, so the
 * circuits fall apart into chains: the first hangs on the manifold's Vorlauf,
 * each next one on the free end of the one before, and the last returns to the
 * manifold's Rücklauf. A circuit on its own is a chain of one.
 */
export type FeedTopology = {
  /** Circuit id → the chain from its first circuit down to it. */
  chains: Map<string, string[]>
  /** Circuit id → the circuit it feeds, if any. */
  successor: Map<string, string>
  /** The first circuit of every chain, in outlet order. */
  roots: string[]
  warnings: Warning[]
}

/**
 * The circuits that can take part in a series: the one laid circuit of each
 * wall and every floor circuit, in a stable order. A second node on a wall is
 * never laid — see `resolveCircuit` — and has no pipe ends to join.
 */
export function feedCircuits(nodes: Record<AnyNodeId, AnyNode>): FeedCircuit[] {
  const list: FeedCircuit[] = []
  const resolve = (id: AnyNodeId) => nodes[id]
  for (const node of Object.values(nodes)) {
    if ((node.type as string) === FLOOR_CIRCUIT_KIND) {
      const floor = node as unknown as FloorCircuitNode
      const slab = findSlab(floor, resolve)
      if (!slab) continue
      list.push({
        id: floor.id,
        feedFrom: floor.feedFrom ?? '',
        label: floorCircuitLabel(floor, slab, resolve),
      })
      continue
    }
    if ((node.type as string) !== CIRCUIT_KIND || !node.parentId) continue
    const wall = nodes[node.parentId as AnyNodeId] as unknown as WallNode | undefined
    if (!wall || wall.type !== 'wall') continue
    const first = (wall.children ?? []).find(
      (id) => (nodes[id as AnyNodeId]?.type as string | undefined) === CIRCUIT_KIND,
    )
    if (first !== undefined && first !== node.id) continue
    const circuit = node as unknown as HeatingCircuitNode
    list.push({ id: circuit.id, feedFrom: circuit.feedFrom ?? '', label: wall.name ?? wall.id })
  }
  return list.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
}

/**
 * Resolve what every circuit asked to be fed from into chains that can be
 * laid.
 *
 * Three things fall back to the manifold, each with a warning: a `feedFrom`
 * naming a circuit that is not there, a second circuit asking for a predecessor
 * that already feeds one (a circuit has one free end), and a cycle — which is
 * broken at its first member in the given order. Everything else is kept as
 * asked. A `feedFrom` that names the manifold, or nothing, is the plain case.
 */
export function resolveFeeds(circuits: FeedCircuit[], manifoldIds: string[] = []): FeedTopology {
  const byId = new Map(circuits.map((c) => [c.id, c]))
  const manifolds = new Set(manifoldIds)
  const warnings: Warning[] = []
  const predecessor = new Map<string, string>()
  const successor = new Map<string, string>()

  for (const circuit of circuits) {
    const wanted = circuit.feedFrom
    if (!wanted || manifolds.has(wanted)) continue
    const source = byId.get(wanted)
    if (!source || source.id === circuit.id) {
      warnings.push({
        code: 'feed-missing',
        message: `${circuit.label}: der speisende Kreis ist nicht mehr da — angeschlossen am Verteiler.`,
      })
      continue
    }
    const taken = successor.get(source.id)
    if (taken !== undefined) {
      warnings.push({
        code: 'feed-conflict',
        message:
          `${circuit.label}: ${source.label} speist schon ${byId.get(taken)?.label ?? taken} — ` +
          'ein Kreis hat nur ein freies Ende. Angeschlossen am Verteiler.',
      })
      continue
    }
    predecessor.set(circuit.id, source.id)
    successor.set(source.id, circuit.id)
  }

  // With one predecessor and one successor each, a cycle is a ring in which
  // every member has a predecessor. Break each at its first member.
  const settled = new Set<string>()
  for (const circuit of circuits) {
    if (settled.has(circuit.id)) continue
    const walked: string[] = []
    let at: string | undefined = circuit.id
    while (at !== undefined && !settled.has(at) && !walked.includes(at)) {
      walked.push(at)
      at = predecessor.get(at)
    }
    if (at !== undefined && walked.includes(at)) {
      const ring = walked.slice(walked.indexOf(at))
      const order = new Map(circuits.map((c, i) => [c.id, i]))
      const first = ring.reduce((a, b) => ((order.get(a) ?? 0) <= (order.get(b) ?? 0) ? a : b))
      const before = predecessor.get(first) as string
      predecessor.delete(first)
      successor.delete(before)
      warnings.push({
        code: 'feed-cycle',
        message:
          `${ring.map((id) => byId.get(id)?.label ?? id).join(' → ')}: die Reihenschaltung ` +
          `schließt sich im Kreis — ${byId.get(first)?.label ?? first} hängt am Verteiler.`,
      })
    }
    for (const id of walked) settled.add(id)
  }

  const chains = new Map<string, string[]>()
  const roots: string[] = []
  for (const circuit of circuits) {
    if (predecessor.has(circuit.id)) continue
    roots.push(circuit.id)
    const chain: string[] = []
    for (let at: string | undefined = circuit.id; at !== undefined; at = successor.get(at)) {
      chain.push(at)
      chains.set(at, [...chain])
    }
  }

  return { chains, successor, roots, warnings }
}

export type FeedOption = { value: string; label: string; disabled: boolean }

/**
 * What the inspector offers as a circuit's source: the manifold, and every
 * other circuit that could feed it.
 *
 * Circuits downstream of this one are left out — choosing one would close a
 * ring. Circuits that already feed another are shown but disabled, with the
 * reason in the label, so it is clear why they cannot be picked.
 */
export function feedOptions(nodes: Record<AnyNodeId, AnyNode>, selfId: string): FeedOption[] {
  const circuits = feedCircuits(nodes)
  const topology = resolveFeeds(circuits)
  const labels = new Map(circuits.map((c) => [c.id, c.label]))

  const downstream = new Set<string>()
  for (let at = topology.successor.get(selfId); at !== undefined; at = topology.successor.get(at)) {
    if (downstream.has(at)) break
    downstream.add(at)
  }

  const options: FeedOption[] = [{ value: '', label: 'Verteiler', disabled: false }]
  for (const circuit of circuits) {
    if (circuit.id === selfId || downstream.has(circuit.id)) continue
    const feeds = topology.successor.get(circuit.id)
    const busy = feeds !== undefined && feeds !== selfId
    options.push({
      value: circuit.id,
      label: busy
        ? `Kreis ${circuit.label} (speist ${labels.get(feeds) ?? feeds})`
        : `Kreis ${circuit.label}`,
      disabled: busy,
    })
  }
  return options
}
