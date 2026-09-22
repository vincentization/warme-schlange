'use client'

import { type AnyNode, type AnyNodeId, type SlabNode, useScene, type WallNode } from '@pascal-app/core'
import { ActionButton, PanelSection, useViewer } from '@pascal-app/editor'
import { useMemo } from 'react'
import { polygonArea } from '../calc'
import { resolveFloorCircuit } from './floor-resolve'
import { circuitsOnSlab, circuitsOnWall } from './lay'
import { ObjectLibrary } from './library'
import { type CircuitRow, findCircuits, projectWarnings, summarizeProject } from './project'
import type { FloorCircuitNode } from './schema'
import { floorCircuitLabel, slabOutline } from './slab-adapter'
import { wallLength } from './wall-adapter'

/** Select a single node in the scene. */
const select = (id: string) => useViewer.getState().setSelection({ selectedIds: [id] })

const m = (value: number) => `${value.toFixed(1)} m`
const m2 = (value: number) => `${value.toFixed(2)} m²`
const w = (value: number) => `${Math.round(value)} W`

/**
 * The Wandheizung panel.
 *
 * The library on top — pick a kind, click where it goes — and below it what the
 * right-hand inspector cannot show: what the selected wall or floor carries,
 * and the project roll-up. Per-circuit tuning stays in the inspector, which the
 * node's `parametrics` already generates, and *laying* a circuit is the
 * library's gesture, not a button here: a click on a wall face names the wall
 * and the side it goes on, which a button on a selection cannot.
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

  // The selected slab, if exactly one slab is selected.
  const selectedSlab = useMemo(() => {
    const slabs = selectedIds
      .map((id) => nodes[id as AnyNodeId])
      .filter((node): node is AnyNode => node?.type === 'slab')
    return slabs.length === 1 ? (slabs[0] as unknown as SlabNode) : null
  }, [selectedIds, nodes])

  const circuitsOnSelectedWall = useMemo(
    () => (selectedWall ? circuitsOnWall(selectedWall, nodes) : []),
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

      <ObjectLibrary nodes={nodes} />
      <WallSection
        circuitCount={circuitsOnSelectedWall.length}
        nodes={nodes}
        wall={selectedWall}
      />
      <FloorSection nodes={nodes} slab={selectedSlab} />
      <ResultsTable rows={summary.rows} />
      <Totals summary={summary} />
      {warnings.length > 0 && <Warnings messages={warnings.map((x) => x.message)} />}
    </div>
  )
}

/** What the selected wall carries, and the way to take it off again. */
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
          Eine Wand auswählen, um ihren Heizkreis hier zu sehen. Angelegt wird er oben in der
          Bibliothek: „Heizkreis Wand“ wählen und die Wandfläche anklicken.
        </p>
      </PanelSection>
    )
  }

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
          {circuitCount > 1 && (
            <ActionButton label="Zusammenfassen" onClick={() => mergeCircuits(wall, nodes)} />
          )}
          {circuitCount > 0 && <ActionButton label="Entfernen" onClick={clear} />}
        </div>
        <p className="text-[11px] text-sidebar-foreground/50 leading-relaxed">
          {circuitCount === 0
            ? 'Noch kein Kreis. In der Bibliothek „Heizkreis Wand“ wählen und die Wandfläche anklicken, die belegt werden soll.'
            : 'Eine Wand ist ein Heizkreis. Der Rohrverlauf folgt der Wand, ihren Öffnungen und Sperrzonen von selbst; Verlegeart, Laufrichtung und Anschlussecke lassen sich jederzeit im Inspektor ändern.'}
        </p>
      </div>
    </PanelSection>
  )
}

/** What the selected floor carries, and the way to take it off again. */
function FloorSection({
  slab,
  nodes,
}: {
  slab: SlabNode | null
  nodes: Record<AnyNodeId, AnyNode>
}) {
  if (!slab) {
    return (
      <PanelSection title="Boden">
        <p className="px-3 py-2 text-sidebar-foreground/50 text-xs leading-relaxed">
          Einen Boden auswählen, um seinen Heizkreis hier zu sehen. Angelegt wird er oben in der
          Bibliothek: „Heizkreis Boden“ wählen und den Boden des Raums anklicken.
        </p>
      </PanelSection>
    )
  }
  return <SlabCircuit nodes={nodes} slab={slab} />
}

