'use client'

import { type AnyNode, type AnyNodeId, useScene, type WallNode } from '@pascal-app/core'
import {
  ActionButton,
  MetricControl,
  PanelSection,
  SliderControl,
  useViewer,
} from '@pascal-app/editor'
import { useMemo } from 'react'
import {
  type CircuitRow,
  findCircuits,
  findManifold,
  projectWarnings,
  requiredCircuitCount,
  summarizeProject,
} from './project'
import { colorForIndex, HeatingCircuitNode, type KeepOutZone, ManifoldNode } from './schema'
import { wallLength } from './wall-adapter'

/** Select a single node in the scene. */
const select = (id: string) => useViewer.getState().setSelection({ selectedIds: [id] })

const m = (value: number) => `${value.toFixed(1)} m`
const m2 = (value: number) => `${value.toFixed(2)} m²`
const w = (value: number) => `${Math.round(value)} W`

/**
 * The Wandheizung panel.
 *
 * Two jobs the right-hand inspector cannot do: turning a selected wall into a
 * set of circuits, and showing the project roll-up. Per-circuit tuning stays in
 * the inspector, which the node's `parametrics` already generates.
 */
export default function WandheizungPanel() {
  const nodes = useScene((s) => s.nodes)
  const selectedIds = useViewer((s) => s.selection.selectedIds)

  const summary = useMemo(() => summarizeProject(nodes), [nodes])
  const warnings = useMemo(() => projectWarnings(summary), [summary])

  // The selected wall, if exactly one wall is selected.
  const selectedWall = useMemo(() => {
    const walls = selectedIds
      .map((id) => nodes[id as AnyNodeId])
      .filter((node): node is AnyNode => node?.type === 'wall')
    return walls.length === 1 ? (walls[0] as unknown as WallNode) : null
  }, [selectedIds, nodes])

  const circuitsOnSelectedWall = useMemo(
    () =>
      selectedWall
        ? findCircuits(nodes).filter((circuit) => circuit.parentId === selectedWall.id)
        : [],
    [selectedWall, nodes],
  )

  return (
    <div className="flex flex-col gap-4 p-4 text-sidebar-foreground">
      <header className="flex items-center justify-between">
        <h2 className="font-semibold text-base">Wandheizung</h2>
        <span className="rounded-full bg-sidebar-accent px-2 py-0.5 text-sidebar-foreground/70 text-xs">
          {summary.plan.circuitCount} Kreise
        </span>
      </header>

      <WallSection
        circuitCount={circuitsOnSelectedWall.length}
        nodes={nodes}
        wall={selectedWall}
      />
      <KeepOutSection circuits={circuitsOnSelectedWall} wall={selectedWall} />
      <ManifoldSection nodes={nodes} />
      <ResultsTable rows={summary.rows} />
      <Totals summary={summary} />
      {warnings.length > 0 && <Warnings messages={warnings.map((x) => x.message)} />}
    </div>
  )
}

/** Create / remove the circuits on the wall the user has selected. */
function WallSection({
  wall,
  circuitCount,
  nodes,
}: {
  wall: WallNode | null
  circuitCount: number
  nodes: Record<AnyNodeId, AnyNode>
}) {
  if (!wall) {
    return (
      <PanelSection title="Wand">
        <p className="px-3 py-2 text-sidebar-foreground/50 text-xs leading-relaxed">
          Eine Wand in der Szene auswählen, um Heizkreise darauf anzulegen.
        </p>
      </PanelSection>
    )
  }

  const apply = () => layCircuits(wall, nodes)
  const clear = () => {
    const deleteNodes = useScene.getState().deleteNodes
    deleteNodes(
      findCircuits(nodes)
        .filter((circuit) => circuit.parentId === wall.id)
        .map((circuit) => circuit.id as AnyNodeId),
    )
  }

  return (
    <PanelSection title="Wand">
      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-sidebar-foreground/60">{wall.name ?? wall.id}</span>
          <span className="text-sidebar-foreground/60">{m(wallLength(wall))}</span>
        </div>
        <div className="flex gap-2">
          <ActionButton
            label={circuitCount > 0 ? 'Neu berechnen' : 'Kreise anlegen'}
            onClick={apply}
          />
          {circuitCount > 0 && <ActionButton label="Entfernen" onClick={clear} />}
        </div>
        <p className="text-[11px] text-sidebar-foreground/50 leading-relaxed">
          Teilt die belegbare Fläche in gleich breite vertikale Streifen, einen Kreis je Streifen.
          Streifenanzahl und alle Parameter danach im Inspektor je Kreis.
        </p>
      </div>
    </PanelSection>
  )
}

