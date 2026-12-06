#!/usr/bin/env node
// Audit du paquet de l'extension construit (T117) :
//   node scripts/audit-extension.mjs [--dir extension/dist]
// Vérifie : permissions exactes, aucun accès hôte permanent, aucun content
// script, aucune API réseau ni évaluation dynamique dans les bundles, aucune
// URL externe hors liste des services de chat reconnus, aucune clé.
// Sortie JSON ; code 1 si un contrôle échoue.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const dirFlag = args.indexOf('--dir');
const dir = resolve(dirFlag >= 0 && args[dirFlag + 1] ? args[dirFlag + 1] : 'extension/dist');

const EXPECTED_PERMISSIONS = ['activeTab', 'nativeMessaging', 'notifications', 'scripting', 'storage'];
const GECKO_ID = 'garder-et-fermer@work-trace.local';
// Domaines qui ne sont que des CONSTANTES de reconnaissance d'URL (jamais contactés).
const ALLOWED_URL_HOSTS = new Set([
  'claude.ai',
  'chatgpt.com',
  'chat.openai.com',
  'gemini.google.com',
  'aistudio.google.com',
  'chat.mistral.ai',
  'perplexity.ai',
  'copilot.microsoft.com',
  'chat.deepseek.com',
  'grok.com',
  'poe.com',
  'addons.mozilla.org',
]);
const FORBIDDEN_CODE = [
  [/\bfetch\s*\(/, 'fetch'],
  [/XMLHttpRequest/, 'XMLHttpRequest'],
  [/\bWebSocket\b/, 'WebSocket'],
  [/\bEventSource\b/, 'EventSource'],
  [/sendBeacon/, 'sendBeacon'],
  [/\beval\s*\(/, 'eval'],
  [/new Function\s*\(/, 'new Function'],
  [/importScripts/, 'importScripts'],
  [/document\.cookie/, 'document.cookie'],
  [/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/, 'stockage de page'],
  [/webRequest|webNavigation|tabs\.onRemoved|tabs\.onUpdated|tabs\.onActivated|registerContentScripts/, 'surveillance d’onglets'],
];
const SECRET_PATTERNS = [
  [/AKIA[0-9A-Z]{16}/, 'clé AWS'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clé privée'],
  [/\bghp_[A-Za-z0-9]{30,}/, 'jeton GitHub'],
  [/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/, 'clé API'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'jeton Slack'],
];

const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);

function files(root) {
  return readdirSync(root).flatMap((name) => {
    const path = join(root, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
} catch {
  console.log(JSON.stringify({ ok: false, dir, failures: ['manifest.json illisible (lancer npm run build)'] }, null, 2));
  process.exit(1);
}

const perms = [...(manifest.permissions ?? [])].sort();
if (JSON.stringify(perms) !== JSON.stringify(EXPECTED_PERMISSIONS)) fail(`permissions inattendues : ${perms.join(', ')}`);
for (const key of ['host_permissions', 'optional_permissions', 'optional_host_permissions', 'content_scripts', 'web_accessible_resources', 'externally_connectable', 'content_security_policy']) {
  if (manifest[key] !== undefined) fail(`clé de manifest interdite : ${key}`);
}
if (JSON.stringify(manifest).includes('<all_urls>')) fail('<all_urls> présent');
if (manifest.manifest_version !== 3) fail('manifest_version ≠ 3');
if (manifest.background?.service_worker !== undefined || !Array.isArray(manifest.background?.scripts)) fail('background.scripts attendu (event page Firefox)');
if (manifest.browser_specific_settings?.gecko?.id !== GECKO_ID) fail('ID Gecko inattendu');
if (JSON.stringify(manifest.browser_specific_settings?.gecko?.data_collection_permissions) !== JSON.stringify({ required: ['none'] })) fail('data_collection_permissions ≠ none');
for (const [name, cmd] of Object.entries(manifest.commands ?? {})) {
  for (const key of Object.values(cmd.suggested_key ?? {})) if (/^(Ctrl|Command|MacCtrl)\+W$/i.test(key)) fail(`raccourci ${name} réaffecte ${key}`);
}

const scanned = [];
for (const path of files(dir)) {
  const rel = relative(dir, path);
  if (!/\.(js|html|json|css)$/.test(rel)) continue;
  const text = readFileSync(path, 'utf8');
  scanned.push(rel);
  if (rel.endsWith('.js')) {
    for (const [re, label] of FORBIDDEN_CODE) if (re.test(text)) fail(`${rel} : ${label}`);
  }
  for (const [re, label] of SECRET_PATTERNS) if (re.test(text)) fail(`${rel} : ${label} détecté(e)`);
  if (rel.endsWith('.html') && /<script[^>]+src=["']?https?:/i.test(text)) fail(`${rel} : script distant`);
  for (const match of text.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)) {
    const host = match[1].toLowerCase().replace(/\.$/, '');
    const allowed = [...ALLOWED_URL_HOSTS].some((h) => host === h || host.endsWith(`.${h}`));
    if (!allowed) fail(`${rel} : URL externe inattendue (${host})`);
  }
}
if (scanned.length === 0) warnings.push('aucun fichier analysé');

const report = { ok: failures.length === 0, dir, permissions: perms, scanned: scanned.length, failures, warnings };
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
