'use client'

import { useScene } from '@pascal-app/core'
import { useMemo } from 'react'
import { feedOptions } from './feed'
import type { HeatingCircuitNode } from './schema'

/**
 * „Gespeist von": where a circuit takes its Vorlauf from.
 *
 * A custom field because the choices come out of the scene — the other
 * circuits — and an `enum` field's options are fixed on the descriptor; the
 * host's `ref` kind would fit but is not rendered in plugin API v1. Styled like
 * the host's own enum dropdown so it sits in the inspector unnoticed.
 *
 * Picking a circuit lays the two in series: the manifold feeds that circuit,
 * its free end feeds this one, and this one returns to the manifold. Circuits
 * downstream of this one are not offered, so a ring cannot be picked.
 */
export function FeedField({
  node,
  onUpdate,
}: {
  node: HeatingCircuitNode
  onUpdate: (patch: Partial<HeatingCircuitNode>) => void
}) {
  const nodes = useScene((state) => state.nodes)
  const options = useMemo(() => feedOptions(nodes, node.id), [nodes, node.id])
  const value = node.feedFrom ?? ''
  const known = options.some((option) => option.value === value)

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2">
      <span className="shrink-0 text-foreground/80 text-xs">Gespeist von</span>
      <select
        className="min-w-0 rounded-md border border-border/50 bg-[#2C2C2E] px-2 py-1 text-foreground text-xs focus:outline-none focus:ring-1 focus:ring-foreground/30"
        onChange={(event) => onUpdate({ feedFrom: event.target.value })}
        value={value}
      >
        {!known && <option value={value}>Nicht mehr vorhanden</option>}
        {options.map((option) => (
          <option disabled={option.disabled} key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}
