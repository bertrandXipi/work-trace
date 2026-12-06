#!/usr/bin/env node
// Bundle du worker facultatif : dist/cli.js autonome (Node 24), sources de
// @work-trace/shared et de l'API interne de l'hôte incluses (condition "source").
import { build } from 'esbuild';

await build({
  entryPoints: { cli: 'src/cli.ts' },
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node24'],
  conditions: ['source'],
  sourcemap: 'linked',
  legalComments: 'none',
  logLevel: 'warning',
  banner: { js: '#!/usr/bin/env node' },
});
