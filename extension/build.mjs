#!/usr/bin/env node
// Construit l'extension Firefox MV3 chargeable dans `dist/` (ou `--outdir <dir>`) :
//   manifest.json, icons/, background.js (event page, IIFE),
//   injected/selection-extractor.js et injected/page-extractor.js (scripts injectés à la demande).
// Les sources TypeScript de @work-trace/shared sont incluses via la condition
// d'export "source". Aucun code distant, aucun eval.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const outFlag = args.indexOf('--outdir');
const outdir = resolve(outFlag >= 0 && args[outFlag + 1] ? args[outFlag + 1] : join(here, 'dist'));

/** Nom global du module injecté : son export est appelé en dernière expression. */
export const SELECTION_GLOBAL = '__workTraceSelectionExtractor';
export const PAGE_GLOBAL = '__workTracePageExtractor';
export const CHAT_BUNDLE_GLOBAL = '__workTraceChatBundle';

const common = {
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['firefox128'],
  conditions: ['source'],
  legalComments: 'none',
  logLevel: 'warning',
  absWorkingDir: here,
};

rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

await build({
  ...common,
  entryPoints: [join(here, 'src/background/entry.ts')],
  outfile: join(outdir, 'background.js'),
  sourcemap: 'linked',
});

// La valeur de la dernière expression du script est le résultat renvoyé par
// scripting.executeScript({ files }) : on termine donc par l'appel d'extraction.
await build({
  ...common,
  entryPoints: [join(here, 'src/injected/selection-extractor.ts')],
  outfile: join(outdir, 'injected/selection-extractor.js'),
  globalName: SELECTION_GLOBAL,
  footer: { js: `${SELECTION_GLOBAL}.extractSelection(window);` },
  sourcemap: false,
});

await build({
  ...common,
  entryPoints: [join(here, 'src/injected/page-extractor.ts')],
  outfile: join(outdir, 'injected/page-extractor.js'),
  globalName: PAGE_GLOBAL,
  footer: { js: `${PAGE_GLOBAL}.extractPage(window);` },
  sourcemap: false,
});

// Contrôleur de chat : installé une fois par document (window.__workTraceChat),
// piloté ensuite par executeScript({ func }). Résultat final → runtime.sendMessage.
await build({
  ...common,
  entryPoints: [join(here, 'src/injected/chat-controller.ts')],
  outfile: join(outdir, 'injected/chat-controller.js'),
  globalName: CHAT_BUNDLE_GLOBAL,
  footer: { js: `${CHAT_BUNDLE_GLOBAL}.installChatController(window, (m) => browser.runtime.sendMessage(m)); true;` },
  sourcemap: false,
});

// Page d'options (T108) : script d'extension, aucune ressource distante.
await build({
  ...common,
  entryPoints: [join(here, 'src/ui/options.ts')],
  outfile: join(outdir, 'ui/options.js'),
  sourcemap: false,
});
cpSync(join(here, 'src/ui/options.html'), join(outdir, 'ui/options.html'));

const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
if (manifest.version !== pkg.version) throw new Error(`manifest.version (${manifest.version}) ≠ package.json (${pkg.version})`);
writeFileSync(join(outdir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
cpSync(join(here, 'icons'), join(outdir, 'icons'), { recursive: true });

console.error(`extension construite dans ${outdir}`);
