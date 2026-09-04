import type { ParametricDescriptor } from '@pascal-app/core'
import { LIMITS } from '../calc'
import { CONNECTION_CORNERS, PIPE_PATTERNS, RUN_DIRECTIONS } from './schema'
import type { HeatingCircuitNode } from './schema'

/**
 * The circuit's right-hand inspector. Everything here is a plain field on the
 * node, so the host renders the whole panel with no code of ours — the plugin
 * panel is for the things the inspector cannot do (creating circuits, the
 * project table).
 *
 * Lengths are metres on the node and metres in the inspector; the millimetre
 * figures the trade actually quotes (spacing, cover) are converted for display
 * in the panel, not stored that way.
 */
export const circuitParametrics: ParametricDescriptor<HeatingCircuitNode> = {
  groups: [
    {
      label: 'Verlegung',
      fields: [
        { key: 'side', kind: 'enum', options: ['front', 'back'], display: 'segmented' },
        { key: 'wallOffset', kind: 'number', unit: 'm', min: 0, max: 0.1, step: 0.005 },
        { key: 'pattern', kind: 'enum', options: [...PIPE_PATTERNS], display: 'segmented' },
        { key: 'runDirection', kind: 'enum', options: [...RUN_DIRECTIONS], display: 'segmented' },
        // Four corners are too wide for a segmented control — a plain list.
        { key: 'connectionCorner', kind: 'enum', options: [...CONNECTION_CORNERS] },
        { key: 'spacing', kind: 'number', unit: 'm', min: 0.05, max: 0.4, step: 0.01 },
        { key: 'edgeMargin', kind: 'number', unit: 'm', min: 0, max: 0.5, step: 0.01 },
        { key: 'maxCircuitLength', kind: 'number', unit: 'm', min: 10, max: 200, step: 5 },
        { key: 'connectionLength', kind: 'number', unit: 'm', min: 0, max: 100, step: 0.5 },
        { key: 'color', kind: 'color' },
      ],
    },
    {
      label: 'Kreis',
      fields: [
        { key: 'stripIndex', kind: 'number', min: 0, max: 63, step: 1 },
        { key: 'stripCount', kind: 'number', min: 1, max: 64, step: 1 },
      ],
    },
    {
      label: 'Temperaturen',
      fields: [
        { key: 'flowTemp', kind: 'number', unit: '°C', min: 20, max: 70, step: 1 },
        { key: 'returnTemp', kind: 'number', unit: '°C', min: 15, max: 65, step: 1 },
        { key: 'roomTemp', kind: 'number', unit: '°C', min: 15, max: 26, step: 0.5 },
      ],
    },
    {
      label: 'Aufbau',
      fields: [
        { key: 'coverThickness', kind: 'number', unit: 'm', min: 0.005, max: 0.06, step: 0.005 },
        {
          key: 'plasterConductivity',
          kind: 'number',
          unit: 'W/mK',
          min: 0.2,
          max: 2,
          step: 0.05,
        },
        {
          key: 'surfaceCoefficient',
          kind: 'number',
          unit: 'W/m²K',
          min: 5,
          max: 12,
          step: 0.1,
        },
        { key: 'pipeOuterDiameter', kind: 'number', unit: 'm', min: 0.008, max: 0.032, step: 0.001 },
        { key: 'pipeInnerDiameter', kind: 'number', unit: 'm', min: 0.005, max: 0.028, step: 0.001 },
      ],
    },
    {
      label: 'Außenwand',
      fields: [
        {
          key: 'exposure',
          kind: 'enum',
          options: ['auto', 'internal', 'external'],
          display: 'segmented',
        },
        {
          key: 'backResistance',
          kind: 'number',
          unit: 'm²K/W',
          min: 0.2,
          max: 10,
          step: 0.1,
          visibleIf: (n) => n.exposure !== 'internal',
        },
        {
          key: 'backAmbientTemp',
          kind: 'number',
          unit: '°C',
          min: -25,
          max: 20,
          step: 1,
          visibleIf: (n) => n.exposure !== 'internal',
        },
      ],
    },
  ],

  // Surfaced by the host next to the offending field rather than as a toast.
  invariants: [
    (n) =>
      n.spacing < LIMITS.minSpacing
        ? [
            {
              field: 'spacing',
              severity: 'warning' as const,
              msg: `Unter ${(LIMITS.minSpacing * 1000).toFixed(0)} mm ist der Biegeradius von 16×2 kritisch — Biegeform verwenden.`,
            },
          ]
        : [],
    (n) =>
      n.returnTemp >= n.flowTemp
        ? [
            {
              field: 'returnTemp',
              severity: 'error' as const,
              msg: 'Rücklauf muss unter dem Vorlauf liegen.',
            },
          ]
        : [],
    (n) =>
      n.pipeInnerDiameter >= n.pipeOuterDiameter
        ? [
            {
              field: 'pipeInnerDiameter',
              severity: 'error' as const,
              msg: 'Innendurchmesser muss kleiner als der Außendurchmesser sein.',
            },
          ]
        : [],
    (n) =>
      n.stripIndex >= n.stripCount
        ? [
            {
              field: 'stripIndex',
              severity: 'error' as const,
              msg: 'Streifenindex liegt außerhalb der Streifenanzahl.',
            },
          ]
        : [],
  ],
}
