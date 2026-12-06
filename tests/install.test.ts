/**
 * Scripts d'installation/désinstallation macOS (T118, T119) et mise à jour
 * sur un vault existant (T125). Exécutés UNIQUEMENT dans un HOME temporaire
 * (--prefix + HOME=mktemp, --no-launchctl) : jamais sur le vrai poste.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'wt-install-')));
const vault = join(home, 'vault');
const manifest = join(home, 'Library/Application Support/Mozilla/NativeMessagingHosts/work_trace_host.json');
const agent = join(home, 'Library/LaunchAgents/local.work-trace.worker.plist');
const share = join(home, '.local/share/work-trace');
const config = join(home, '.config/work-trace/host.json');

function env(): NodeJS.ProcessEnv {
  const gitconfig = join(home, 'gitconfig');
  if (!existsSync(gitconfig)) writeFileSync(gitconfig, '[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n');
  return { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: home, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' };
}

function sh(script: string, args: string[]) {
  return spawnSync('bash', [join(ROOT, 'scripts', script), ...args], { env: env(), encoding: 'utf8' });
}

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: vault, env: env(), encoding: 'utf8' }).trim();
}

function frame(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

beforeAll(() => {
  execFileSync(process.execPath, ['build.mjs'], { cwd: join(ROOT, 'host'), stdio: 'pipe' });
  execFileSync(process.execPath, ['build.mjs'], { cwd: join(ROOT, 'worker'), stdio: 'pipe' });
}, 120_000);
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('install-macos.sh / uninstall-macos.sh', () => {
  it('--dry-run : n’écrit rien', () => {
    const r = sh('install-macos.sh', ['--prefix', home, '--vault', vault, '--with-worker', '--no-launchctl', '--dry-run', '--node', process.execPath]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('[dry-run]');
    expect(existsSync(manifest)).toBe(false);
    expect(existsSync(share)).toBe(false);
    expect(existsSync(vault)).toBe(false);
  });

  it('installation : hôte copié, manifest autorisant la seule extension, config 600, vault initialisé sans remote, LaunchAgent', () => {
    const r = sh('install-macos.sh', ['--prefix', home, '--vault', vault, '--with-worker', '--no-launchctl', '--node', process.execPath]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const m = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>;
    expect(m).toMatchObject({ name: 'work_trace_host', type: 'stdio', path: join(share, 'host/bin/work-trace-host'), allowed_extensions: ['garder-et-fermer@work-trace.local'] });
    expect(readFileSync(join(share, 'host/bin/node-path'), 'utf8').trim()).toBe(process.execPath);
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ version: 1, vaultPath: vault });
    expect(statSync(config).mode & 0o777).toBe(0o600);
    expect(git(['remote'])).toBe('');
    expect(existsSync(join(vault, 'rules/chat-closing-prompt.md'))).toBe(true);
    expect(existsSync(join(vault, 'rules/editorial-policy.md'))).toBe(true);
    const plist = readFileSync(agent, 'utf8');
    expect(plist).toContain(join(share, 'worker/cli.js'));
    expect(plist).toContain('process-pending');
  });

  it('l’hôte installé répond au ping via le wrapper (comme Firefox)', () => {
    const out = execFileSync(join(share, 'host/bin/work-trace-host'), ['/fake/manifest', 'garder-et-fermer@work-trace.local'], {
      input: frame({ protocolVersion: 2, requestId: '11111111-2222-4333-8444-555555555555', operation: 'ping' }),
      env: env(),
    });
    const response = JSON.parse(out.subarray(4, 4 + out.readUInt32LE(0)).toString('utf8')) as Record<string, unknown>;
    expect(response).toMatchObject({ status: 'pong', repoStatus: 'ready' });
  });

  it('mise à jour sur vault peuplé (T125) : notes et config intactes, aucun nouveau commit', () => {
    writeFileSync(join(vault, 'pages', 'note-existante.md'), '# Note de l’utilisateur\n');
    git(['add', 'pages/note-existante.md']);
    git(['commit', '-qm', 'note utilisateur']);
    writeFileSync(config, JSON.stringify({ version: 1, vaultPath: vault, lockStaleMs: 60000 }), { mode: 0o600 });
    const head = git(['rev-parse', 'HEAD']);
    const r = sh('install-macos.sh', ['--prefix', home, '--vault', vault, '--no-launchctl', '--node', process.execPath]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('configuration existante conservée');
    expect(git(['rev-parse', 'HEAD'])).toBe(head);
    expect(readFileSync(join(vault, 'pages', 'note-existante.md'), 'utf8')).toBe('# Note de l’utilisateur\n');
    expect(JSON.parse(readFileSync(config, 'utf8'))).toMatchObject({ lockStaleMs: 60000 });
  });

  it('désinstallation : hôte, manifest, LaunchAgent retirés ; vault et config conservés', () => {
    const head = git(['rev-parse', 'HEAD']);
    const r = sh('uninstall-macos.sh', ['--prefix', home, '--no-launchctl']);
    expect(r.status).toBe(0);
    expect(existsSync(manifest)).toBe(false);
    expect(existsSync(agent)).toBe(false);
    expect(existsSync(share)).toBe(false);
    expect(existsSync(config)).toBe(true);
    expect(git(['rev-parse', 'HEAD'])).toBe(head);
    expect(existsSync(join(vault, 'pages', 'note-existante.md'))).toBe(true);
    const purge = sh('uninstall-macos.sh', ['--prefix', home, '--no-launchctl', '--purge-config']);
    expect(purge.status).toBe(0);
    expect(existsSync(config)).toBe(false);
    expect(existsSync(join(vault, '.git'))).toBe(true);
  });

  it('options invalides refusées', () => {
    expect(sh('install-macos.sh', ['--prefix', 'relatif']).status).toBe(64);
    expect(sh('install-macos.sh', ['--vault', 'relatif', '--node', process.execPath, '--prefix', home]).status).toBe(64);
    expect(sh('uninstall-macos.sh', ['--bogus']).status).toBe(64);
  });
});
