import type { AnyNodeDefinition, Plugin } from '@pascal-app/core'
import type { ComponentType } from 'react'
import { circuitDefinition, connectionDefinition, keepOutDefinition, manifoldDefinition } from './plugin/definition'
import { floorCircuitDefinition, floorKeepOutDefinition } from './plugin/floor-definition'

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
 * Six node kinds: a heating circuit that lives on a wall and one that lies on a
 * room's floor, the keep-out zones that tell each where not to go, a single
 * manifold per project, and the connection pipes the manifold lays to every
 * circuit. All of the planning
 * maths sits in `src/calc`, which knows nothing about Pascal — everything under
 * `src/plugin` is the adapter between the two.
 */
export const wandheizungPlugin: Plugin = {
  id: 'warmeschlange:wandheizung',
  apiVersion: 1,
  nodes: [
    circuitDefinition as unknown as AnyNodeDefinition,
    manifoldDefinition as unknown as AnyNodeDefinition,
    connectionDefinition as unknown as AnyNodeDefinition,
    keepOutDefinition as unknown as AnyNodeDefinition,
    floorCircuitDefinition as unknown as AnyNodeDefinition,
    floorKeepOutDefinition as unknown as AnyNodeDefinition,
  ],
}

export const wandheizungHostPanel: PluginHostPanel = {
  id: 'warmeschlange:wandheizung:panel',
  label: 'Wandheizung',
  icon: { kind: 'iconify', name: 'lucide:waves' },
  component: () => import('./plugin/panel'),
  pluginId: wandheizungPlugin.id,
  description:
    'Wand- und Fußbodenheizung mit Aluverbundrohr planen: Mäander, Schnecke, Rohrlängen und Heizleistung nach EN 1264.',
  creator: { name: 'warme-schlange' },
  pluginUrl: 'https://github.com/vincentschmidt/warme-schlange',
  defaultInstalled: true,
}

export {
  circuitDefinition,
  connectionDefinition,
  keepOutDefinition,
  manifoldDefinition,
} from './plugin/definition'
export { floorCircuitDefinition, floorKeepOutDefinition } from './plugin/floor-definition'
export { KEEPOUT_COLOR, keepOutRect } from './plugin/keepout'
export {
  MANIFOLD_MOUNT_LABELS,
  MANIFOLD_MOUNTS,
  type ManifoldModel,
  manifoldModel,
  manifoldModelGeometry,
  manifoldModelSize,
} from './plugin/models'
export {
  CIRCUIT_KIND,
  colorForIndex,
  CONNECTION_KIND,
  ConnectionNode,
  FLOOR_CIRCUIT_KIND,
  FLOOR_KEEPOUT_KIND,
  FloorCircuitNode,
  FloorKeepOutNode,
  HeatingCircuitNode,
  KEEPOUT_KIND,
  KEEPOUT_REASON_LABELS,
  KEEPOUT_REASONS,
  KeepOutNode,
  KeepOutReason,
  type KeepOutZone,
  MANIFOLD_KIND,
  ManifoldMount,
  ManifoldNode,
} from './plugin/schema'
// The pure planning core, usable on its own (see `./calc`).
export * from './calc'
