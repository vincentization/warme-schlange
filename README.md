# warme-schlange

Ein Plugin für den [Pascal Editor](https://github.com/pascalorg/editor) zur Planung
von **Wandheizungen mit Aluverbundrohr** (16 × 2 mm).

Wand auswählen → Kreise anlegen. Das Plugin ermittelt die belegbare Fläche,
verlegt einen vertikalen Mäander, teilt bei Überlänge in Streifen auf und rechnet
Rohrbedarf und Heizleistung nach EN 1264.

## Aufbau

Die Trennung ist die zentrale Entwurfsentscheidung:

```
src/calc/     reines TypeScript — kein React, kein three.js, kein Pascal
              Mäandergenerierung, Rohrlängen, Heizleistung. Unit-getestet.
src/plugin/   dünner Adapter: Zod-Schema, Geometrie, Panel, Inspektor
```

`src/calc` kennt den Editor nicht. Es rechnet auf `WallInput` — Länge, Höhe,
Öffnungen, Sperrzonen — und liefert Polylinien und Zahlen zurück. Damit ist die
gesamte Planungslogik ohne Canvas testbar (`npm test`, 94 Tests), und `src/plugin`
bleibt Übersetzung zwischen Szenengraph und Rechenkern.

| Datei | Aufgabe |
|---|---|
| `calc/area.ts` | Belegbare Fläche: Region minus Öffnungen minus Sperrzonen |
| `calc/meander.ts` | Vertikaler Mäander, Verlegelänge |
| `calc/heat.ts` | Heizleistung, Oberflächentemperatur, Rückseitenverlust |
| `calc/plan.ts` | Streifenaufteilung, Kreise, Warnungen, Projektsumme |
| `plugin/schema.ts` | Node-Schemata (Zod) |
| `plugin/wall-adapter.ts` | Wall-Node + Öffnungen → `WallInput` |
| `plugin/resolve.ts` | Ein Kreis-Node → geplanter Kreis |
| `plugin/geometry.ts` | Polylinie → Rohr als 3D-Tube auf der Wandfläche |
| `plugin/system.tsx` | Neuberechnung bei Wandänderung |
| `plugin/panel.tsx` | Panel: Kreise anlegen, Sperrzonen, Tabelle |

## Node-Typen

**`wandheizung:heatingCircuit`** — ein Heizkreis, Kind einer Wand. Trägt seine
Verlege- und Thermikparameter selbst sowie `stripIndex` / `stripCount`: welchen
vertikalen Streifen der Wand er belegt. Dadurch kann sich jeder Kreis allein aus
der Wand neu berechnen — der Rohrverlauf wird nie gespeichert und kann darum nicht
veralten.

**`wandheizung:manifold`** — der Heizkreisverteiler, einer pro Projekt. Marker mit
Position; trägt zusätzlich den projektweiten Verschnittzuschlag, weil Plugin-API v1
keinen anderen persistenten Ort für Projekteinstellungen bietet.

## Koordinaten

Alles wandlokal, in Metern: **`u`** entlang der Wand ab `start`, **`v`** ab
Fußboden nach oben. Das ist dieselbe Konvention, in der Pascal Türen und Fenster
ablegt (`position` = Mitte der Öffnung, wandlokal), und Pascal setzt die Gruppe
einer Wand auf `start` mit Drehung in Wandrichtung. Ein Kreis ist Kind der Wand,
erbt diesen Rahmen und wandert bei Wandbewegungen automatisch mit.

## Belegbare Fläche

Wandfläche minus Randabstand (Default 100 mm) rundum, minus Öffnungen — jeweils um
denselben Randabstand vergrößert, damit das Rohr Abstand zur Laibung hält — minus
manuelle Sperrzonen aus dem Panel.

Die Restfläche wird in **vertikale Scheiben** an den Öffnungskanten zerlegt, nicht
in waagerechte Bänder. Das ist bewusst: der Mäander läuft senkrecht, also kommt die
Wand neben einem Fenster als *eine* durchgehende Fläche zurück und wird mit
Bahnen von Boden bis Decke belegt. Die andere Schnittrichtung würde diese Fläche in
drei gestapelte Stücke zerlegen und an jeder Naht ein Bogenpaar einfügen — rund
20 % mehr Rohr bei gleicher Fläche, ohne Gegenwert.

## Kreisaufteilung

Ein Kreis pro vertikalem Streifen. Überschreitet die Kreislänge das Maximum
(Default 100 m), teilt der Planer in gleich breite Streifen und erhöht die Anzahl,
bis jeder Kreis passt — die kleinste Anzahl, die funktioniert. Über `stripCount`
manuell überschreibbar; eine zu kleine Vorgabe wird nicht korrigiert, sondern
gewarnt.

## Berechnung

**Rohrlänge je Kreis** = Verlegelänge (inkl. der Bögen und der Verbindungen
zwischen Teilflächen) + 2 × Anbindelänge. Projektsumme plus Verschnittzuschlag
(Default 7 %).

**Heizleistung** nach EN 1264-2: treibendes Gefälle ist die logarithmische mittlere
Übertemperatur zwischen Wasser und Raum. Die Leistung ergibt sich aus der
Widerstandskette Wasser → Rohrwand → Wärmeleitung im Putz → Putzüberdeckung →
Oberflächenübergang → Raum:

```
q = Δθ_H / (R_spreiz + R_rohr + R_putz + 1/α)
```

`R_spreiz = T·ln(T/(π·d_a)) / (2π·λ)` ist die übliche Näherung für Rohre im Abstand
`T`; sie sorgt dafür, dass die Leistung mit größerem Verlegeabstand fällt. Die
Kette wird direkt ausgewertet statt über die tabellierte Produktform der Norm —
lesbarer, und jeder Eingabewert bleibt ein Feld im Panel.

EN 1264 beschreibt Fußböden. Für Wände unterscheidet sich nur der
Wärmeübergangskoeffizient: Default **8,0 W/m²K** statt der 10,8 W/m²K der Norm,
weil eine senkrechte Fläche weniger konvektiert. Einstellbar.

**Rückseitenverlust** nur bei Außenwänden. Ob eine Wand außen liegt, liest das
Plugin aus `frontSide` / `backSide` des Wand-Nodes; erst wenn beide `unknown`
melden, entscheidet die Umschaltung `exposure` im Inspektor.

## Warnungen

| Auslöser | Grund |
|---|---|
| Verlegeabstand < 160 mm | Biegeradius 16 × 2 |
| Kreislänge > Maximum | Druckverlust |
| Oberflächentemperatur > 40 °C | Behaglichkeit |

**Zum Verlegeabstand:** Default ist 150 mm, gewarnt wird ab unter 160 mm — der
Default löst die Warnung also immer aus. Das ist so gewollt und kein Widerspruch:
16 × 2 Aluverbundrohr biegt von Hand auf etwa 80 mm Radius, eine 180°-Wende am
Bahnende braucht damit rund 160 mm Achsabstand. 150 mm ist ein gängiges
Auslegungsmaß, aber nur mit Biegeform sauber herstellbar. Die Warnung sagt „hier
brauchst du eine Biegeform", nicht „das ist falsch". Wer das nicht sehen will,
stellt 160 mm ein.

## Neuberechnung

Der Rohrverlauf wird über `def.geometry` gebaut — den reinen Builder-Pfad des
Hosts, den `<GeometrySystem>` bei jeder Dirty-Markierung aufruft. `geometryKey` ist
bewusst **nicht** gesetzt: die Geometrie hängt an der Elternwand, nicht nur an den
eigenen Feldern, und ein Cache-Key über den Node würde Neubauten verschlucken, wenn
sich die Wand ändert.

Der Dirty-Cascade des Hosts läuft von einem geänderten Node entlang dessen
`relations` — und die eingebaute Wand kennt keine Plugin-Kinder. `plugin/system.tsx`
schließt die Lücke: es beobachtet die Signatur jeder Wand mit Kreisen (Länge, Höhe,
Dicke, Seiten, Öffnungen) und markiert bei Änderung die betroffenen Kreise dirty.
Reine *Bewegungen* der Wand brauchen das nicht — die Kreise hängen als Kinder im
Wandrahmen und fahren mit.

## Bauen und testen

**Es gibt keinen Build-Schritt.** Das Paket zeigt mit `main`/`exports` auf rohes
TypeScript (`src/index.ts`) und wird vom Host mit transpiliert — genau wie das
offizielle Beispiel-Plugin `plugin-trees`. Es gibt also kein `dist/`, das man
erzeugen müsste; „bauen" heißt hier: Typen prüfen und Tests laufen lassen.

```bash
npm install --legacy-peer-deps   # siehe Hinweis unten
npm run check-types              # tsc --noEmit
npm test                         # 94 Tests
npm run test:watch               # Watch-Modus beim Entwickeln
```

`--legacy-peer-deps` ist nötig, weil sich die Peer-Bereiche der `@pascal-app/*`
Pakete untereinander nicht sauber überlappen. Der Host baut denselben Baum.

### Ohne Editor rechnen

Der schnellste Weg, Parameter durchzuspielen — kein Pascal, kein Browser:

```bash
npm run demo
```

Führt `examples/demo.ts` aus (zwei Beispielwände, eine mit Fenster, eine mit
Sperrzone) und gibt Kreise, Rohrbedarf und Leistung aus. Werte in der Datei
ändern und neu laufen lassen. Weil `src/calc` nichts aus dem Editor importiert,
braucht das keine Szene:

```ts
import { planWall, DEFAULT_LAYOUT, DEFAULT_THERMAL } from './src/calc'

const plan = planWall(
  { id: 'w1', name: 'Süd', length: 5, height: 2.5, openings: [], blocked: [], external: true },
  { ...DEFAULT_LAYOUT, spacing: 0.2 },
  DEFAULT_THERMAL,
)
```

Einzelne Testdatei oder einzelner Test:

```bash
npx vitest run src/calc/heat.test.ts
npx vitest run -t "Verlegeabstand"
```

### Im Editor ausprobieren

**Klonen ist Pflicht.** Der Schnellstart `npx @pascal-app/cli editor` läuft zwar,
kann dieses Plugin aber nicht laden: der CLI liefert einen fertig gebauten
Next.js-Production-Build aus, in dem die Discovery zur Build-Zeit eingebacken
ist. Die Doku sagt es ausdrücklich — *„The CLI-managed runtime cannot be modified
to load that source package."*

Die folgenden Schritte sind durchgespielt, nicht geraten: Host geklont, Plugin
eingehängt, `bun dev` liefert HTTP 200 und `wandheizung:heatingCircuit` steckt in
den kompilierten Chunks.

**0. bun** — der Monorepo verlangt bun 1.3+ (`packageManager: bun@1.3.14`). Ohne
globale Installation geht auch `npx bun@1.3.14 <befehl>` überall dort, wo unten
`bun` steht.

**1. Host klonen** — nicht nach `/tmp`; macOS räumt dort auf und der Next-Dev-Server
startet in eine Endlosschleife.

```bash
git clone https://github.com/pascalorg/editor.git
cd editor && bun install
```

**2. Plugin einhängen.** Der Weg, den auch alle anderen Fremd-Plugins dort gehen
(`plugin-trees`, `streetscape`, `bones`, `mint`) ist eine **`github:`-Abhängigkeit**
in `apps/editor/package.json`:

```json
"pascal-plugin-wandheizung": "github:vincentschmidt/warme-schlange#<commit-sha>"
```

Das ist nicht nur Geschmack — siehe *Fallstrick* unten. Ohne GitHub-Push
stattdessen: den Plugin-Ordner nach `packages/wandheizung` **kopieren** und dort
den Block `devDependencies` aus der `package.json` löschen; danach in
`apps/editor/package.json` `"pascal-plugin-wandheizung": "*"` eintragen.

**3. `apps/editor/next.config.ts`** — das Paket liefert rohes TypeScript:

```ts
transpilePackages: [
  // ... '@pascal-app/plugin-trees', '@dgreenheck/ez-tree',
  'pascal-plugin-wandheizung',
],
```

**4. `apps/editor/app/globals.css`** — Tailwind v4 generiert Klassen nur aus
registrierten Quellen. Ohne die Zeile läuft das Panel, sieht aber unformatiert aus:

```css
@source "../../../node_modules/pascal-plugin-wandheizung/src";
```

**5. `apps/editor/lib/bootstrap.ts`** — `extendPluginDiscovery` *ergänzt* die
Built-ins; `setPluginDiscovery` würde sie ersetzen:

```ts
import { wandheizungHostPanel, wandheizungPlugin } from 'pascal-plugin-wandheizung'

extendPluginDiscovery(async () => [wandheizungPlugin])
registerEditorHostPanel(wandheizungHostPanel)
```

**6. Starten**

```bash
ulimit -n 10240   # macOS: sonst EMFILE im Datei-Watcher
bun install
bun dev           # http://localhost:3002
```

Dann: Wand auswählen → Panel „Wandheizung" → **Kreise anlegen**.

#### Änderungen live nachziehen

Bei der Kopier-Variante (Schritt 2 ohne GitHub-Push) ist `packages/wandheizung`
im Host eine echte Kopie — Änderungen hier erreichen den Browser erst, wenn sie
drüben liegen. Dafür gibt es ein Script:

```bash
npm run sync:editor          # einmal spiegeln
npm run sync:editor -- -w    # spiegeln und auf Änderungen warten
```

Es kopiert `src/` nach `<host>/packages/wandheizung/src` (`rsync -a --delete`,
gelöschte Dateien verschwinden also mit) und rührt die dortige `package.json`
nicht an — der fehlende `devDependencies`-Block muss fehlen bleiben, siehe
*Fallstrick* unten. Liegt der Host-Klon woanders als `../../pascal-editor/editor`,
den Pfad über `PASCAL_EDITOR` setzen:

```bash
PASCAL_EDITOR=~/code/editor npm run sync:editor
```

Mit laufendem `bun dev` greift HMR direkt; ein Reload im Browser genügt.

**Warum kein Symlink.** Naheliegend wäre, `packages/wandheizung/src` auf dieses
Repo zu verlinken. Turbopack lehnt das ab — der Dev-Server geht sofort auf 500:

```
Module not found: Can't resolve 'pascal-plugin-wandheizung'
Symlink [project]/packages/wandheizung/src/index.ts is invalid,
it points out of the filesystem root
```

Weil das Paket rohes TypeScript liefert und über `transpilePackages` wie eigener
Projektcode aufgelöst wird, muss es unterhalb der Turbopack-Root liegen. Die
ließe sich in `next.config.ts` per `turbopack.root` anheben — dann wandern aber
alle Nachbar-Repos in den Watch-Scope. Kopieren ist der billigere Weg.

**Der offizielle Weg bleibt `github:`.** Alle anderen Fremd-Plugins im Host
(`plugin-trees`, `streetscape`, `bones`, `mint`) hängen als Commit-Pin drin, und
weder die Plugin-Doku noch das CLI noch das Beispiel-Plugin beschreiben einen
Live-Workflow. Sinnvoll ist beides nebeneinander: `sync:editor` beim Entwickeln,
`github:`-Pin sobald ein Stand steht.

#### Fallstrick: devDependencies duplizieren den Editor-Kern

`@pascal-app/*`, `react` und `three` stehen hier in `devDependencies` (nötig für
`check-types` und die Tests im Alleinbetrieb) — genauso wie bei `plugin-trees`.
Bindet man das Paket über `file:` oder als Workspace-Mitglied ein, installiert bun
diese devDeps **mit**, und es entsteht ein zweites `@pascal-app/core` unter
`node_modules/pascal-plugin-wandheizung/node_modules/`. Node löst dann von innen
nach außen auf, das Plugin bekommt eine *andere* `useScene`-Instanz als der Host —
also einen eigenen, leeren Store. Zusätzlich wurde ein `react-dom` gezogen, das
nicht zum `react` des Hosts passte.

Bei einer `github:`-Abhängigkeit installiert bun keine devDeps, darum tritt das
Problem bei den anderen Plugins nicht auf. Wer lokal ohne Push arbeitet, muss den
`devDependencies`-Block in der Kopie löschen (Schritt 2).

Prüfen lässt sich das so — beides muss leer bzw. ein Symlink auf `packages/` sein:

```bash
ls node_modules/pascal-plugin-wandheizung/node_modules/@pascal-app   # darf es nicht geben
node -p "require('react/package.json').version"
node -p "require('react-dom/package.json').version"                   # muss gleich sein
```

Standen die Versionen bei mir auseinander (`19.2.7` vs `19.2.8`, beide aus den
`^19.2.x`-Ranges des Hosts, ohne Zutun des Plugins), half ein Pin in den
`overrides` der Wurzel-`package.json`.

#### Was damit noch nicht geprüft ist

Verifiziert ist: der Editor startet mit eingehängtem Plugin fehlerfrei und der
Plugin-Code landet im Bundle. Im Browser angesehen habe ich es nicht — offen
bleibt daher:

- ob der Rohrverlauf lagerichtig auf der Wandfläche liegt (Annahme: Kinder einer
  Wand erben deren lokalen Rahmen, siehe *Koordinaten*),
- ob `side: 'front'` die gewünschte Wandseite trifft, sonst auf `'back'` stellen,
- ob beim Ziehen einer Wand die Kreise neu gerechnet werden.

## Grenzen

- Nur Mäander mit senkrechten Bahnen. Kein Schneckenmuster (Tichelmann/Spirale).
- Die Anbindelänge zum Verteiler wird von Hand eingetragen, nicht aus der
  Verteilerposition gerechnet — die tatsächliche Rohrführung folgt ohnehin nicht
  der Luftlinie.
- Kein hydraulischer Abgleich, kein Druckverlust, keine Massenstromberechnung.
  Die Kreislängenbegrenzung ist der Ersatz dafür.
- Die EN-1264-Rechnung ist eine Auslegungsrechnung, kein Norm-Nachweis.
