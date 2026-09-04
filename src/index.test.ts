import { describe, expect, test } from 'vitest'
import { wandheizungHostPanel, wandheizungPlugin } from './index'

describe('Wandheizung plugin manifest', () => {
  test('exports the stable plugin identity and node kinds', () => {
    expect(wandheizungPlugin.id).toBe('warmeschlange:wandheizung')
    expect(wandheizungPlugin.apiVersion).toBe(1)
    expect(wandheizungPlugin.nodes?.map((definition) => definition.kind)).toEqual([
      'wandheizung:heatingCircuit',
      'wandheizung:manifold',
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
})
