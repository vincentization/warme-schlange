/**
 * Die STL-Beispielmodelle des Heizkreisverteilers in ladbare Mesh-Daten backen:
 *
 *   npm run bake:models
 *
 * Warum backen und nicht zur Laufzeit laden: `def.geometry` ist synchron — der
 * Host ruft es bei jeder Änderung auf und erwartet sofort ein `Object3D`. Ein
 * Loader müsste asynchron nachladen, und ein Pfad, unter dem die STL-Datei im
 * Host erreichbar wäre, existiert nicht: gespiegelt wird nur `src/` (siehe
 * `sync-editor.mjs`), und ausgeliefert wird das Plugin als Quelltext. Also
 * kommt das Netz als Datenmodul mit in `src/`.
 *
 * Was dabei passiert:
 *
 *   • ASCII-STL einlesen (Millimeter, Z oben, wie aus dem CAD exportiert)
 *   • ins Node-System drehen: Meter, Y oben, +z zur Vorderseite des Geräts,
 *     Ursprung mittig über der Standfläche, Unterkante auf y = 0
 *   • Punkte auf ein uint16-Raster über der Bounding-Box quantisieren und
 *     verschweißen — bei 0,7 m Modellhöhe sind das 0,011 mm Auflösung, also
 *     weit unter allem, was an einem Verteiler eine Kante ist
 *   • Positionen und Indizes base64-kodiert als TypeScript-Modul schreiben
 *
 * Das Verschweißen ist der Grund, warum die Dateien tragbar bleiben: aus
 * 30 000 losen Dreiecken werden ~15 000 geteilte Punkte, das Modul schrumpft
 * auf gut ein Drittel. Normalen werden nicht gebacken, sondern beim Laden aus
 * den Flächen gerechnet (siehe `src/plugin/models/index.ts`) — ein Gussteil
 * will ohnehin flach schattiert werden, und das spart die Hälfte der Bytes.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = join(repoRoot, 'example models')
const targetDir = join(repoRoot, 'src/plugin/models')

/**
 * Die beiden Montagearten, mit allem, was sich nicht aus der Datei ablesen
 * lässt.
 *
 * **Achtung, die Dateinamen führen in die Irre.** `Floormount.stl` enthält den
 * Verteiler in Konsolenblechen — die werden an die Wand geschraubt, das ist die
 * Wandmontage. `Wallmount.stl` enthält den geschlossenen Schrank auf Stellfüßen,
 * und der steht auf dem Boden. `id` ist deshalb absichtlich über Kreuz zum
 * Dateinamen vergeben; maßgeblich ist, was im Modell steckt.
 *
 * `front` ist die STL-Achse, die aus dem Gerät heraus zeigt — beim Schrank die
 * Tür (die kleinere, eingesetzte Platte bei +Y), beim Konsolenverteiler die den
 * Blechen abgewandte Seite (−Y). Sie wird im Node-System zu +z, damit beide
 * Modelle gleich herum stehen und die Anbindung immer vorne austritt.
 *
 * `bars` sind die Achsen der beiden Verteilerbalken in STL-Koordinaten,
 * gemessen als Mitte der zylindrischen Mantelflächen; `barRadius` ist deren
 * Radius. Daraus wird der Punkt, an dem Vor- und Rücklauf ankommen: Balken-
 * achse, um den Radius nach vorn auf die Mantelfläche gesetzt.
 */
const MODELS = [
  {
    id: 'wall',
    label: 'Wandmontage',
    file: 'Floormount.stl',
    front: '-y',
    // Sechs Heizkreise auf zwei Balken, in zwei Konsolenblechen gehalten.
    bars: { flow: [189.5, -31.8, 105.3], ret: [189.5, -48.8, -111.0] },
    barRadius: 24,
  },
  {
    id: 'floor',
    label: 'Bodenmontage',
    file: 'Wallmount.stl',
    front: '+y',
    // Verteilerschrank mit Tür, auf Stellfüßen; die Balken sitzen darin.
    bars: { flow: [-5.8, 22.0, 114.1], ret: [-5.8, 2.0, -71.5] },
    barRadius: 19,
  },
]

