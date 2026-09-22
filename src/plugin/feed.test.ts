import type { AnyNode, AnyNodeId } from '@pascal-app/core'
import { describe, expect, test } from 'vitest'
import { type FeedCircuit, feedCircuits, feedOptions, resolveFeeds } from './feed'
import { HeatingCircuitNode } from './schema'

const C = (id: string, feedFrom = ''): FeedCircuit => ({ id, feedFrom, label: id.toUpperCase() })

describe('resolveFeeds', () => {
  test('without any choices every circuit hangs straight on the manifold', () => {
    const topology = resolveFeeds([C('a'), C('b')])

    expect(topology.chains.get('a')).toEqual(['a'])
    expect(topology.chains.get('b')).toEqual(['b'])
    expect(topology.roots).toEqual(['a', 'b'])
    expect(topology.successor.size).toBe(0)
    expect(topology.warnings).toEqual([])
  })

  test('naming another circuit lays the two in series', () => {
    const topology = resolveFeeds([C('a'), C('b', 'a')])

    expect(topology.chains.get('b')).toEqual(['a', 'b'])
    expect(topology.successor.get('a')).toBe('b')
    // One chain, so one outlet on the manifold and one Rücklauf — b's.
    expect(topology.roots).toEqual(['a'])
    expect(topology.successor.has('b')).toBe(false)
  })

  test('chains can be longer than two, in any order of the list', () => {
    const topology = resolveFeeds([C('c', 'b'), C('a'), C('b', 'a')])

    expect(topology.chains.get('c')).toEqual(['a', 'b', 'c'])
    expect(topology.roots).toEqual(['a'])
  })

  test('naming the manifold is the same as naming nothing', () => {
    const topology = resolveFeeds([C('a', 'heatingmanifold_1')], ['heatingmanifold_1'])
    expect(topology.chains.get('a')).toEqual(['a'])
    expect(topology.warnings).toEqual([])
  })

  test('a circuit that is gone falls back to the manifold, with a warning', () => {
    const topology = resolveFeeds([C('b', 'gone')])

    expect(topology.chains.get('b')).toEqual(['b'])
    expect(topology.warnings.map((w) => w.code)).toEqual(['feed-missing'])
  })

  test('a ring is broken at its first member, with a warning', () => {
    const topology = resolveFeeds([C('a', 'b'), C('b', 'a')])

    expect(topology.chains.get('a')).toEqual(['a'])
    expect(topology.chains.get('b')).toEqual(['a', 'b'])
    expect(topology.warnings.map((w) => w.code)).toEqual(['feed-cycle'])
  })

  test('a circuit has one free end: the second to ask for it falls back, with a warning', () => {
    const topology = resolveFeeds([C('a'), C('b', 'a'), C('c', 'a')])

    expect(topology.chains.get('b')).toEqual(['a', 'b'])
    expect(topology.chains.get('c')).toEqual(['c'])
    expect(topology.warnings.map((w) => w.code)).toEqual(['feed-conflict'])
  })
})

/** Three walls, a circuit on each, and a second (never laid) circuit on the first. */
function scene(feeds: Record<string, string> = {}) {
  const nodes: Record<string, AnyNode> = {}
  for (const name of ['a', 'b', 'c']) {
    const id = `heatingcircuit_${name}`
    const children = name === 'a' ? [id, 'heatingcircuit_extra'] : [id]
    nodes[`wall_${name}`] = {
      id: `wall_${name}`,
      type: 'wall',
      name: `Wand ${name.toUpperCase()}`,
      children,
    } as unknown as AnyNode
    nodes[id] = HeatingCircuitNode.parse({
      id,
      parentId: `wall_${name}`,
      feedFrom: feeds[name] ?? '',
    }) as unknown as AnyNode
  }
  nodes.heatingcircuit_extra = HeatingCircuitNode.parse({
    id: 'heatingcircuit_extra',
    parentId: 'wall_a',
  }) as unknown as AnyNode
  return nodes as Record<AnyNodeId, AnyNode>
}

describe('feedCircuits', () => {
  test('one per wall, named after it — a second node on a wall lays nothing to join', () => {
    expect(feedCircuits(scene()).map((c) => c.label)).toEqual(['Wand A', 'Wand B', 'Wand C'])
  })
})

describe('feedOptions', () => {
  test('offers the manifold and every other circuit', () => {
    const options = feedOptions(scene(), 'heatingcircuit_a')
    expect(options.map((o) => o.value)).toEqual(['', 'heatingcircuit_b', 'heatingcircuit_c'])
  })

  test('leaves out circuits downstream, which would close a ring', () => {
    // a → b → c: a may not be fed from b or c.
    const nodes = scene({ b: 'heatingcircuit_a', c: 'heatingcircuit_b' })
    expect(feedOptions(nodes, 'heatingcircuit_a').map((o) => o.value)).toEqual([''])
  })

  test('shows a circuit that already feeds another, but not as a choice', () => {
    const nodes = scene({ b: 'heatingcircuit_a' })
    const option = feedOptions(nodes, 'heatingcircuit_c').find((o) => o.value === 'heatingcircuit_a')

    expect(option?.disabled).toBe(true)
    expect(option?.label).toContain('Wand B')
    // For b itself, a is its own source and stays selectable.
    const own = feedOptions(nodes, 'heatingcircuit_b').find((o) => o.value === 'heatingcircuit_a')
    expect(own?.disabled).toBe(false)
  })
})
