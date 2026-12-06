#!/usr/bin/env node
// Test de bout en bout dans le VRAI Firefox Developer Edition (Marionette),
// avec la vraie extension (extension/dist), le vrai hôte natif installé et un
// vault temporaire. Profil Firefox temporaire, n'affecte pas le profil courant.
//
//   node scripts/e2e-firefox.mjs [--headful] [--keep]
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const FIREFOX = process.env.FIREFOX_BIN ?? '/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox';
const HEADLESS = !process.argv.includes('--headful');
const KEEP = process.argv.includes('--keep');
const PORT = 2800 + Math.floor(Math.random() * 100);
const EXT_ID = 'garder-et-fermer@work-trace.local';

// Garde-fou : ne JAMAIS lancer une seconde instance pendant que l'utilisateur
// a Firefox Developer Edition ouvert (une mise à jour en attente de redémarrage
// peut alors faire planter son instance). --force pour passer outre.
const running = (() => {
  try {
    return execFileSync('pgrep', ['-f', 'Firefox Developer Edition.app/Contents/MacOS/firefox']).toString().trim();
  } catch {
    return '';
  }
})();
if (running !== '' && !process.argv.includes('--force')) {
  console.error('Firefox Developer Edition est ouvert : ferme-le avant ce test (ou --force à tes risques).');
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), 'wt-e2e-'));
const profile = join(work, 'profile');
const vault = join(work, 'vault');
const hostConfig = join(work, 'host.json');
execFileSync('mkdir', ['-p', profile]);
writeFileSync(join(profile, 'user.js'), [
  `user_pref("marionette.port", ${PORT});`,
  'user_pref("browser.shell.checkDefaultBrowser", false);',
  'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
  'user_pref("browser.aboutwelcome.enabled", false);',
  'user_pref("browser.startup.homepage_override.mstone", "ignore");',
  'user_pref("startup.homepage_welcome_url", "about:blank");',
  'user_pref("browser.startup.page", 0);',
  'user_pref("devtools.selfxss.count", 100);',
].join('\n'));
writeFileSync(hostConfig, JSON.stringify({ version: 1, vaultPath: vault }));
const hostMain = join(process.env.HOME, '.local/share/work-trace/host/dist/main.js');
execFileSync('/opt/homebrew/bin/node', [hostMain, 'init-vault', vault], { env: { ...process.env, WORK_TRACE_HOST_CONFIG: hostConfig }, stdio: 'pipe' });
const gitCount = () => Number(execFileSync('git', ['-C', vault, 'rev-list', '--count', 'HEAD']).toString().trim());