/** Millimeter je Meter. Die Beispielmodelle kommen in mm aus dem CAD. */
const MM = 1000

/** Dreiecke, deren Fläche darunter liegt, sind Rundungsreste. */
const MIN_AREA = 1e-12

/** Ein ASCII-STL zu einer flachen Liste von Eckpunkten (mm). */
function readStl(path) {
  const text = readFileSync(path, 'utf8')
  const vertices = []
  for (const line of text.split('\n')) {
    const trimmed = line.trimStart()
    if (!trimmed.startsWith('vertex')) continue
    const parts = trimmed.split(/\s+/)
    vertices.push(
      Number.parseFloat(parts[1]),
      Number.parseFloat(parts[2]),
      Number.parseFloat(parts[3]),
    )
  }
  if (vertices.length === 0 || vertices.length % 9 !== 0) {
    throw new Error(`${path}: ${vertices.length / 3} Eckpunkte — kein vollständiges ASCII-STL`)
  }
  return vertices
}

/**
 * Der Wechsel vom CAD-System ins Node-System.
 *
 * STL: Millimeter, X quer, Y in die Tiefe, Z nach oben. Node: Meter, X quer,
 * Y nach oben, Z nach vorn. `flip` ist +1, wenn +Y schon vorn ist, sonst −1;
 * die X-Achse dreht mit, sonst wäre das Modell gespiegelt statt gedreht.
 */
function makeTransform({ front }, bounds) {
  const flip = front === '+y' ? 1 : -1
  const cx = (bounds.min[0] + bounds.max[0]) / 2
  const cy = (bounds.min[1] + bounds.max[1]) / 2
  const bottom = bounds.min[2]
  return ([x, y, z]) => [
    (-flip * (x - cx)) / MM,
    (z - bottom) / MM,
    (flip * (y - cy)) / MM,
  ]
}

function boundsOf(values, stride = 3) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < values.length; i += stride) {
    for (let axis = 0; axis < 3; axis++) {
      const v = values[i + axis]
      if (v < min[axis]) min[axis] = v
      if (v > max[axis]) max[axis] = v
    }
  }
  return { min, max }
}

const area = (a, b, c) => {
  const ux = b[0] - a[0]
  const uy = b[1] - a[1]
  const uz = b[2] - a[2]
  const vx = c[0] - a[0]
  const vy = c[1] - a[1]
  const vz = c[2] - a[2]
  const nx = uy * vz - uz * vy
  const ny = uz * vx - ux * vz
  const nz = ux * vy - uy * vx
  return Math.hypot(nx, ny, nz) / 2
}

/**
 * Punkte auf das uint16-Raster der Bounding-Box legen und gleiche Rasterpunkte
 * zusammenfassen.
 *
 * Quantisieren und Verschweißen teilen sich denselben Schlüssel — was in der
 * Datei denselben Wert bekommt, ist auch derselbe Punkt. Sonst blieben Paare
 * übrig, die identisch gespeichert, aber getrennt indiziert sind.
 */
function weld(triangles, bounds) {
  const span = [0, 1, 2].map((axis) => bounds.max[axis] - bounds.min[axis] || 1)
  const quantize = (point) =>
    point.map((v, axis) => Math.round(((v - bounds.min[axis]) / span[axis]) * 65535))

  const lookup = new Map()
  const positions = []
  const indices = []

  for (const triangle of triangles) {
    const corners = triangle.map((point) => {
      const q = quantize(point)
      const key = `${q[0]},${q[1]},${q[2]}`
      const known = lookup.get(key)
      if (known !== undefined) return known
      const index = positions.length / 3
      positions.push(q[0], q[1], q[2])
      lookup.set(key, index)
      return index
    })
    // Auf dem Raster zusammengefallene Dreiecke haben keine Fläche mehr.
    const [a, b, c] = corners
    if (a === b || b === c || a === c) continue
    indices.push(a, b, c)
  }

  return { positions: Uint16Array.from(positions), indices }
}

