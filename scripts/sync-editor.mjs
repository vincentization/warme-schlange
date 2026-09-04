/**
 * Plugin-Quellen in den geklonten Editor-Host spiegeln:
 *
 *   npm run sync:editor          einmal kopieren
 *   npm run sync:editor -- -w    kopieren und auf Änderungen warten
 *
 * Warum kopieren und nicht verlinken: der Host bindet das Plugin als Paket
 * unter `packages/wandheizung` ein, und Turbopack lehnt Symlinks ab, die aus
 * seiner Filesystem-Root herauszeigen ("Symlink … is invalid, it points out of
 * the filesystem root" → HTTP 500). Ein Verzeichnis mit echten Dateien ist der
 * einzige Weg, der ohne Anheben der Turbopack-Root funktioniert.
 *
 * Gespiegelt wird nur `src/`. Die `package.json` des Hosts bleibt unangetastet:
 * dort fehlt der `devDependencies`-Block absichtlich, sonst zieht bun ein
 * zweites `@pascal-app/core` und das Plugin bekommt einen eigenen, leeren Store
 * (siehe README, Abschnitt "Fallstrick: devDependencies duplizieren den Editor-Kern").
 */
import { spawnSync } from 'node:child_process'
import { existsSync, watch } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(repoRoot, 'src')

/** Host-Klon; über PASCAL_EDITOR umstellbar, falls er woanders liegt. */
const host = process.env.PASCAL_EDITOR
  ? resolve(process.env.PASCAL_EDITOR)
  : resolve(repoRoot, '../../pascal-editor/editor')
const target = join(host, 'packages/wandheizung/src')

const watchMode = process.argv.slice(2).some((arg) => arg === '-w' || arg === '--watch')

function fail(message) {
  console.error(`sync:editor — ${message}`)
  process.exit(1)
}

if (!existsSync(host)) {
  fail(`Host-Klon nicht gefunden: ${host}\n  Pfad über PASCAL_EDITOR setzen.`)
}
if (!existsSync(join(host, 'packages/wandheizung/package.json'))) {
  fail(
    `Im Host fehlt packages/wandheizung/package.json: ${host}\n` +
      '  Plugin dort erst einhängen — siehe README, "Im Editor ausprobieren".',
  )
}

/**
 * Ein Sync. `--delete`, damit gelöschte Dateien auch drüben verschwinden —
 * eine Datei, die es hier nicht mehr gibt, würde der Host sonst weiter
 * kompilieren. Der abschließende Slash an beiden Pfaden ist bei rsync
 * bedeutungstragend: Inhalt von `src` nach `src`, kein `src/src`.
 */
function sync() {
  const started = Date.now()
  const result = spawnSync('rsync', ['-a', '--delete', `${source}/`, `${target}/`], {
    stdio: 'inherit',
  })
  if (result.error) fail(`rsync ließ sich nicht starten: ${result.error.message}`)
  if (result.status !== 0) fail(`rsync brach ab (Code ${result.status})`)

  const time = new Date().toLocaleTimeString('de-DE')
  console.log(`[${time}] src → ${target} (${Date.now() - started} ms)`)
}

sync()

if (watchMode) {
  console.log('Warte auf Änderungen in src/ … (Strg-C beendet)')

  // Ein Editor-Speichervorgang löst mehrere Events aus (rename + change, oft
  // über eine temporäre Datei). Sammeln und einmal syncen.
  let pending
  watch(source, { recursive: true }, () => {
    clearTimeout(pending)
    pending = setTimeout(sync, 120)
  })
}
