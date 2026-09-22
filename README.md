# warme-schlange

Ein Plugin für den [Pascal Editor](https://github.com/pascalorg/editor) zur Planung
von **Wand- und Fußbodenheizungen mit Aluverbundrohr** (16 × 2 mm).

In der Bibliothek „Heizkreis Wand" wählen, die Wandfläche anklicken — wie jedes
andere Bauteil im Editor gesetzt wird. Das Plugin ermittelt die belegbare Fläche,
verlegt Mäander oder Schnecke — senkrecht oder waagerecht, angeschlossen an einer
wählbaren Ecke —, legt jede Wand als genau einen Heizkreis und rechnet Rohrbedarf und
Heizleistung nach EN 1264. Die angeklickte Seite ist die belegte: welche Wand und
welche Fläche der Kreis bekommt, steht damit im Klick und wird nicht erraten.

„Heizkreis Boden" wählen, den Boden des Raums anklicken. Jeder Boden wird als genau
ein Fußbodenkreis verlegt, als Mäander oder konzentrische Schnecke; die Kreislänge
steht im Panel und wird über dem Maximum gewarnt — siehe
[Fußbodenheizung](#fußbodenheizung).

## Aufbau

Die Trennung ist die zentrale Entwurfsentscheidung:

```
src/calc/     reines TypeScript — kein React, kein three.js, kein Pascal
              Mustergenerierung, Rohrlängen, Heizleistung. Unit-getestet.
src/plugin/   dünner Adapter: Zod-Schema, Geometrie, Panel, Inspektor
```

`src/calc` kennt den Editor nicht. Es rechnet auf `WallInput` — Länge, Höhe,
Öffnungen, Sperrzonen — und liefert Polylinien und Zahlen zurück. Damit ist die
gesamte Planungslogik ohne Canvas testbar (`npm test`, 364 Tests), und `src/plugin`
bleibt Übersetzung zwischen Szenengraph und Rechenkern.

| Datei | Aufgabe |
|---|---|
| `calc/area.ts` | Belegbare Fläche: Region minus Öffnungen minus Sperrzonen |
| `calc/frame.ts` | Verlegerichtung und Anschlussecke als Koordinatenwechsel |
| `calc/meander.ts` | Bahnpositionen und Verlegelänge |
| `calc/corridor.ts` | Rückführungsspur am Anschlussrand, Umfahrung von Türen |
| `calc/traverse.ts` | Reihenfolge der Bahnen: der Gang über die Teilflächen |
| `calc/pattern.ts` | Mäander bzw. Schnecke über die Felder eines Kreises |
| `calc/heat.ts` | Heizleistung, Oberflächentemperatur, Rückseitenverlust |
| `calc/plan.ts` | Der Kreis einer Wand, Warnungen, Projektsumme |
| `calc/route.ts` | Wandgraph, kürzester Weg an den Wänden entlang, Spurvergabe |
| `calc/geom/polygon.ts` | Polygone im Grundriss: Fläche, Schwerpunkt, Raumachse |
| `calc/geom/scan.ts` | Freie Strecken einer Senkrechten durch den Raum, mit Randabstand |
| `calc/floor/frame.ts` | Raum in den Arbeitsrahmen drehen und spiegeln |
| `calc/floor/fields.ts` | Raum → Rechtecke für die Wandmaschinerie |
| `calc/floor/spiral.ts` | Konzentrische, bifilare Schnecke |
| `calc/floor/plan.ts` | Der Kreis eines Raums, Warnungen |
| `plugin/schema.ts` | Node-Schemata (Zod) |
| `plugin/wall-adapter.ts` | Wall-Node + Öffnungen → `WallInput` |
| `plugin/resolve.ts` | Ein Kreis-Node → geplanter Kreis |
| `plugin/geometry.ts` | Polylinie → Rohr als 3D-Tube auf der Wandfläche |
| `plugin/connection.ts` | Wandrahmen, Verteileranschlüsse, Anbindeleitungen |
| `plugin/walls.ts` | Wände einer Ebene → Routinggraph (gecacht) |
| `plugin/feed.ts` | „Gespeist von": Reihenschaltungen auflösen |
| `plugin/feed-field.tsx` | Inspektorfeld „Gespeist von" |
| `plugin/models/` | Gebackene Netze der beiden Verteiler, Wand und Boden |
| `plugin/mounting.ts` | Sitz des Verteilers an einer Wand |
| `plugin/keepout.ts` | Sperrzone: Sitz, Panel, Kantengriffe |
| `plugin/wall-ride.tsx` | Die Wandgeste, die sich alle Wandobjekte teilen |
| `plugin/wall-tool.tsx` | Verteiler setzen und verschieben |
| `plugin/manifold-move-tool.tsx` | Dieselbe Geste als Move-Affordance |
| `plugin/keepout-tool.tsx` | Sperrzone setzen |
| `plugin/keepout-move-tool.tsx` | Dieselbe Geste als Move-Affordance |
| `plugin/system.tsx` | Neuberechnung bei Wandänderung |
| `plugin/keepout-system.tsx` | Sperrzonen: Altbestand überführen, in der Wand halten |
| `plugin/manifold-system.tsx` | System des Verteilers: Bodenschrank und Anbindungen |
| `plugin/connection-system.tsx` | Anbindungen anlegen, entfernen, nachziehen |
| `plugin/panel.tsx` | Panel: Bibliothek, Tabelle, Projektsumme |
| `plugin/library.tsx` | Objektbibliothek: Kreise, Verteiler und Sperrzonen setzen |
| `plugin/lay.ts` | Einen Kreis auf eine Wand bzw. einen Boden legen |
| `plugin/circuit-tool.tsx` | Wandkreis setzen: Wandfläche anklicken |
| `plugin/slab-adapter.ts` | Slab + Wände + Boden-Sperrzonen → `RoomInput` |
| `plugin/floor-resolve.ts` | Ein Fußbodenkreis-Node → geplanter Kreis (gecacht) |
| `plugin/floor-geometry.ts` | Fußbodenrohr und Boden-Sperrzone als 3D-Geometrie |
| `plugin/floor-definition.ts` | Node-Definitionen Fußbodenkreis und Boden-Sperrzone |
| `plugin/floor-keepout.ts` | Kantengriffe der Boden-Sperrzone |
| `plugin/floor-circuit-tool.tsx` | Bodenkreis setzen: Boden anklicken |
| `plugin/floor-keepout-tool.tsx` | Boden-Sperrzone setzen |
| `plugin/floor-system.tsx` | Neuberechnung bei Raumänderung, Slab wiederfinden |

## Node-Typen

**`wandheizung:heatingCircuit`** — ein Heizkreis, Kind einer Wand. Trägt seine
Verlege- und Thermikparameter selbst — und nichts darüber, *welchen Teil* der Wand
er belegt: eine Wand ist ein Kreis. Dadurch kann sich der Kreis allein aus der Wand
neu berechnen — der Rohrverlauf wird nie gespeichert und kann darum nicht veralten.

**`wandheizung:manifold`** — der Heizkreisverteiler, einer pro Projekt, **Kind
einer Wand** wie Tür, Fenster und Regal. Speichert nur seinen Platz an der Wand
(`position` wandlokal, `side`) und die Montageart (`mount`); Gerät, Abmessungen
und die beiden Balken kommen aus dem Modell, das `mount` auswählt — ein Verteiler
kann also keine Maße tragen, die seine Darstellung nicht hat. Trägt zusätzlich
den projektweiten Verschnittzuschlag, weil Plugin-API v1 keinen anderen
persistenten Ort für Projekteinstellungen bietet.

**`wandheizung:connection`** — die Anbindeleitung eines Kreises: sein Vorlauf,
und am Ende einer Reihenschaltung auch der Rücklauf zum Verteiler. Wird nicht von
Hand angelegt, sondern entsteht mit dem Verteiler und verschwindet mit ihm. Der
Weg selbst wird nie gespeichert; gespeichert ist, was `connection-system` aus der
ganzen Szene auflöst und die Geometrie allein nicht sehen kann: die Kette von
Kreisen bis hierher (`chain`), ob dieser Kreis zurückführt (`returns`), das
Abgangspaar am Verteiler (`outlet`) und die Spuren der beiden Leitungen
(`flowLane`, `returnLane`). Kind der **Ebene**, nicht der Wand oder des
Verteilers — sie spannt zwischen beiden, und die Ebene ist der Rahmen, den die
beiden gemeinsam haben.

**`wandheizung:keepOut`** — eine Sperrzone: ein Rechteck Wand, um das das Rohr
herumgeht. Kind einer Wand, gespeichert wie ein Fenster (`position` = Mitte,
wandlokal, plus `width` und `height`).

Dass es ein *Node* ist und kein Feld am Kreis, ist die eigentliche Entscheidung
— alles andere folgt daraus. Eine Stelle, die das Rohr meiden muss, ist ein Ding
*an der Wand*, genau wie ein Fenster eines ist. Also wird sie durch Zeigen auf
die Wand gesetzt, an den Kanten auf Maß gezogen, ausgewählt, dupliziert und
gelöscht wie alles andere. Und weil sie der **Wand** gehört und nicht einem
Kreis, meidet sie der Kreis auf dieser Wand, ohne dass man es ihm sagt — und ein
Wechsel von Laufrichtung oder Anschlussecke kann sie nicht verlieren.

`reason` (Möbel, Sanitär, Elektro, Konstruktion, Sonstiges) ändert nichts an der
Planung: jeder Grund hält das Rohr gleich zuverlässig fern. Es steht da, damit
ein Rechteck an einer Wand ein halbes Jahr später noch lesbar ist.

**`wandheizung:floorCircuit`** — ein Fußbodenkreis. **Kind der Ebene**, weil
ein Slab im Host keine Kinder haben kann; den Slab nennt er über `slabId`, dazu
einen Ankerpunkt im Raum, über den er einen neu erzeugten Slab wiederfindet.
Wie an der Wand gilt: ein Slab ist genau ein Kreis, über den ganzen Raum.

**`wandheizung:floorKeepOut`** — eine Sperrzone auf dem Boden (Küchenzeile,
Wanne, WC). Kind der Ebene, `position` in Ebenenkoordinaten, `rotation[1]`,
`width` und `depth`. Gehört keinem Slab: jeder Fußbodenkreis, dessen Raum sie
überdeckt, geht um sie herum.

## Koordinaten

Alles wandlokal, in Metern: **`u`** entlang der Wand ab `start`, **`v`** ab
Fußboden nach oben. Das ist dieselbe Konvention, in der Pascal Türen und Fenster
ablegt (`position` = Mitte der Öffnung, wandlokal), und Pascal setzt die Gruppe
einer Wand auf `start` mit Drehung in Wandrichtung. Ein Kreis ist Kind der Wand,
erbt diesen Rahmen und wandert bei Wandbewegungen automatisch mit. Der Verteiler
hängt im selben Rahmen — auch er ist Kind einer Wand.

## Belegbare Fläche

Wandfläche minus Randabstand (Default 100 mm) rundum, minus Öffnungen — jeweils um
denselben Randabstand vergrößert, damit das Rohr Abstand zur Laibung hält — minus
die Sperrzonen, die als eigene Nodes an der Wand hängen.

Die Restfläche wird in **vertikale Scheiben** an den Öffnungskanten zerlegt, nicht
in waagerechte Bänder. Das ist bewusst: der Mäander läuft senkrecht, also kommt die
Wand neben einem Fenster als *eine* durchgehende Fläche zurück und wird mit
Bahnen von Boden bis Decke belegt. Die andere Schnittrichtung würde diese Fläche in
drei gestapelte Stücke zerlegen und an jeder Naht ein Bogenpaar einfügen — rund
20 % mehr Rohr bei gleicher Fläche, ohne Gegenwert.

## Verlegeart, Laufrichtung, Anschlussecke

Drei Felder am Kreis steuern das Rohrbild:

| Feld | Werte | Wirkung |
|---|---|---|
| `pattern` | Mäander / Schnecke | wie das Rohr gefaltet wird |
| `runDirection` | senkrecht / waagerecht | ob die Bahnen die Wand hoch oder entlang laufen |
| `connectionCorner` | unten links / unten rechts / oben links / oben rechts | wo Vor- und Rücklauf herauskommen |

**Waagerecht** lohnt sich, wo die Wandfläche lang und niedrig ist — eine Brüstung
unter einem Fensterband. Dort ist die senkrechte Bahn kürzer als der Bogen, der sie
wendet, und das Rohrbild wird bogenlastig. Quer gelegt kehrt sich das um.

**Implementiert ist nur ein Fall.** Alles unterhalb von `calc/frame.ts` —
`freeRects`, die Bahnpositionen, der Gang über die Teilflächen, der Musterleger, die
Rückführungsspur — ist für senkrechte Bahnen mit Anschluss unten links
geschrieben. Die anderen sieben Kombinationen entstehen dadurch, dass die Wand vor
dem Planen transponiert und gespiegelt und das Ergebnis zurückgedreht wird. Das ist
nicht nur weniger Code: die Begründung oben, warum in `u` geschnitten wird, bleibt
dadurch wörtlich gültig.

### Bahnpositionen

Jede Teilfläche wird in gleich breite Streifen geteilt, eine Bahn in der Mitte
jedes Streifens. Die Zahl der Streifen wird aufgerundet, der Abstand ist also nie
größer als der eingestellte.

Dass die Bahnen mittig sitzen und nicht von Kante zu Kante gespannt sind, ist der
Punkt: Öffnungen zerlegen die Wand in Rechtecke, die sich an ihren Kanten berühren.
Eine Bahn *auf* so einer Kante würde zweimal verlegt — einmal von jedem der beiden
Rechtecke, ein Rohr auf dem anderen. Mittig gesetzt liegen die letzte Bahn links
und die erste Bahn rechts der Kante genau einen Verlegeabstand auseinander.

### Beide Enden an einer Stelle

Für den Anschluss an den Heizkreisverteiler müssen Vor- und Rücklauf beieinander
liegen. Die **Schnecke** (bifilar) tut das von selbst: der Hinweg läuft über jede
zweite Bahn, der Rückweg über die übersprungenen, und die Enden sind die Bahnen 0
und 1 — nebeneinander an der Anschlussecke. Nebenbei liegt so neben jedem Vorlauf
ein Rücklauf, was die Oberflächentemperatur über die Fläche ausgleicht.

Genau das macht die Schnecke aber auf eine ungeteilte Fläche angewiesen: ihre
beiden Enden sind ihre ersten beiden Bahnen, sie kann also weder auf einen Sturz
hinaufsteigen noch von ihm herunterkommen. Zerlegt eine Öffnung den Kreis, wird
stattdessen ein Mäander mit Rückführung verlegt und `spiral-not-possible` gewarnt.

Der **Mäander** endet naturgemäß am anderen Ende der Wand und wird deshalb in einer
eigenen Spur zurückgeführt. Die Spur wird *vor* dem Verlegen reserviert und dem
Musterleger als Hindernis übergeben, damit das Muster gar nicht erst hineinläuft.
Sie liegt auf der Unterkante der belegbaren Fläche und hält einen Verlegeabstand
nach oben frei — das Rücklaufrohr ist damit ein regulär beabstandetes Heizrohr,
keine tote Leitung, und die Fläche darüber bleibt beheizt.

Unterbricht eine **Tür** den Anschlussrand, steigt die Spur an der Laibung hoch,
quert über dem Sturz und kommt auf der anderen Seite wieder herunter. Die Wand
bleibt ein Kreis mit einem Anschluss, und die Sturzfläche bleibt belegt.

```
  ┌┬┬┬┐ ╭╌╌╌╌╌╌╌╌╌╌╮ ┌┬┬┬┐
  ││││ ╎┌────────┐╎ ││││
  ││││╌╯└────────┘╰╌││││
  ││││ ┌──────────┐ ││││
  └┴┴┘ │   TÜR    │ └┴┴┘
  ╌╌╌╌╌┘          └╌╌╌╌╌╌
   ▲ Anschlussecke
```

### Der Gang über die Teilflächen

Eine Bahn durchquert ihr Rechteck ganz; von einer Bahn zur nächsten kommt das Rohr
über einen geraden Zug auf der Kante, an der es gerade angekommen ist. Innerhalb
eines Rechtecks ist das der 180°-Bogen. Zwischen zwei Rechtecken bleibt es nur dann
ein Bogen, wenn die beiden sich in `u` berühren **und** die Kante, auf der das Rohr
liegt, Kante von beiden ist. Sonst schneidet der Zug quer über das, was zwischen
ihnen liegt — bei einem Fenster ein Rohr quer über die Scheibe.

Die Reihenfolge ist deshalb kein „alle Felder von links nach rechts" mehr, sondern
ein **Gang** über die Rechtecke (`calc/traverse.ts`), bei dem jeder Schritt einer
dieser beiden Bedingungen genügen muss. Der Gang läuft immer nach rechts — ein
Mäander wischt von dem Ende, an dem er betreten wurde, zum anderen und kann nicht
umkehren, ohne durch die eben verlegten Bahnen zurückzulaufen.

Frei ist dabei nur, an welcher Kante das Rohr ein Rechteck wieder verlässt: eine
**gerade** Bahnenzahl gibt es an derselben Kante zurück, eine **ungerade** an der
anderen. Die Bahnenzahl ist damit der Stellknopf des Gangs — eine Bahn mehr, mit
etwas engerem Abstand, kehrt die Ausgangskante um —, und genau so steigt das Rohr
vom Anschlussrand auf einen Sturz und kommt wieder herunter. Erhöht wird nur, nie
verringert: enger ist thermisch die sichere Richtung.

### Was der Gang nicht erreicht

Die Wand **neben einem Fenster** hat zwei Flächen zwischen den Pfeilern: über dem
Fenster und darunter. Der Gang kann nur eine davon nehmen — für die andere müsste
das Rohr in einem Pfeiler umkehren. Er nimmt die obere, denn die **Brüstung** unter
dem Fenster liegt direkt auf der Rückführungsspur: die Rückführung läuft dort nicht
unter ihr durch, sondern mäandert beim Vorbeikommen über sie und setzt danach in
der Spur fort. Die Spur *ist* an dieser Stelle das Rohr der Brüstung, also bleibt
der Abstand zu den Nachbarbahnen der Verlegeabstand, und die ganze Wand ist ein
Kreis mit einem Anschluss.

Was weder der Gang noch die Rückführung erreicht, bleibt **unbeheizt** und wird
als `unheated-face` mit Quadratmeterzahl gemeldet — typisch die Wand hinter einer
raumhohen Sperrzone, oder bei waagerechten Bahnen die Wand jenseits einer Tür.
Der Planer nimmt diese Fläche heraus und verlegt den Rest neu, damit dessen
Rückführung zu dem passt, was tatsächlich belegt ist.

Bleibt am Ende gar kein Weg zurück zur Anschlussecke frei, entfällt die
Rückführung, es wird `return-leg-blocked` gewarnt, und der Mäander verhält sich wie
ohne Spur.

## Ein Kreis pro Wand

Eine Wand ist genau ein Heizkreis. Der Planer teilt nie auf — weder wenn die
Kreislänge das Maximum (Default 100 m) überschreitet, das wird als
`circuit-too-long` gewarnt, noch wenn eine Öffnung einen Teil der Fläche abtrennt.

Das ist die Voraussetzung dafür, dass der Kreis-Node nach dem Anlegen frei
einstellbar bleibt. Früher trug jeder Node `stripIndex` und `stripCount`, und die
Anzahl der Kreise hing davon ab, wie die Wand verlegt war: waagerecht statt
senkrecht, oder eine andere Anschlussecke, trennt andere Teilflächen ab und ergibt
eine andere Rohrlänge — der Plan wollte dann mehr oder weniger Kreise, als Nodes da
waren, und Kreise verschwanden oder fehlten. Ein Node, der nur *wie* verlegt wird
speichert und nicht *welcher Teil*, kann durch keine Einstellung ins Leere zeigen.

**Altbestand.** Szenen von vorher können mehrere Kreise auf einer Wand tragen.
Verlegt, gezeichnet und gezählt wird nur der erste unter den Kindern der Wand; die
übrigen lösen sich zu nichts auf, damit kein Rohr doppelt liegt, und
`summarizeProject` warnt mit `several-circuits-on-wall`. „Zusammenfassen" im Panel
löscht die überzähligen und behält den ersten samt Einstellungen, Farbe und
Anbindung.

## Montageart

Der Verteiler wird als das Gerät gesetzt, das er ist. Die Montageart wird nach
dem Setzen gewählt — beide Varianten sind dasselbe Objekt an derselben Wand,
nur ein anderes Gerät:

| `mount` | Gerät | Maße (B × H × T) | STL |
|---|---|---|---|
| `wall` | Verteiler in Konsolenblechen, an die Wand geschraubt | 413 × 305 × 81 mm | `Floormount.stl` |
| `floor` | Verteilerschrank auf Stellfüßen, auf dem Boden stehend | 513 × 704 × 116 mm | `Wallmount.stl` |

Das ist kein Schmuck. Ein Schrank von 0,51 × 0,70 m mit 0,12 m Tiefe passt neben
eine Tür oder eben nicht, und das ist eine Frage, die der Plan beantworten können
muss. Ein Rahmen mit frei eingetragenen Maßen könnte das nur behaupten.

**Die Dateinamen sind vertauscht.** `Floormount.stl` enthält den Verteiler in
Konsolenblechen — Konsolen kommen an die Wand —, `Wallmount.stl` den Schrank auf
Stellfüßen, der auf dem Boden steht. Die Zuordnung im Bake-Skript ist deshalb
absichtlich über Kreuz zum Dateinamen; maßgeblich ist der Inhalt.

Die Netze liegen als Datenmodule in `src/plugin/models/`, gebacken aus den
STL-Exporten in `example models/` mit `npm run bake:models`. Zur Laufzeit
nachladen geht nicht: `def.geometry` ist synchron, und einen Pfad, unter dem eine
STL-Datei im Host erreichbar wäre, gibt es nicht — gespiegelt wird nur `src/`.
Gebacken wird gedreht (mm, Z oben → m, Y oben, +z nach vorn), auf die Unterkante
gesetzt, verschweißt und auf ein uint16-Raster über der Bounding-Box quantisiert;
das sind 0,011 mm Schrittweite und rund ein Drittel der Rohdaten. Normalen fehlen
absichtlich und werden beim Laden aus den Flächen gerechnet — ein Gussteil will
flach schattiert werden, und über den Index gemittelte Normalen würden jede Kante
verschmieren.

**Höhe.** Beide Modelle stehen im eigenen Rahmen auf `y = 0` — der Schrank auf
seinen Stellfüßen, der Wandverteiler auf der Unterkante seiner Konsolen. Wie
hoch er hängt, ist keine eigene Eigenschaft, sondern seine Position an der Wand
(siehe unten). Gesetzt wird auf 0,80 m Unterkante, das legt die beiden Balken
auf rund 0,85 m und 1,07 m; der Bodenschrank geht auf 0.

## An der Wand

Der Verteiler hängt an einer Wand — beide Montagearten. Er ist deshalb **Kind
seiner Wand**, so wie der Host Türen, Fenster, Regale und Spiegel an Wände
hängt, und `position` ist wandlokal: `x` längs ab `start`, `y` ab Fußboden bis
zur Unterkante, `z` quer. Das ist derselbe Rahmen, in dem die Heizkreise schon
liegen — Rohr und das, wohin es läuft, sind damit im selben Maß gemessen.

Das bringt dreierlei, und dasselbe bringt es einem Regal:

- Die Wand bewegen bewegt den Verteiler mit. Es gibt nichts nachzuziehen.
- `side` sagt, auf welcher Wandseite er sitzt. Auf der Rückseite steht er eine
  halbe Drehung verdreht, was seine Vorderseite (`+z`) aus der Rückwand
  heraussehen lässt — die Konvention des Hosts für alles, was an einer Wand hängt.
- Woanders als an einer Wand kann er gar nicht landen.

Drei Deklarationen im `definition.ts` machen das aus, und sie gehören zusammen:
`hostable.parents: ['wall']` und `surfaceRole: 'wall'` sagen es, `tool` und
`affordanceTools.move` führen es aus — und `capabilities.movable` fehlt
**absichtlich**. Wäre sie da, übernähme das generische Move-Tool des Hosts das
Verschieben, und das schiebt einen Node über den Boden.

**Setzen und Verschieben sind dieselbe Geste** — und es ist dieselbe Geste für
*jedes* Objekt dieses Plugins, das an einer Wand hängt. Sie folgt `wall:move`,
setzt den Node dorthin, wo der Zeiger auf der Wand steht, nimmt ihn bei
`wall:click` und gibt ihn bei Esc auf. Neben der Wand passiert gar nichts —
keine Vorschau, kein Ablegen. Genau so verhalten sich die Tür- und
Fensterwerkzeuge des Hosts, und über dieselben zwei Events.

Sie steht deshalb einmal in `wall-ride.tsx`, und jede Art liefert nur drei
kleine Funktionen: wo ihr Sitz liegt, ob er sich bewegt hat, und wie man einen
neuen anlegt. Historie, Rücknahme, Wandwechsel und der eine abschließende
Schreibvorgang sind für alle gleich — darum sind sie einmal geschrieben.

Was dabei aus der Wand kommt statt aus der Eingabe: beim Verteiler die Tiefe
(halbe Wand plus halbe Gerätetiefe, damit die Rückwand auf dem Putz liegt statt
darin), die Begrenzung längs und nach oben, und beim Bodenschrank die Höhe — der
steht auf seinen Füßen, `y = 0`. Bei der Sperrzone die Begrenzung nach allen
vier Seiten; sie liegt außerdem in der Wandmitte statt auf einer Seite, weil sie
kein Gerät auf einer Fläche ist, sondern eine Region der Wand — von beiden
Seiten dieselbe.

**Historie.** Die ganze Geste läuft mit pausierter Historie, sonst wären die
hunderte Schreibvorgänge eines Zeigerzugs hunderte Undo-Schritte. Am Ende wird
die Szene auf den Anfangszustand zurückgedreht, die Historie wieder angeschaltet
und das Ergebnis einmal geschrieben: Undo nimmt das Setzen oder das Verschieben
als Ganzes zurück, eine abgebrochene Geste hinterlässt gar nichts.

**Fallstrick: aus dem Aufräumen nicht zurückmelden.** Das Abmelden der Events
dreht die Szene zurück und gibt die Historie frei — aber es ruft `onDone`
*nicht*. Denn `onDone` schaltet das Werkzeug ab (`setTool(null)`) bzw. beendet
das Verschieben, und React ruft einen Effekt in der Entwicklung absichtlich
zweimal auf: mounten, aufräumen, wieder mounten. Ein `onDone` im Aufräumen
beendete damit genau die Geste, die der zweite Mount gerade beginnt — der Knopf
leuchtete auf und ging wieder aus, bevor der Zeiger je eine Wand erreichte. Wer
uns abmeldet, ist ohnehin schon weitergezogen.

## Sperrzonen auf Maß ziehen

Gesetzt wird eine Zone mit einem Klick in Standardgröße, danach an den vier
Kantenpfeilen gezogen — die Bedienung eines Fensters, und aus demselben Grund:
ein Rechteck fühlt sich erst wie ein Rechteck an, wenn die gegenüberliegende
Kante beim Ziehen liegen bleibt.

Genau das beschreibt `handles` im `definition.ts`. Jeder Pfeil ist ein
`linear-resize` mit Anker auf der Gegenkante; der generische Handle-Renderer des
Hosts macht daraus die Geste, und übrig bleibt die Rechnung „wo liegt die
verankerte Kante, und wohin wandert die Mitte". `max` ist der Abstand von dieser
verankerten Kante bis zum Wandrand — eine Zone lässt sich also bis auf die volle
Wand aufziehen, aber nie darüber hinaus. `portal: 'parent'` hängt die Pfeile in
das Netz der Wand, damit sie bei jeder Wandrichtung rechtwinklig dazu stehen.

Gezeichnet ist die Zone als durchscheinende bernsteinfarbene Fläche knapp vor
*beiden* Wandseiten — zwei Ebenen, kein Körper. Ein Körper wäre ein Volumen, in
dem das Rohr sichtbar verschwindet; die Heizung liegt aber *auf* den Flächen,
und zu sehen ist der Umriss, um den herum das Rohr läuft.

**Neuberechnung.** Eine Zone ist ein Geschwister der Kreise, von dem die
Dirty-Kaskade des Hosts nichts weiß. Deshalb steht sie in `wallSignature`
(`wall-adapter.ts`): Setzen, Ziehen oder Löschen ändert die Signatur, und
`system.tsx` legt daraufhin die Kreise dieser Wand neu.

**In der Wand gehalten.** Die Kantengriffe begrenzen schon beim Ziehen, aber
sie sind nicht der einzige Weg: die Zahlenfelder im Inspektor wissen nicht, an
welcher Wand die Zone hängt, und eine Wand kann unter einer passend eingebauten
Zone gekürzt oder niedriger werden. `keepout-system.tsx` setzt eine
herausragende Zone deshalb neu — mit derselben Rechnung wie die Setzgeste, also
bündig an das Wandende statt in die Luft.

**Altbestand.** Sperrzonen waren früher ein Array-Feld an *jedem* Kreis einer
Wand (sie gehörten immer schon der Wand, und das Panel schrieb dieselbe Liste in
jeden Kreis). Der Host lädt eine Szene ohne erneutes Parsen durch die
Node-Schemata, das alte Feld ist also noch da, auch wenn `schema.ts` es nicht
mehr kennt — und genau das macht die Überführung möglich. `keepout-system.tsx`
wandelt es in Nodes um, dedupliziert dabei je Wand über das Rechteck (auch gegen
bereits vorhandene Zonen) und räumt das Altfeld im selben Schreibvorgang weg.
Ohne das würde ein alter Plan beim Öffnen stillschweigend Rohr durch die Fläche
hinter den Küchenschränken legen.

## Bedienung im Panel

Das Plugin-Panel zeigt die Tabelle und die Projektsumme — und hat ganz oben eine
**Bibliothek** mit den Objekten, die es in eine Szene setzen kann: Wandkreis,
Bodenkreis, Verteiler, Sperrzone an der Wand und Sperrzone auf dem Boden. Ein Kachelraster, weil Objekte im Editor überall
so gesetzt werden — Bild, Name, Ring um das armierte. Sie steht oben, weil das
Setzen der erste Schritt ist und die Planung darunter folgt.

### Kreise werden gesetzt, nicht angelegt

Ein Heizkreis kommt aus derselben Geste wie alles andere: Kachel wählen,
anklicken, wohin er soll. Früher stand im Panel ein Knopf **Kreis anlegen**, der
auf die *Auswahl* wirkte — und damit zwei Dinge raten musste, die der Nutzer
längst wusste: bei der Wand, welche ihrer beiden Flächen belegt wird
(`facing.circuitFace` schätzte sie aus Raumlage und Kamerarichtung), und beim
Boden, welcher Raum gemeint ist. Der Klick sagt beides: die angeklickte
Wandfläche *ist* die Seite (`side`), der angeklickte Slab *ist* der Raum. Nur
wenn kein Seitenklick vorliegt — Oberkante oder Stirnseite der Wand — entscheidet
weiter `circuitFace`.

Deshalb gibt es den Knopf nicht mehr. Wand- und Boden-Abschnitt zeigen, was auf
der Auswahl liegt, und bieten **Entfernen** und **Zusammenfassen**; das Anlegen
hat genau einen Ort, und der ist die Bibliothek.

Eine Wand ist ein Kreis und ein Boden ist ein Kreis — der Klick auf etwas, das
schon belegt ist, legt deshalb keinen zweiten an, sondern **wählt den
vorhandenen aus**. Damit steht seine Einstellung im Inspektor, statt dass
stillschweigend zwei Kreise übereinanderliegen.

Die beiden Werkzeuge kommen ohne `wall-ride` aus: Verteiler und Sperrzone sitzen
an einer Stelle der Wand und werden deshalb mit dem Zeiger dorthin geführt, ein
Kreis dagegen ist die ganze Fläche. Zwischen Klick und Node gibt es nichts zu
steuern — ein Klick, ein Kreis (`circuit-tool.tsx`, `floor-circuit-tool.tsx`,
beide schreiben über `lay.ts`).

Bearbeitet wird im Panel nichts davon. Montageart, Wandseite, Verschnitt, Maße
und Grund einer Sperrzone sind Felder am Node — Inspektor und Floating-Menü
zeigen sie ohnehin. Zweimal wären sie zwei Orte, an denen derselbe Wert
auseinanderlaufen kann. Die Sperrzonen standen früher als Zahlenfelder im Panel;
seit sie eigene Nodes sind, gehören sie dorthin, wo die Einstellungen jedes
anderen Objekts auch stehen.

Der Bibliothekseintrag schaltet das Build-Tool des Kinds ein; die Tool-Id *ist*
der Node-Typ, so findet der Host `def.tool`. Die Reihenfolge ist dabei das
Ganze: `setPhase` und `setMode` greifen beide selbst nach dem Standardwerkzeug
der Phase, also wird das Kind **zuletzt** gesetzt — sonst überschreibt das
Wandwerkzeug die Wahl einen Lidschlag später. Die Montageart wird nach dem
Setzen eingestellt, nicht davor: beide Varianten sind dasselbe Objekt an
derselben Wand.

## Anbindung an den Verteiler

Sobald der Verteiler gesetzt ist, bekommt jeder Kreis automatisch seine
Anbindung, und ein später angelegter Kreis bekommt seine, sobald es ihn gibt.

### An den Wänden entlang

Die Leitungen laufen, wie auf der Baustelle, **am Sockel an den Wänden entlang**:
vom Kreisende senkrecht hinunter auf Sockelhöhe (`skirtingHeight` am Verteiler,
Default 50 mm), an den Wänden entlang und um die Ecken, und unter dem Verteiler
senkrecht hinauf auf den Balken. `routing: direct` am Verteiler schaltet auf die
alte Luftlinie zurück — als schnelle Schätzung.

Der Weg kommt aus `calc/route.ts`. Die Wände einer Ebene werden auf ihre
Mittellinien reduziert; wo sich Wände treffen — Ecke, T-Stoß, Kreuzung — liegt
ein **Knoten**, und die Wände, die ihn verlassen, teilen den Grundriss um ihn
herum in **Sektoren**: eine Ecke hat zwei (innen, außen), ein T-Stoß drei, ein
freies Wandende einen. Ein Rohr liegt auf einer Wandseite, und jede Wandseite
berührt an jedem Knoten genau einen Sektor. *In welchem Raum* das Rohr liegt,
braucht damit keine Raumpolygone: zwei Wandseiten liegen am Knoten im selben
Raum, wenn sie denselben Sektor berühren. Von einem Sektor in einen anderen geht
es nur durch eine Wand — eine **Kernbohrung**.

Gesucht wird mit Dijkstra über (Knoten, Sektor): an einer Wand entlang kostet die
Länge, eine Bohrung pauschal 1 m. Heraus kommt das kürzeste Rohr, das in seinen
Räumen bleibt, solange der Umweg nicht länger ist als eine Bohrung — nicht der
Weg über die wenigsten Wände. Gekrümmte Wände sind ausgenommen; findet sich gar
kein Weg (etwa weil der Verteiler auf einer anderen Ebene hängt), wird die
Leitung gerade gezogen und das Panel sagt es.

Wo zwei Leitungen dieselbe Wandstrecke nutzen, liegen sie **übereinander**: jede
Leitung bekommt die niedrigste Spur, die auf ihren Strecken noch frei ist, eine
Spur ist ein Rohrdurchmesser plus 10 mm. Vor- und Rücklauf eines Kreises liegen
damit nie ineinander. Am Verteiler bekommt jede Kette ein eigenes **Abgangspaar**,
50 mm auseinander, abwechselnd links und rechts des gemessenen Anschlusses; der
Rücklauf steigt 30 mm neben dem Vorlauf auf.

An Wandecken ist das Rohr auf seinen Biegeradius gerundet (5 × Außendurchmesser),
nicht auf den halben Schenkel wie die Wenden im Mäander — sonst würde aus einer
Raumecke ein meterweiter Bogen.

### Reihenschaltung

Am Kreis wählt der Inspektor unter **„Gespeist von"**, woher der Vorlauf kommt:
vom Verteiler (Default) oder von einem anderen Kreis. Speist Kreis A den Kreis B,
liegen beide in Reihe:

```
Verteiler-Vorlauf → A → B → Verteiler-Rücklauf
```

Das freie Ende von A geht an den Kreis B, und nur der letzte Kreis der Kette
führt zum Rücklaufbalken zurück. Ketten dürfen beliebig lang sein. Ein Kreis hat
nur ein freies Ende, speist also höchstens einen weiteren; Kreise, die schon
einen speisen, stehen im Auswahlfeld ausgegraut, und Kreise weiter unten in der
eigenen Kette werden gar nicht angeboten — ein Ring lässt sich so nicht wählen.
Kommt trotzdem einer zustande (etwa durch Rückgängig), oder zeigt die Wahl auf
einen Kreis, den es nicht mehr gibt, hängt der betroffene Kreis am Verteiler und
das Panel warnt.

Welches Ende eines Kreises Vorlauf ist, bleibt frei: entlang der Kette wird je
Kreis das Ende genommen, das auf dem kürzeren Weg erreicht wird, das andere speist
den nächsten. Die Tabelle zeigt bei jedem Kreis, von wem er gespeist wird.

Die Kreislängenbegrenzung prüft weiterhin je Kreis, nicht über die Kette.

### Anschluss und Längen

Wo die Balken sitzen, ist am Modell gemessen und mitgebacken — Achse des
Balkens, um den Radius nach vorn auf die Mantelfläche. Das Rohr endet also da,
wo es am echten Gerät ankommt, und nicht an einem Punkt, der gut aussieht. Beim
Schrank liegt das folgerichtig hinter der Tür.

Gezeichnet wird Vorlauf rot, Rücklauf blau — die Kreisfarbe bleibt am Mäander,
wo sie Kreise unterscheidet. Am Schrank markieren zwei Punkte die Balken. In
einer Kette ist alles Speisende rot und nur der eine Rücklauf blau.

Die gemessenen Anbindelängen gehen als eigener Posten in die Projektsumme, vor dem
Verschnittzuschlag. Das Feld `connectionLength` am Kreis bleibt, was es war: ein
manueller Zuschlag obendrauf, per Default 0.

## Berechnung

**Rohrlänge je Kreis** = Verlegelänge (inkl. der Bögen und der Verbindungen
zwischen Teilflächen) + 2 × manueller Anbindelänge. Die Projektsumme addiert dazu
die tatsächlich gemessenen Anbindeleitungen und legt den Verschnittzuschlag
(Default 7 %) auf die Summe.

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

## Fußbodenheizung

In der Bibliothek **Heizkreis Boden** wählen und den Boden (Slab) anklicken. Ein Slab
ist genau ein Fußbodenkreis über den ganzen Raum. Verlegeart, Winkel und
Anschlussecke lassen sich danach jederzeit im Inspektor ändern.

**Ein Kreis pro Boden.** Der Planer teilt nie von selbst auf, auch nicht, wenn
die Kreislänge das Maximum überschreitet. Das Panel zeigt beim ausgewählten Boden
die Kreislänge gegen das Maximum und warnt darüber, die Tabelle und die Hinweise
führen `circuit-too-long`. Braucht ein Raum mehrere Kreise, teilt der Nutzer den
Boden selbst in mehrere Slabs und legt auf jedem einen eigenen Kreis an — so liegt
die Trennung dort, wo er sie haben will (Türschwelle, Möblierung, Zonen), und kein
Wechsel von Winkel oder Anschlussecke ändert die Zahl der Kreise.

**Altbestand.** Früher legte das Panel einen Node je Streifen an (`stripIndex` von
`stripCount`). Solche Szenen tragen mehrere Kreise auf einem Slab. Verlegt,
gezeichnet und gezählt wird nur der erste unter den Kindern der Ebene, jetzt über
den ganzen Raum; die übrigen lösen sich zu nichts auf, und `summarizeProject`
warnt mit `several-circuits-on-slab`. „Zusammenfassen" im Panel löscht die
überzähligen und behält den ersten samt Einstellungen, Farbe und Anbindung.

**Kein eigener Planer, sondern der der Wand.** Der Raum wird in einen
Arbeitsrahmen gedreht, in dem die Bahnen nach oben laufen und die Anschlussecke
unten links liegt — wie `calc/frame.ts` es für die Wand tut. Dort wird er in
achsparallele Rechtecke zerlegt, und ab da laufen Mäander, Rückführung, der Gang
über die Teilflächen und die Nachverlegung unverändert. Neu ist nur die
Zerlegung (`calc/floor/fields.ts`): Für jede Senkrechte durch den Raum sagt
`calc/geom/scan.ts`, wo sie innerhalb der Kontur, außerhalb aller Löcher und
mindestens den Randabstand von jeder Kante entfernt ist. Der Bereich, der einer
Kante zu nahe ist, ist eine Kapsel, und ihr Schnitt mit einer Senkrechten ist
ein Intervall — ein Polygon-Offset mit seinen Selbstschnitten wird nie gebraucht.

**Wände werden aus dem Raum geschnitten.** Ein Slab läuft unter den Wänden
durch; der Randabstand gilt deshalb ab der Wandfläche, nicht ab der Slab-Kontur.
Dazu werden Löcher im Slab und Boden-Sperrzonen ausgespart.

**Richtung.** Der Winkel 0 legt die Bahnen entlang der Raumachse: der Richtung,
zu der die meisten Wandmeter rechtwinklig stehen. Ein Raum mit einer schrägen
Wand richtet sich also nach den anderen drei. Unter einer schrägen Kante wird die
Fläche treppenförmig angenähert, und das Rohr darf dort am oberen Rand schräg zur
nächsten Bahn übergehen, solange die Verbindung im Raum bleibt.

**Schnecke.** Auf einer rechteckigen Fläche wird eine echte bifilare Schnecke
gelegt, wie sie von Hand verlegt wird: zwei ineinander gewickelte
Rechteckspiralen im Abstand einer Teilung. Der Vorlauf läuft von der
Anschlussecke nach innen über jede zweite Bahn, kehrt in der Mitte ein einziges
Mal um und kommt als Rücklauf über die übersprungenen Bahnen wieder heraus —
jede Bahn hat also eine wärmere und eine kühlere Nachbarin. Beide Enden kommen
nebeneinander in der Anschlussecke heraus, eine Teilung auseinander. Die
Versätze liegen in den Ecken; schräge Übergänge oder Kreuzungen gibt es nicht.
Ein Streifen, auf den nur zwei Bahnen passen, wird zu der einzelnen Haarnadel,
die er sein muss — längs, nicht quer. Zerfällt die Fläche (L-Raum, Schacht,
Sperrzone), wird ein Mäander verlegt und gewarnt.

**Anbindung.** Fußbodenkreise hängen am selben Verteiler, in derselben
Reihenschaltung und auf denselben Spuren wie Wandkreise. Beide Rohrenden gehen
aus der Anschlussecke zur nächsten Wand in Richtung des Anschlussrands, fallen
dort auf den Boden und queren den Randstreifen zum Kreis. Der Randabstand hält
genau diesen Streifen für die Anbindeleitungen frei.

**Berechnung.** Wie an der Wand, mit Fußbodenwerten: Vorlauf 35 °C, Rücklauf
28 °C, 45 mm Zementestrich (λ = 1,2 W/mK), α = 10,8 W/m²K nach EN 1264. Gewarnt
wird ab 29 °C Oberflächentemperatur. Verlust nach unten nur bei „Erdreich /
unbeheizt“ unter dem Raum.

## Warnungen

| Auslöser | Grund |
|---|---|
| Verlegeabstand < 160 mm | Biegeradius 16 × 2 |
| Kreislänge > Maximum | Druckverlust |
| Oberflächentemperatur > 40 °C (Wand) bzw. 29 °C (Boden) | Behaglichkeit |
| „Gespeist von" zeigt auf einen Kreis, den es nicht gibt | Kreis hängt am Verteiler |
| Zwei Kreise wollen vom selben Kreis gespeist werden | ein Kreis hat ein freies Ende |
| Reihenschaltung schließt sich im Kreis | Ring wird am ersten Kreis aufgetrennt |
| Kein Weg an den Wänden zum Anschluss | Leitung gerade gezogen |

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

Für die Anbindeleitungen gilt das nicht: sie werden in Ebenenkoordinaten
gezeichnet, fahren mit keinem ihrer Enden mit und laufen an *allen* Wänden der
Ebene entlang. `plugin/connection-system.tsx` beobachtet daher die Lage und Dicke
aller Wände der Ebene, den Verteiler und jeden Kreis der Kette und legt die
betroffene Leitung neu. Dasselbe System hält auch den Bestand — eine Leitung je
Kreis, solange es einen Verteiler gibt — und schreibt Kette, Abgang und Spuren
auf die Leitungen. Der eigentliche Durchlauf ist `syncConnections`, eine reine
Funktion ohne Store, und in `connection-system.test.ts` geprüft.

Ein Kind bekommt ein System, der Verteiler hat aber zwei Aufgaben an derselben
Szenen-Subscription — den Wandsitz und die Anbindungen. `plugin/manifold-system.tsx`
hängt beide zusammen ein.

## Bauen und testen

**Es gibt keinen Build-Schritt.** Das Paket zeigt mit `main`/`exports` auf rohes
TypeScript (`src/index.ts`) und wird vom Host mit transpiliert — genau wie das
offizielle Beispiel-Plugin `plugin-trees`. Es gibt also kein `dist/`, das man
erzeugen müsste; „bauen" heißt hier: Typen prüfen und Tests laufen lassen.

```bash
npm install --legacy-peer-deps   # siehe Hinweis unten
npm run check-types              # tsc --noEmit
npm test                         # 364 Tests
npm run test:watch               # Watch-Modus beim Entwickeln
```

`--legacy-peer-deps` ist nötig, weil sich die Peer-Bereiche der `@pascal-app/*`
Pakete untereinander nicht sauber überlappen. Der Host baut denselben Baum.

Ein Schritt läuft nicht bei jedem Build, sondern nur, wenn sich die Modelle des
Verteilers ändern:

```bash
npm run bake:models              # example models/*.stl → src/plugin/models/
```

### Ohne Editor rechnen

Der schnellste Weg, Parameter durchzuspielen — kein Pascal, kein Browser:

```bash
npm run demo
```

Führt `examples/demo.ts` aus (zwei Beispielwände, eine mit Fenster, eine mit
Sperrzone, dazu ein L-förmiger Wohnraum und ein Bad mit Fußbodenheizung) und
gibt Kreise, Rohrbedarf und Leistung aus. Werte in der Datei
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

Dann: Panel „Wandheizung" → Bibliothek **Heizkreis Wand** → Wandfläche anklicken.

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
- ob beim Ziehen einer Wand die Kreise neu gerechnet werden,
- ob die Anbindeleitungen die Wandflächen und den Verteilerschrank treffen — die
  Umrechnung Wandrahmen → Ebene ist aus dem Host nachgebaut (`connection.ts`,
  `wallFrame`) und in `connection.test.ts` gegen die Formel geprüft, nicht gegen
  das laufende Bild,
- ob Setzen und Verschieben an der Wand sich im laufenden Editor so anfühlen wie
  bei Tür und Regal. Die Wandereignisse und die Platzierungs-Helfer sind die des
  Hosts (`wall:move` / `wall:click`, `getSideFromNormal`, `snapToHalf`), die
  Sitzrechnung ist in `mounting.test.ts` gegen die Formel geprüft — nicht gegen
  das laufende Bild,
- ob die Verteilermodelle im Editor richtig herum stehen. Welche Seite vorn ist,
  steht in keiner STL-Datei und ist an der Geometrie abgelesen: beim Schrank die
  eingesetzte Tür, beim Konsolenverteiler die den Blechen abgewandte Seite.
  Steht eines der beiden verkehrt, kehrt `front` in
  `scripts/bake-manifold-models.mjs` es um.

## Grenzen

- Die Rückführung des Mäanders umfährt eine Öffnung pro Stelle nach oben. Eine
  Öffnung, die bis unter die Decke reicht, oder eine Fläche, die den Anschlussrand
  gar nicht erreicht (etwa nur oberhalb eines Fensters), lässt sich damit nicht
  anbinden — dann warnt der Planer, statt das Rohr quer durch das Muster zu legen.
- Die Heizleistung rechnet mit dem eingestellten Verlegeabstand. Die Bahnenzahl auf
  gerade aufzurunden macht den tatsächlichen Abstand etwas enger, was in der
  Leistung nicht auftaucht — die Rechnung ist damit konservativ.
- Die Anbindeleitungen laufen am Sockel, auch quer über Türöffnungen — auf der
  Baustelle geht das Rohr dort in den Estrich. Kreise mit Anschluss oben fallen
  senkrecht bis auf den Sockel, durch die eigene Heizfläche hindurch.
- Spuren werden je Wandstrecke vergeben. Wo Leitungen an einer Kreisecke ab- und
  in verschiedene Richtungen weiterlaufen, können sie sich dort kreuzen.
- Nur ein Verteiler je Projekt.
- Die beiden Verteilermodelle sind je ein konkretes Gerät — sechs Heizkreise in
  den Wandkonsolen, zwei im Bodenschrank. Die Zahl der Abgänge wächst nicht mit
  der Zahl der geplanten Kreise mit; als Platzbedarf und Anschlusspunkt stimmt das
  Modell, als Stückliste nicht.
- Der Schrank wird geschlossen gezeichnet. Die Anbindeleitungen enden an den
  Balken darin, laufen also das letzte Stück durch die Tür.
- Ohne Wand kein Verteiler. Solange die Szene keine Wand hat, lässt er sich
  nicht setzen — es passiert dann schlicht nichts, wie beim Tür-Werkzeug ohne
  Wand.
- Die Ausrichtung kommt aus der Wand und der Wandseite. Freies Drehen gibt es
  nicht; ein schräg an der Wand stehender Verteiler wäre auch kein Einbau.
- Setzen und Verschieben laufen über die 3D-Wandereignisse. Im 2D-Grundriss
  liefert der Host dieselben Ereignisse nur für Öffnungen (Tür, Fenster), also
  wird der Verteiler im Grundriss nicht gesetzt.
- Verteiler und Wände werden im selben Ebenenrahmen angenommen. Für Kreise auf
  einer anderen Ebene als der Verteiler stimmt die Höhe der Leitung nicht, und in
  der Explosionsansicht hängt das Verteilerende in der Luft.
- Fußbodenkreise: Schräge Raumkanten werden treppenförmig angenähert, dort
  bleibt etwas mehr Rand frei als nötig. Die Schnecke gibt es nur auf
  rechteckigen Flächen.
- Der Wandrouter kennt keine Türen. Wechselt eine Anbindeleitung eines
  Fußbodenkreises den Raum, geschieht das an einem Wandknoten, nicht in der
  Türöffnung.
- Fußbodenkreise und Boden-Sperrzonen sind Kinder der Ebene. Zur Laufzeit geht
  das (wie bei den Anbindungen), `validateBuildJson` deckt Plugin-Kinder einer
  Ebene aber formal nicht ab.
- Kein hydraulischer Abgleich, kein Druckverlust, keine Massenstromberechnung.
  Die Kreislängenbegrenzung ist der Ersatz dafür.
- Die EN-1264-Rechnung ist eine Auslegungsrechnung, kein Norm-Nachweis.
