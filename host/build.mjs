#!/usr/bin/env node
// Bundle de l'hôte natif : un seul fichier ESM autonome (dist/main.js) pour
// Node 24, sources TypeScript de @work-trace/shared incluses (condition "source").
// Aucune dépendance runtime hors stdlib Node.
import { build } from 'esbuild';

await build({
  entryPoints: { main: 'src/main.ts' },
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node24'],
  conditions: ['source'],
  sourcemap: 'linked',
  legalComments: 'none',
  logLevel: 'warning',
});