function SlabCircuit({ slab, nodes }: { slab: SlabNode; nodes: Record<AnyNodeId, AnyNode> }) {
  const resolve = (id: AnyNodeId) => nodes[id]
  const onSlab = circuitsOnSlab(slab, nodes)
  const laid = onSlab[0]
  const resolved = laid ? resolveFloorCircuit(laid, resolve) : null
  const area = polygonArea(slabOutline(slab))
  const name = floorCircuitLabel({ parentId: slab.parentId }, slab, resolve)

  const clear = () =>
    useScene.getState().deleteNodes(onSlab.map((circuit) => circuit.id as AnyNodeId))

  return (
    <PanelSection title="Boden">
      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-sidebar-foreground/60">{name}</span>
          <span className="text-sidebar-foreground/60">{m2(area)}</span>
        </div>
        {laid && resolved && (
          <CircuitLength
            length={resolved.circuit.pipeLength}
            max={laid.maxCircuitLength}
          />
        )}
        <div className="flex gap-2">
          {onSlab.length > 1 && (
            <ActionButton label="Zusammenfassen" onClick={() => mergeFloorCircuits(onSlab)} />
          )}
          {onSlab.length > 0 && <ActionButton label="Entfernen" onClick={clear} />}
        </div>
        <p className="text-[11px] text-sidebar-foreground/50 leading-relaxed">
          {onSlab.length === 0
            ? 'Noch kein Kreis. In der Bibliothek „Heizkreis Boden“ wählen und diesen Boden anklicken.'
            : 'Ein Boden ist ein Heizkreis und wird nie von selbst geteilt. Ist der Kreis zu lang, den Boden in mehrere Slabs teilen und auf jedem einen eigenen Kreis anlegen. Verlegeart, Winkel und Anschlussecke lassen sich jederzeit im Inspektor ändern.'}
        </p>
      </div>
    </PanelSection>
  )
}

/** The laid circuit's pipe length against its maximum, flagged when it runs past it. */
function CircuitLength({ length, max }: { length: number; max: number }) {
  const over = length > max + 1e-6
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-xs tabular-nums">
        <span className="text-sidebar-foreground/60">Kreislänge</span>
        <span className={over ? 'text-amber-400/90' : 'text-sidebar-foreground/80'}>
          {m(length)} / {m(max)}
        </span>
      </div>
      {over && (
        <p className="flex gap-1.5 text-[11px] leading-relaxed text-amber-400/90">
          <span aria-hidden>▲</span>
          <span>
            {m(length - max)} über dem Maximum — Boden in mehrere Slabs teilen und je einen Kreis
            anlegen.
          </span>
        </p>
      )}
    </div>
  )
}

/**
 * Reduce a slab to the one circuit it is laid as.
 *
 * Plans from when a room was split into a node per part can carry several. The
 * first keeps its settings, its colour and its connection to the manifold — it
 * is the one that is already drawn, now over the whole room — and the rest go.
 */
function mergeFloorCircuits(onSlab: FloorCircuitNode[]) {
  useScene
    .getState()
    .deleteNodes(onSlab.slice(1).map((circuit) => circuit.id as AnyNodeId))
}

/**
 * Reduce a wall to the one circuit it is laid as.
 *
 * Plans from before one circuit per wall can carry several. The first keeps its
 * settings, its colour and its connection to the manifold — it is the one that
 * is already drawn — and the rest go.
 */
function mergeCircuits(wall: WallNode, nodes: Record<AnyNodeId, AnyNode>) {
  const onWall = new Set(
    findCircuits(nodes)
      .filter((circuit) => circuit.parentId === wall.id)
      .map((circuit) => circuit.id as string),
  )
  // The same order `resolveCircuit` picks the laid one by: the wall's children.
  const ordered = (wall.children ?? []).filter((id) => onWall.has(id as string))
  const keep = ordered[0] ?? [...onWall][0]
  useScene
    .getState()
    .deleteNodes([...onWall].filter((id) => id !== keep).map((id) => id as AnyNodeId))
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
              <th className="px-2 py-1 font-medium">Kreis</th>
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
                    <span className="truncate" title={row.kind === 'floor' ? 'Fußboden' : 'Wand'}>
                      {row.hostName}
                    </span>
                    {row.fedBy && (
                      <span
                        className="shrink-0 text-sidebar-foreground/45"
                        title={`In Reihe nach ${row.fedBy}`}
                      >
                        ← {row.fedBy}
                      </span>
                    )}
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
    ['Rohr verlegt', m(plan.pipeLength)],
    ...(summary.connectionLength > 0
      ? ([['Anbindung Vor-/Rücklauf', m(summary.connectionLength)]] as Array<[string, string]>)
      : []),
    [`Rohr gesamt inkl. ${(wasteFactor * 100).toFixed(0)} % Verschnitt`, m(summary.totalPipeLength)],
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
