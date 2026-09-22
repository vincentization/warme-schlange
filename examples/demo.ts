/**
 * Rechenkern ohne Editor ausprobieren:
 *
 *   npm run demo
 *
 * Nichts hier importiert Pascal, React oder three.js — es ist derselbe Code,
 * den das Plugin benutzt, nur ohne Szene drumherum. Zum Durchspielen von
 * Parametern (Verlegeabstand, Temperaturen, Putzaufbau) die Werte unten ändern.
 */
import {
  DEFAULT_FLOOR_LAYOUT,
  DEFAULT_FLOOR_THERMAL,
  DEFAULT_LAYOUT,
  DEFAULT_PROJECT,
  DEFAULT_THERMAL,
  planProject,
  planRoom,
  planWall,
  suggestStripCount,
} from '../src/calc'
import type { RoomInput, RoomPlan, WallInput } from '../src/calc'

// Wandlokale Koordinaten in Metern: u entlang der Wand ab start, v ab Fußboden.
const waende: WallInput[] = [
  {
    id: 'wall_sued',
    name: 'Wohnzimmer Süd',
    length: 5,
    height: 2.5,
    // Fenster 1,2 × 1,3 m, Brüstung 0,9 m.
    openings: [{ u0: 2.0, v0: 0.9, u1: 3.2, v1: 2.2 }],
    blocked: [],
    external: true,
  },
  {
    id: 'wall_ost',
    name: 'Wohnzimmer Ost',
    length: 3.4,
    height: 2.5,
    openings: [],
    // Sperrzone, z. B. für einen geplanten Hängeschrank.
    blocked: [{ u0: 0.4, v0: 1.2, u1: 1.6, v1: 2.2 }],
    external: false,
  },
]

const layout = { ...DEFAULT_LAYOUT, connectionLength: 6 }

const plaene = waende.map((wand) => planWall(wand, layout, DEFAULT_THERMAL))

// Fußbodenheizung: Grundriss in Ebenenkoordinaten (u = x, v = z), Meter —
// die Innenfläche der Räume, Wände schon abgezogen.
const raeume: RoomInput[] = [
  {
    id: 'slab_wohnen',
    name: 'Wohnen (L-förmig)',
    outline: [
      { u: 0, v: 0 },
      { u: 7, v: 0 },
      { u: 7, v: 3.5 },
      { u: 3.5, v: 3.5 },
      { u: 3.5, v: 6 },
      { u: 0, v: 6 },
    ],
    holes: [],
    // Küchenzeile.
    blocked: [
      [
        { u: 0, v: 5.4 },
        { u: 3.5, v: 5.4 },
        { u: 3.5, v: 6 },
        { u: 0, v: 6 },
      ],
    ],
    external: true,
  },
  {
    id: 'slab_bad',
    name: 'Bad',
    outline: [
      { u: 7.2, v: 0 },
      { u: 9.6, v: 0 },
      { u: 9.6, v: 2.6 },
      { u: 7.2, v: 2.6 },
    ],
    holes: [],
    blocked: [],
    external: true,
  },
]

const bodenLayout = { ...DEFAULT_FLOOR_LAYOUT, connectionLength: 4 }
const bodenPlaene: RoomPlan[] = raeume.flatMap((raum) => {
  const muster = raum.id === 'slab_bad' ? ('spiral' as const) : ('meander' as const)
  const params = { ...bodenLayout, pattern: muster }
  const anzahl = suggestStripCount(raum, params, DEFAULT_FLOOR_THERMAL)
  return Array.from({ length: anzahl }, (_, i) =>
    planRoom(raum, { ...params, stripCount: anzahl, stripIndex: i }, DEFAULT_FLOOR_THERMAL),
  )
})

const projekt = planProject(plaene, DEFAULT_PROJECT, bodenPlaene)

for (const plan of plaene) {
  console.log(`\n${plan.wall.name}  —  belegbar ${plan.usableArea.toFixed(2)} m²`)
  for (const kreis of plan.circuits) {
    console.log(
      `  Kreis: ${kreis.area.toFixed(2)} m², ` +
        `${kreis.pipeLength.toFixed(1)} m Rohr, ${Math.round(kreis.power)} W ` +
        `(${kreis.heat.specificOutput.toFixed(0)} W/m², Oberfläche ${kreis.heat.surfaceTemp.toFixed(1)} °C)`,
    )
  }
  for (const hinweis of [...plan.warnings, ...plan.circuits.flatMap((c) => c.warnings)]) {
    console.log(`  ! ${hinweis.message}`)
  }
}

for (const plan of bodenPlaene) {
  for (const kreis of plan.circuits) {
    console.log(
      `\n${plan.room.name}, Kreis ${kreis.id.split('#')[1]}  —  ` +
        `${kreis.area.toFixed(2)} m², ${kreis.pipeLength.toFixed(1)} m Rohr, ` +
        `${Math.round(kreis.power)} W (${kreis.heat.specificOutput.toFixed(0)} W/m², ` +
        `Boden ${kreis.heat.surfaceTemp.toFixed(1)} °C)`,
    )
    for (const hinweis of [...plan.warnings, ...kreis.warnings]) {
      console.log(`  ! ${hinweis.message}`)
    }
  }
}

console.log('\nProjekt')
console.log(`  Kreise      ${projekt.circuitCount}`)
console.log(`  Fläche      ${projekt.area.toFixed(2)} m²`)
console.log(`  Rohr netto  ${projekt.pipeLength.toFixed(1)} m`)
console.log(
  `  Bestellen   ${projekt.pipeLengthWithWaste.toFixed(1)} m ` +
    `(inkl. ${(DEFAULT_PROJECT.wasteFactor * 100).toFixed(0)} % Verschnitt)`,
)
console.log(`  Leistung    ${Math.round(projekt.power)} W`)