// Pages de test locales + une vraie page distante.
const PARA = 'Paragraphe de test pour la capture. '.repeat(20);
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="fr"><head><title>Page ${req.url}</title></head><body><nav>Menu</nav><main><h1>Titre ${req.url}</h1><p id="p">${PARA}</p><p>Deuxième <a href="/x">lien</a>.</p></main></body></html>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const ff = spawn(FIREFOX, ['-marionette', '-remote-allow-system-access', '-no-remote', '-profile', profile, ...(HEADLESS ? ['-headless'] : [])], {
  env: { ...process.env, WORK_TRACE_HOST_CONFIG: hostConfig, MOZ_CRASHREPORTER_DISABLE: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const ffLog = [];
ff.stdout.on('data', (d) => ffLog.push(d.toString()));
ff.stderr.on('data', (d) => ffLog.push(d.toString()));

// --- client Marionette minimal ---
let sock;
let buf = Buffer.alloc(0);
let msgId = 0;
const pending = new Map();
function onData(chunk) {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const colon = buf.indexOf(58);
    if (colon < 0) return;
    const len = Number(buf.subarray(0, colon).toString());
    if (buf.length < colon + 1 + len) return;
    const msg = JSON.parse(buf.subarray(colon + 1, colon + 1 + len).toString());
    buf = buf.subarray(colon + 1 + len);
    if (Array.isArray(msg) && msg[0] === 1) {
      const p = pending.get(msg[1]);
      pending.delete(msg[1]);
      if (msg[2]) p?.reject(new Error(`${msg[2].error}: ${msg[2].message}`));
      else p?.resolve(msg[3]);
    } else pending.get('hello')?.resolve(msg);
  }
}
function cmd(name, params = {}) {
  const id = ++msgId;
  const body = JSON.stringify([0, id, name, params]);
  sock.write(`${Buffer.byteLength(body)}:${body}`);
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
const vals = (r) => (r !== null && typeof r === 'object' && 'value' in r ? r.value : r);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  for (let i = 0; i < 100; i++) {
    try {
      await new Promise((resolve, reject) => {
        sock = net.connect(PORT, '127.0.0.1');
        sock.once('connect', resolve);
        sock.once('error', reject);
      });
      sock.on('data', onData);
      await new Promise((resolve) => pending.set('hello', { resolve }));
      pending.delete('hello');
      return;
    } catch {
      await sleep(300);
    }
  }
  throw new Error('Marionette injoignable');
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

async function chrome(script, args = []) {
  await cmd('Marionette:SetContext', { value: 'chrome' });
  const r = await cmd('WebDriver:ExecuteScript', { script, args });
  await cmd('Marionette:SetContext', { value: 'content' });
  return r.value;
}

async function lastOutcomes() {
  // Lecture du journal de l'extension via une page de l'extension.
  const uuid = await chrome(`return WebExtensionPolicy.getByID(arguments[0]).mozExtensionHostname;`, [EXT_ID]);
  const handle = vals(await cmd('WebDriver:GetWindowHandle'));
  await cmd('WebDriver:NewWindow', { type: 'tab' });
  const handles = vals(await cmd('WebDriver:GetWindowHandles'));
  const tab = handles.find((h) => h !== handle && !knownHandles.has(h)) ?? handles.at(-1);
  await cmd('WebDriver:SwitchToWindow', { handle: tab });
  await cmd('WebDriver:Navigate', { url: `moz-extension://${uuid}/ui/options.html` });
  await sleep(800);
  const r = await cmd('WebDriver:ExecuteAsyncScript', { script: `const done = arguments[arguments.length-1]; browser.storage.local.get('lastOutcomes').then(v => done(JSON.stringify(v.lastOutcomes ?? [])), e => done('ERR ' + e));` }).catch((e) => ({ value: `ERR ${e.message}` }));
  await cmd('WebDriver:CloseWindow');
  await cmd('WebDriver:SwitchToWindow', { handle });
  return r.value;
}

// Déclenche une commande de l'extension comme le raccourci clavier (élément <key> de la fenêtre).
async function fireCommand(name) {
  return chrome(`
    const all = [...document.querySelectorAll('key')];
    const mine = all.filter(k => /garder|work-trace|work_trace/i.test(k.id + ' ' + (k.parentNode && k.parentNode.id) + ' ' + (k.getAttribute('data-command') || '')));
    const keysets = [...document.querySelectorAll('keyset')].map(k => k.id).filter(id => /ext/i.test(id));
    const letter = arguments[0] === 'capture-close-current-tab' ? 'K' : 'S';
    const key = mine.find(k => k.getAttribute('key') === letter) || null;
    if (!key) return 'NO_KEY ' + JSON.stringify({ keysets, mine: mine.map(k => [k.id, k.getAttribute('key'), k.getAttribute('modifiers'), k.getAttribute('data-command')]) });
    key.doCommand();
    return 'fired ' + key.id;
  `, [name]);
}

const knownHandles = new Set();
try {
  await connect();
  await cmd('WebDriver:NewSession', { capabilities: {} });
  const installed = await cmd('Addon:Install', { path: join(ROOT, 'extension/dist'), temporary: true });
  check('extension installée (temporaire)', installed?.value === EXT_ID, JSON.stringify(installed));
  await sleep(1500);

  const policy = await chrome(`const p = WebExtensionPolicy.getByID(arguments[0]); return p ? { active: p.active, name: p.name } : null;`, [EXT_ID]);
  check('extension active', policy?.active === true, JSON.stringify(policy));

  const widget = await chrome(`
    const id = arguments[0].replace(/[^a-z0-9_-]/gi, '_').toLowerCase() + '-browser-action';
    const node = document.getElementById(id);
    const CUI = window.CustomizableUI;
    const placement = CUI ? CUI.getPlacementOfWidget(id) : null;
    const actions = [...document.querySelectorAll('[id$="-BAP"], [id$="-browser-action"]')].map(n => n.id);
    return { id, present: !!node, area: placement && placement.area, actions };
  `, [EXT_ID]);
  check('bouton dans la barre d’outils', widget?.area === 'nav-bar', JSON.stringify(widget));

  for (const h of vals(await cmd('WebDriver:GetWindowHandles'))) knownHandles.add(h);

  // 1. Sélection sur une page locale.
  await cmd('WebDriver:NewWindow', { type: 'tab' });
  let handles = vals(await cmd('WebDriver:GetWindowHandles'));
  let t1 = handles.find((h) => !knownHandles.has(h));
  knownHandles.add(t1);
  await cmd('WebDriver:SwitchToWindow', { handle: t1 });
  await cmd('WebDriver:Navigate', { url: `${base}/selection` });
  await cmd('WebDriver:ExecuteScript', { script: `const s = window.getSelection(); s.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(document.getElementById('p')); s.addRange(r); return s.toString().length;` });
  let before = gitCount();
  console.log('   commande :', await fireCommand('capture-selection-close'));
  await sleep(4000);
  handles = vals(await cmd('WebDriver:GetWindowHandles'));
  check('sélection → commit', gitCount() === before + 1, `commits ${before}→${gitCount()}`);
  check('sélection → onglet fermé', !handles.includes(t1));
  if (handles.length > 0) await cmd('WebDriver:SwitchToWindow', { handle: handles[0] });

  // 2. Page entière (commande principale) sur page locale.
  await cmd('WebDriver:NewWindow', { type: 'tab' });
  handles = vals(await cmd('WebDriver:GetWindowHandles'));
  const t2 = handles.find((h) => !knownHandles.has(h));
  knownHandles.add(t2);
  await cmd('WebDriver:SwitchToWindow', { handle: t2 });
  await cmd('WebDriver:Navigate', { url: `${base}/page` });
  before = gitCount();
  console.log('   commande :', await fireCommand('capture-close-current-tab'));
  await sleep(4000);
  handles = vals(await cmd('WebDriver:GetWindowHandles'));
  check('page → commit', gitCount() === before + 1, `commits ${before}→${gitCount()}`);
  check('page → onglet fermé', !handles.includes(t2));
  if (handles.length > 0) await cmd('WebDriver:SwitchToWindow', { handle: handles[0] });

  // 3. Vraie page distante (Wikipédia), sélection.
  await cmd('WebDriver:NewWindow', { type: 'tab' });
  handles = vals(await cmd('WebDriver:GetWindowHandles'));
  const t3 = handles.find((h) => !knownHandles.has(h));
  knownHandles.add(t3);
  await cmd('WebDriver:SwitchToWindow', { handle: t3 });
  await cmd('WebDriver:Navigate', { url: 'https://fr.wikipedia.org/wiki/Git' });
  await cmd('WebDriver:ExecuteScript', { script: `const p = [...document.querySelectorAll('#mw-content-text p')].find(p => p.textContent.trim().length > 80); const s = window.getSelection(); s.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(p); s.addRange(r); return s.toString().slice(0, 40);` });
  before = gitCount();
  console.log('   commande :', await fireCommand('capture-selection-close'));
  await sleep(5000);
  handles = vals(await cmd('WebDriver:GetWindowHandles'));
  check('wikipédia sélection → commit', gitCount() === before + 1, `commits ${before}→${gitCount()}`);
  check('wikipédia sélection → onglet fermé', !handles.includes(t3));
  if (handles.length > 0) await cmd('WebDriver:SwitchToWindow', { handle: handles[0] });

  // 4. Clic réel sur le bouton de la barre d'outils (mode principal) sur page locale.
  await cmd('WebDriver:NewWindow', { type: 'tab' });
  handles = vals(await cmd('WebDriver:GetWindowHandles'));
  const t4 = handles.find((h) => !knownHandles.has(h));
  knownHandles.add(t4);
  await cmd('WebDriver:SwitchToWindow', { handle: t4 });
  await cmd('WebDriver:Navigate', { url: `${base}/bouton` });
  before = gitCount();
  console.log('   bouton :', await chrome(`const b = document.getElementById(arguments[0]); if (!b) return 'absent'; b.doCommand ? b.doCommand() : b.click(); return 'cliqué';`, ['garder-et-fermer_work-trace_local-BAP']));
  await sleep(4000);
  handles = vals(await cmd('WebDriver:GetWindowHandles'));
  check('bouton → commit', gitCount() === before + 1, `commits ${before}→${gitCount()}`);
  if (handles.length > 0) await cmd('WebDriver:SwitchToWindow', { handle: handles[0] });

  console.log('   journal extension :', await lastOutcomes());
  console.log('   console API :', await chrome(`const s = Cc['@mozilla.org/consoleAPI-storage;1'].getService(Ci.nsIConsoleAPIStorage); return s.getEvents().map(e => (e.level + ' ' + (e.arguments || []).map(a => { try { return typeof a === 'string' ? a : JSON.stringify(a); } catch { return String(a); } }).join(' '))).filter(s => /work-trace|Error|error/i.test(s)).slice(-15).join('\\n');`));
  console.log('   console :', await chrome(`return Services.console.getMessageArray().map(m => m.message || String(m)).filter(s => /work-trace|garder|executeScript|injected/i.test(s)).slice(-15).join('\\n');`));
  console.log('   fichiers :', ['selections', 'pages'].flatMap((d) => (existsSync(join(vault, d, '2026')) ? execFileSync('find', [join(vault, d), '-name', '*.md']).toString().trim().split('\n') : [])).join(' | '));
} catch (error) {
  check('exécution', false, error.message);
} finally {
  try {
    await cmd('Marionette:Quit', { flags: ['eForceQuit'] });
  } catch {
    // déjà fermé
  }
  ff.kill();
  server.close();
  await sleep(1500);
  if (!KEEP) {
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {
      // profil encore verrouillé : laissé dans le dossier temporaire
    }
  }
  else console.log('dossier conservé :', work);
  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) console.log('--- log firefox (extrait) ---\n' + ffLog.join('').split('\n').filter((l) => /work-trace|garder|Extension|error|Error/i.test(l)).slice(-40).join('\n'));
  console.log(failed.length === 0 ? 'RÉSULTAT : TOUT VERT' : `RÉSULTAT : ${failed.length} échec(s)`);
  process.exit(failed.length === 0 ? 0 : 1);
}