/**
 * Replace the wall's circuits with a freshly split set.
 *
 * The strip count comes from the planner: the smallest number of strips that
 * keeps every circuit under the maximum length. Existing circuits on the wall
 * are reused as the template, so a re-run keeps whatever the user has tuned.
 */
function layCircuits(wall: WallNode, nodes: Record<AnyNodeId, AnyNode>) {
  const scene = useScene.getState()
  const existing = findCircuits(nodes).filter((circuit) => circuit.parentId === wall.id)
  const template = existing[0] ?? (HeatingCircuitNode.parse({}) as HeatingCircuitNode)

  const count = requiredCircuitCount(template, wall, nodes)
  if (count === 0) {
    // Nothing can be laid — leave the wall alone rather than deleting silently.
    return
  }

  scene.deleteNodes(existing.map((circuit) => circuit.id as AnyNodeId))
  for (let index = 0; index < count; index++) {
    const node = HeatingCircuitNode.parse({
      ...template,
      id: undefined,
      parentId: wall.id,
      stripIndex: index,
      stripCount: count,
      color: colorForIndex(index),
    })
    scene.createNode(node as unknown as AnyNode, wall.id as AnyNodeId)
  }
}

/**
 * Manual keep-out rectangles for the selected wall, in wall-local metres:
 * `u` along the wall from its start, `v` up from the floor — the same frame the
 * openings use, so a zone reads the same way as a window does.
 *
 * Zones belong to the wall, not to one circuit, so an edit is written to every
 * circuit on the wall at once. Keeping them on the circuit nodes is what lets
 * each circuit re-lay itself from its own fields plus the wall.
 */
function KeepOutSection({
  wall,
  circuits,
}: {
  wall: WallNode | null
  circuits: HeatingCircuitNode[]
}) {
  if (!wall || circuits.length === 0) return null

  const zones = circuits[0]?.keepOut ?? []

  const write = (next: KeepOutZone[]) => {
    const updateNodes = useScene.getState().updateNodes
    updateNodes(
      circuits.map((circuit) => ({
        id: circuit.id as AnyNodeId,
        data: { keepOut: next } as Partial<AnyNode>,
      })),
    )
  }

  const add = () =>
    write([...zones, { u0: 0, v0: 0, u1: Math.min(0.5, wallLength(wall)), v1: 0.5 }])

  const update = (index: number, patch: Partial<KeepOutZone>) =>
    write(zones.map((zone, i) => (i === index ? { ...zone, ...patch } : zone)))

  const remove = (index: number) => write(zones.filter((_, i) => i !== index))

  return (
    <PanelSection title={`Sperrzonen (${zones.length})`}>
      <div className="flex flex-col gap-3 px-3 py-2">
        {zones.map((zone, index) => (
          // Zones have no id and are reordered only by deletion, so the index
          // is the stable identity here.
          // biome-ignore lint/suspicious/noArrayIndexKey: zones are positional
          <div className="flex flex-col gap-1.5" key={index}>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-sidebar-foreground/50">Zone {index + 1}</span>
              <button
                className="text-[11px] text-sidebar-foreground/40 hover:text-sidebar-foreground"
                onClick={() => remove(index)}
                type="button"
              >
                Entfernen
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <MetricControl
                label="u₀"
                onChange={(v) => update(index, { u0: v })}
                step={0.05}
                unit="m"
                value={zone.u0}
              />
              <MetricControl
                label="u₁"
                onChange={(v) => update(index, { u1: v })}
                step={0.05}
                unit="m"
                value={zone.u1}
              />
              <MetricControl
                label="v₀"
                onChange={(v) => update(index, { v0: v })}
                step={0.05}
                unit="m"
                value={zone.v0}
              />
              <MetricControl
                label="v₁"
                onChange={(v) => update(index, { v1: v })}
                step={0.05}
                unit="m"
                value={zone.v1}
              />
            </div>
          </div>
        ))}
        <ActionButton label="Sperrzone hinzufügen" onClick={add} />
      </div>
    </PanelSection>
  )
}

