import type { AnyNodeDefinition, Plugin } from '@pascal-app/core'
import type { ComponentType } from 'react'
import { circuitDefinition, manifoldDefinition } from './plugin/definition'

type PluginHostPanel = {
  id: string
  label: string
  icon: { kind: 'iconify'; name: string }
  component: () => Promise<{ default: ComponentType }>
  pluginId: string
  description: string
  creator: { name: string; url?: string }
  pluginUrl: string
  defaultInstalled: boolean
}

/**
 * The Wandheizung plugin manifest.
 *
 * Two node kinds: a heating circuit that lives on a wall, and a single manifold
 * marker per project. All of the planning maths sits in `src/calc`, which knows
 * nothing about Pascal — everything under `src/plugin` is the adapter between
 * the two.
 */
export const wandheizungPlugin: Plugin = {
  id: 'warmeschlange:wandheizung',
  apiVersion: 1,
  nodes: [
    circuitDefinition as unknown as AnyNodeDefinition,
    manifoldDefinition as unknown as AnyNodeDefinition,
  ],
}

export const wandheizungHostPanel: PluginHostPanel = {
  id: 'warmeschlange:wandheizung:panel',
  label: 'Wandheizung',
  icon: { kind: 'iconify', name: 'lucide:waves' },
  component: () => import('./plugin/panel'),
  pluginId: wandheizungPlugin.id,
  description:
    'Wandheizung mit Aluverbundrohr planen: Mäander, Rohrlängen und Heizleistung nach EN 1264.',
  creator: { name: 'warme-schlange' },
  pluginUrl: 'https://github.com/vincentschmidt/warme-schlange',
  defaultInstalled: true,
}

export { circuitDefinition, manifoldDefinition } from './plugin/definition'
export {
  CIRCUIT_KIND,
  colorForIndex,
  HeatingCircuitNode,
  type KeepOutZone,
  MANIFOLD_KIND,
  ManifoldNode,
} from './plugin/schema'
// The pure planning core, usable on its own (see `./calc`).
export * from './calc'
