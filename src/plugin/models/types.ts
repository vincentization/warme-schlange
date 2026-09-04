/**
 * Das Datenformat der gebackenen Verteilermodelle.
 *
 * Ein Modell ist ein indiziertes Dreiecksnetz im Node-System des Verteilers:
 * Meter, Y nach oben, +z zur Vorderseite, Ursprung mittig über der Standfläche
 * mit der Unterkante auf `y = 0`. Erzeugt wird es von
 * `npm run bake:models` aus den STL-Dateien in `example models/`.
 *
 * Positionen liegen als uint16 auf einem Raster über `[min, max]` — bei einem
 * 0,7 m hohen Verteiler sind das 0,011 mm je Schritt. Das halbiert gegenüber
 * float32 die Dateigröße, ohne dass an einem Gussteil etwas davon zu sehen
 * wäre. Normalen fehlen absichtlich: sie werden beim Laden aus den Flächen
 * gerechnet (siehe `manifoldModelGeometry`).
 */
export type ManifoldModel = {
  /** Montageart, wie im Node-Feld `mount`. */
  id: 'wall' | 'floor'
  /** Die STL-Datei, aus der gebacken wurde. */
  source: string
  triangles: number
  vertices: number
  /** Bounding-Box im Node-System, m — zugleich der Quantisierungsrahmen. */
  min: [number, number, number]
  max: [number, number, number]
  /** Breite der Indexwerte in Byte: 2 bis 65 536 Punkte, sonst 4. */
  indexBytes: number
  /**
   * Die beiden Verteilerbalken, m — Vorlauf oben, Rücklauf unten, jeweils auf
   * der Mantelfläche vorn. Daran endet die Anbindung eines Heizkreises.
   */
  ports: { flow: [number, number, number]; ret: [number, number, number] }
  /** uint16, drei je Punkt, base64. */
  positions: string
  /** uint16 oder uint32 nach `indexBytes`, drei je Dreieck, base64. */
  indices: string
}