/** Manifold position and the project-wide waste allowance. */
function ManifoldSection({ nodes }: { nodes: Record<AnyNodeId, AnyNode> }) {
  const manifold = findManifold(nodes)

  const place = () => {
    const node = ManifoldNode.parse({}) as ManifoldNode
    useScene.getState().createNode(node as unknown as AnyNode)
  }

  const setWaste = (value: number) => {
    if (!manifold) return
    useScene
      .getState()
      .updateNode(manifold.id as AnyNodeId, { wasteFactor: value } as Partial<AnyNode>)
  }

  return (
    <PanelSection title="Heizkreisverteiler">
      <div className="flex flex-col gap-2 px-3 py-2">
        {manifold ? (
          <>
            <div className="flex items-center justify-between text-xs">
              <span className="text-sidebar-foreground/60">Position</span>
              <span className="tabular-nums text-sidebar-foreground/60">
                {manifold.position.map((v) => v.toFixed(2)).join(' / ')}
              </span>
            </div>
            <ActionButton
              label="Auswählen"
              onClick={() => select(manifold.id)}
            />
            <SliderControl
              label="Verschnitt"
              max={0.3}
              min={0}
              onChange={setWaste}
              step={0.01}
              unit="%"
              value={manifold.wasteFactor}
            />
          </>
        ) : (
          <>
            <ActionButton label="Verteiler setzen" onClick={place} />
            <p className="text-[11px] text-sidebar-foreground/50 leading-relaxed">
              Setzt den Verteiler im Ursprung; danach in der Szene verschieben. Die Anbindelänge
              wird je Kreis von Hand eingetragen und zählt doppelt.
            </p>
          </>
        )}
      </div>
    </PanelSection>
  )
}

/** One row per circuit: wall, area, pipe length, output. */
function ResultsTable({ rows }: { rows: CircuitRow[] }) {
  if (rows.length === 0) {
    return (
      <PanelSection title="Kreise">
        <p className="px-3 py-2 text-sidebar-foreground/50 text-xs">Noch keine Kreise angelegt.</p>
      </PanelSection>
    )
  }

  return (
    <PanelSection title="Kreise">
      <div className="overflow-x-auto px-1 pb-2">
        <table className="w-full text-[11px] tabular-nums">
          <thead className="text-sidebar-foreground/45">
            <tr className="text-left">
              <th className="px-2 py-1 font-medium">Wand</th>
              <th className="px-2 py-1 text-right font-medium">Fläche</th>
              <th className="px-2 py-1 text-right font-medium">Rohr</th>
              <th className="px-2 py-1 text-right font-medium">Leistung</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                className="cursor-pointer border-sidebar-border/30 border-t hover:bg-sidebar-accent/40"
                key={row.nodeId}
                onClick={() => select(row.nodeId)}
              >
                <td className="px-2 py-1">
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ background: row.color }}
                    />
                    <span className="truncate">
                      {row.wallName}
                      <span className="text-sidebar-foreground/40"> #{row.index}</span>
                    </span>
                  </span>
                </td>
                <td className="px-2 py-1 text-right">{m2(row.area)}</td>
                <td className="px-2 py-1 text-right">{m(row.pipeLength)}</td>
                <td className="px-2 py-1 text-right">{w(row.power)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PanelSection>
  )
}

/** Project roll-up: the numbers you order and size the pump from. */
function Totals({ summary }: { summary: ReturnType<typeof summarizeProject> }) {
  const { plan, wasteFactor } = summary
  if (plan.circuitCount === 0) return null

  const entries: Array<[string, string]> = [
    ['Fläche', m2(plan.area)],
    ['Rohr netto', m(plan.pipeLength)],
    [`Rohr inkl. ${(wasteFactor * 100).toFixed(0)} % Verschnitt`, m(plan.pipeLengthWithWaste)],
    ['Leistung', w(plan.power)],
  ]

  return (
    <PanelSection title="Projekt">
      <dl className="flex flex-col gap-1 px-3 py-2 text-xs">
        {entries.map(([label, value]) => (
          <div className="flex items-center justify-between" key={label}>
            <dt className="text-sidebar-foreground/55">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </PanelSection>
  )
}

function Warnings({ messages }: { messages: string[] }) {
  return (
    <PanelSection title={`Hinweise (${messages.length})`}>
      <ul className="flex flex-col gap-1.5 px-3 py-2">
        {messages.map((message) => (
          <li className="flex gap-1.5 text-[11px] leading-relaxed text-amber-400/90" key={message}>
            <span aria-hidden>▲</span>
            <span>{message}</span>
          </li>
        ))}
      </ul>
    </PanelSection>
  )
}
