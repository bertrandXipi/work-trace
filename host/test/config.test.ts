import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOST_CONFIG_ENV, loadHostConfig } from '../src/config.js';
import { HostError } from '../src/host-error.js';
import { cleanupTemps, tempDir } from './helpers.js';

afterEach(cleanupTemps);

function envWith(configPath?: string) {
  const home = tempDir('wt-home-');
  return { home, environment: { env: configPath === undefined ? {} : { [HOST_CONFIG_ENV]: configPath }, homeDir: home } };
}

async function expectConfigInvalid(promise: Promise<unknown>): Promise<HostError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HostError);
  expect((error as HostError).code).toBe('CONFIG_INVALID');
  return error as HostError;
}

describe('config hôte', () => {
  it('sans fichier : vault ~/work-memory par défaut (non créé), aucune exclusion', async () => {
    const { home, environment } = envWith();
    const config = await loadHostConfig(environment);
    expect(config).toMatchObject({ vaultPath: join(home, 'work-memory'), expectedBranch: null, source: null, gitPath: 'git' });
    expect(config.exclusions.domains).toEqual([]);
  });

  it('lit ~/.config/work-trace/host.json et la politique d’exclusion référencée', async () => {
    const { home, environment } = envWith();
    mkdirSync(join(home, '.config/work-trace'), { recursive: true });
    writeFileSync(join(home, '.config/work-trace/exclusions.json'), JSON.stringify({ version: 1, domains: ['bank.example'] }));
    writeFileSync(
      join(home, '.config/work-trace/host.json'),
      JSON.stringify({ version: 1, vaultPath: '~/notes/vault', expectedBranch: 'main', exclusionsPath: '~/.config/work-trace/exclusions.json', lockStaleMs: 60000 }),
    );
    const config = await loadHostConfig(environment);
    expect(config).toMatchObject({ vaultPath: join(home, 'notes/vault'), expectedBranch: 'main', lockStaleMs: 60000 });
    expect(config.exclusions.domains).toEqual(['bank.example']);
  });

  it('WORK_TRACE_HOST_CONFIG surcharge ; fichier explicite absent → CONFIG_INVALID', async () => {
    const dir = tempDir();
    const path = join(dir, 'host.json');
    writeFileSync(path, JSON.stringify({ version: 1, vaultPath: join(dir, 'v') }));
    expect((await loadHostConfig(envWith(path).environment)).vaultPath).toBe(join(dir, 'v'));
    await expectConfigInvalid(loadHostConfig(envWith(join(dir, 'absent.json')).environment));
  });

  it.each([
    [{ version: 1, remote: 'origin' }],
    [{ version: 1, push: true }],
    [{ version: 2 }],
    [{ version: 1, vaultPath: 'relatif/vault' }],
    [{ version: 1, vaultPath: '/tmp/../etc' }],
    [{ version: 1, expectedBranch: '--force' }],
    [{ version: 1, expectedBranch: 'a..b' }],
    [{ version: 1, lockStaleMs: 5 }],
    [[1, 2]],
  ])('refuse %j (fail-closed)', async (content) => {
    const path = join(tempDir(), 'host.json');
    writeFileSync(path, JSON.stringify(content));
    await expectConfigInvalid(loadHostConfig(envWith(path).environment));
  });

  it('JSON invalide ou politique d’exclusion invalide/absente → CONFIG_INVALID', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'bad.json'), '{');
    await expectConfigInvalid(loadHostConfig(envWith(join(dir, 'bad.json')).environment));
    writeFileSync(join(dir, 'ex.json'), JSON.stringify({ version: 1, domains: ['not a domain/'] }));
    writeFileSync(join(dir, 'host.json'), JSON.stringify({ version: 1, exclusionsPath: join(dir, 'ex.json') }));
    await expectConfigInvalid(loadHostConfig(envWith(join(dir, 'host.json')).environment));
    writeFileSync(join(dir, 'host2.json'), JSON.stringify({ version: 1, exclusionsPath: join(dir, 'nope.json') }));
    await expectConfigInvalid(loadHostConfig(envWith(join(dir, 'host2.json')).environment));
  });
});
