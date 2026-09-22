import { describe, expect, test } from 'vitest'
import { wandheizungHostPanel, wandheizungPlugin } from './index'

describe('Wandheizung plugin manifest', () => {
  test('exports the stable plugin identity and node kinds', () => {
    expect(wandheizungPlugin.id).toBe('warmeschlange:wandheizung')
    expect(wandheizungPlugin.apiVersion).toBe(1)
    expect(wandheizungPlugin.nodes?.map((definition) => definition.kind)).toEqual([
      'wandheizung:heatingCircuit',
      'wandheizung:manifold',
      'wandheizung:connection',
      'wandheizung:keepOut',
      'wandheizung:floorCircuit',
      'wandheizung:floorKeepOut',
    ])
  })

  test('associates the panel with the plugin', () => {
    expect(wandheizungHostPanel.pluginId).toBe(wandheizungPlugin.id)
  })

  test('the circuit rebuilds from its wall, so it must not cache on itself', () => {
    // `geometryKey` would let the host skip a rebuild when only the wall
    // changed — the pipe route depends on the parent, so the key must be absent.
    const circuit = wandheizungPlugin.nodes?.[0] as Record<string, unknown>
    expect(circuit.geometry).toBeTypeOf('function')
    expect(circuit.geometryKey).toBeUndefined()
  })

  test('a floor circuit rebuilds from its slab and walls, so it must not cache on itself', () => {
    const floor = wandheizungPlugin.nodes?.[4] as Record<string, unknown>
    expect(floor.geometry).toBeTypeOf('function')
    expect(floor.geometryKey).toBeUndefined()
  })

  test('a connection rebuilds from two other nodes, so it must not cache either', () => {
    // Same reason as the circuit, twice over: the route hangs off the circuit
    // *and* the manifold, neither of which is this node.
    const connection = wandheizungPlugin.nodes?.[2] as Record<string, unknown>
    expect(connection.geometry).toBeTypeOf('function')
    expect(connection.geometryKey).toBeUndefined()
  })
})