const base64 = (typed) => Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength).toString('base64')

/** Ein Modell backen und das TypeScript-Modul zurückgeben. */
function bake(model) {
  const raw = readStl(join(sourceDir, model.file))
  const sourceBounds = boundsOf(raw)
  const toLocal = makeTransform(model, sourceBounds)

  const triangles = []
  for (let i = 0; i < raw.length; i += 9) {
    const a = toLocal([raw[i], raw[i + 1], raw[i + 2]])
    const b = toLocal([raw[i + 3], raw[i + 4], raw[i + 5]])
    const c = toLocal([raw[i + 6], raw[i + 7], raw[i + 8]])
    if (area(a, b, c) < MIN_AREA) continue
    triangles.push([a, b, c])
  }

  const bounds = boundsOf(triangles.flat(2), 3)
  const { positions, indices } = weld(triangles, bounds)
  const vertexCount = positions.length / 3
  const IndexArray = vertexCount > 65536 ? Uint32Array : Uint16Array
  const index = IndexArray.from(indices)

  // Balkenachse nach vorn auf die Mantelfläche: da kommt das Rohr an.
  const port = ([x, y, z]) => {
    const local = toLocal([x, y, z])
    return [local[0], local[1], local[2] + model.barRadius / MM]
  }

  const round = (values) => values.map((v) => Number(v.toFixed(5)))
  const data = {
    id: model.id,
    source: model.file,
    triangles: index.length / 3,
    vertices: vertexCount,
    min: round(bounds.min),
    max: round(bounds.max),
    indexBytes: IndexArray.BYTES_PER_ELEMENT,
    ports: { flow: round(port(model.bars.flow)), ret: round(port(model.bars.ret)) },
  }

  const size = round([0, 1, 2].map((axis) => bounds.max[axis] - bounds.min[axis]))
  const header = `/**
 * Gebackenes Netz des Heizkreisverteilers — ${model.label}, aus
 * \`example models/${model.file}\`.
 *
 * Erzeugt von \`npm run bake:models\`; nicht von Hand ändern. Positionen sind
 * uint16 über der Bounding-Box, Indizes uint${IndexArray.BYTES_PER_ELEMENT * 8},
 * beides base64. ${data.triangles.toLocaleString('de-DE')} Dreiecke,
 * ${size[0].toFixed(3)} × ${size[1].toFixed(3)} × ${size[2].toFixed(3)} m
 * (Breite × Höhe × Tiefe).
 */
import type { ManifoldModel } from './types'

export const ${model.id.toUpperCase()}_MOUNTED_MODEL: ManifoldModel = {`

  const body = [
    `  id: '${data.id}',`,
    `  source: '${data.source}',`,
    `  triangles: ${data.triangles},`,
    `  vertices: ${data.vertices},`,
    `  min: [${data.min.join(', ')}],`,
    `  max: [${data.max.join(', ')}],`,
    `  indexBytes: ${data.indexBytes},`,
    `  ports: {`,
    `    flow: [${data.ports.flow.join(', ')}],`,
    `    ret: [${data.ports.ret.join(', ')}],`,
    `  },`,
    `  positions:`,
    `    '${base64(positions)}',`,
    `  indices:`,
    `    '${base64(index)}',`,
    `}`,
    ``,
  ].join('\n')

  return {
    file: `manifold-${model.id}.ts`,
    contents: `${header}\n${body}`,
    report: `${model.label.padEnd(14)} ${String(data.triangles).padStart(6)} Dreiecke, ${String(
      data.vertices,
    ).padStart(6)} Punkte, ${size.map((v) => v.toFixed(3)).join(' × ')} m`,
  }
}

for (const model of MODELS) {
  const { file, contents, report } = bake(model)
  writeFileSync(join(targetDir, file), contents)
  console.log(`${report}  →  src/plugin/models/${file} (${(contents.length / 1024).toFixed(0)} kB)`)
}
