import { BufferAttribute, BufferGeometry, Float32BufferAttribute } from 'three'
import { FLOOR_MOUNTED_MODEL } from './manifold-floor'
import { WALL_MOUNTED_MODEL } from './manifold-wall'
import type { ManifoldModel } from './types'

export type { ManifoldModel } from './types'

/**
 * Die Montagearten des Heizkreisverteilers, in der Reihenfolge, in der sie im
 * Panel stehen. Zugleich die Werte des Node-Felds `mount` — `schema.ts` baut
 * sein Zod-Enum daraus, damit es nur eine Liste gibt.
 */
export const MANIFOLD_MOUNTS = ['wall', 'floor'] as const
export type ManifoldMount = (typeof MANIFOLD_MOUNTS)[number]

/** A wall-heating project puts its manifold on a wall. */
export const DEFAULT_MOUNT: ManifoldMount = 'wall'

/** Deutsche Beschriftung je Montageart, fürs Panel. */
export const MANIFOLD_MOUNT_LABELS: Record<ManifoldMount, string> = {
  wall: 'Wandmontage',
  floor: 'Bodenmontage',
}

/**
 * Die gebackenen Netze — ein Verteiler in Konsolenblechen für die Wand, ein
 * Verteilerschrank auf Stellfüßen für den Boden. Beide stammen aus
 * `example models/`, siehe `scripts/bake-manifold-models.mjs`; die Dateinamen
 * dort sind vertauscht, die Zuordnung steht im Skript.
 */
export const MANIFOLD_MODELS: Record<ManifoldMount, ManifoldModel> = {
  wall: WALL_MOUNTED_MODEL,
  floor: FLOOR_MOUNTED_MODEL,
}

export const manifoldModel = (mount: ManifoldMount): ManifoldModel => MANIFOLD_MODELS[mount]

/** Außenmaß des Geräts: Breite × Höhe × Tiefe, m. */
export function manifoldModelSize(mount: ManifoldMount): [number, number, number] {
  const { min, max } = manifoldModel(mount)
  return [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
}

/** base64 → Bytes, im Browser wie unter Node. */
function decodeBase64(encoded: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(encoded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  }
  // Node vor 16, und Umgebungen ohne DOM-Globals.
  return new Uint8Array(Buffer.from(encoded, 'base64'))
}

/**
 * Ein gebackenes Modell zu einem Netz mit Flächennormalen.
 *
 * Gespeichert ist es indiziert und quantisiert — das ist die kompakte Form.
 * Gezeichnet wird es aufgelöst: `toNonIndexed` gibt jedem Dreieck eigene
 * Punkte, `computeVertexNormals` setzt darauf die Flächennormale, und damit
 * bekommt ein Guss- oder Blechteil die harten Kanten, die es hat. Über den
 * Index gemittelte Normalen würden jede Ecke des Schranks verschmieren.
 */
function buildGeometry(model: ManifoldModel): BufferGeometry {
  const quantized = new Uint16Array(decodeBase64(model.positions).buffer)
  const positions = new Float32Array(quantized.length)
  const [minX, minY, minZ] = model.min
  const [maxX, maxY, maxZ] = model.max
  const stepX = (maxX - minX) / 65535
  const stepY = (maxY - minY) / 65535
  const stepZ = (maxZ - minZ) / 65535

  for (let at = 0; at < quantized.length; at += 3) {
    positions[at] = minX + (quantized[at] as number) * stepX
    positions[at + 1] = minY + (quantized[at + 1] as number) * stepY
    positions[at + 2] = minZ + (quantized[at + 2] as number) * stepZ
  }

  const bytes = decodeBase64(model.indices)
  const indices = model.indexBytes === 4 ? new Uint32Array(bytes.buffer) : new Uint16Array(bytes.buffer)

  const indexed = new BufferGeometry()
  indexed.setAttribute('position', new Float32BufferAttribute(positions, 3))
  indexed.setIndex(new BufferAttribute(indices, 1))

  const geometry = indexed.toNonIndexed()
  indexed.dispose()
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Decodierte Netze, einmal je Montageart.
 *
 * `def.geometry` läuft bei jeder Änderung am Node — auch beim Ziehen —, und
 * 30 000 Dreiecke jedes Mal neu zu decodieren wäre verschenkt. Der Cache hält
 * die Vorlage, herausgegeben wird eine Kopie: der Host entsorgt die Geometrie
 * eines Nodes mit ihm, und das darf die Vorlage nicht treffen.
 */
const cache = new Map<ManifoldMount, BufferGeometry>()

export function manifoldModelGeometry(mount: ManifoldMount): BufferGeometry {
  const cached = cache.get(mount)
  if (cached) return cached.clone()

  const built = buildGeometry(manifoldModel(mount))
  cache.set(mount, built)
  return built.clone()
}
