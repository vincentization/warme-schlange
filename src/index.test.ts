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

  test('everything the library arms is placed by pointing at it', () => {
    // The library arms a kind by its own name (`setTool(kind)`), so a kind it
    // offers without a `tool` module arms nothing and the next click is lost.
    // `drawTool` is the same statement to the host: this kind is drawn, not
    // dropped. The connection pipes are derived and belong in neither.
    const placed = ['heatingCircuit', 'manifold', 'keepOut', 'floorCircuit', 'floorKeepOut']
    for (const name of placed) {
      const definition = wandheizungPlugin.nodes?.find(
        (node) => node.kind === `wandheizung:${name}`,
      ) as Record<string, unknown> | undefined
      expect(definition?.tool, name).toBeTypeOf('function')
      expect((definition?.capabilities as { drawTool?: boolean })?.drawTool, name).toBe(true)
    }
  })

  test('a connection rebuilds from two other nodes, so it must not cache either', () => {
    // Same reason as the circuit, twice over: the route hangs off the circuit
    // *and* the manifold, neither of which is this node.
    const connection = wandheizungPlugin.nodes?.[2] as Record<string, unknown>
    expect(connection.geometry).toBeTypeOf('function')
    expect(connection.geometryKey).toBeUndefined()
  })
})
