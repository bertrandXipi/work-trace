#!/usr/bin/env node
// Vérifie que toutes les dépendances des package.json du monorepo sont épinglées
// à une version exacte (pas de ^, ~, *, x, >, <, ||, tag ni plage).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const manifests = ['package.json', 'shared/package.json', 'extension/package.json', 'host/package.json', 'worker/package.json'];
const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const exact = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const problems = [];

for (const rel of manifests) {
  const pkg = JSON.parse(readFileSync(join(root, rel), 'utf8'));
  for (const section of sections) {
    for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
      if (!exact.test(spec)) problems.push(`${rel} ${section}.${name} = "${spec}"`);
    }
  }
}

if (problems.length > 0) {
  console.error('Dépendances non épinglées :\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.error(`check-pinned-deps: ${manifests.length} manifestes OK`);
