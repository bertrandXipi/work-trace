/**
 * Point d'entrée de `work_trace_host`.
 *
 * Mode Native Messaging (défaut ; Firefox passe le chemin du manifest et l'ID
 * de l'extension en arguments) : lit des messages framés sur stdin, les traite
 * UN PAR UN, écrit les réponses framées sur stdout, se termine à la fin de
 * stdin. stdout est EXCLUSIVEMENT réservé au protocole : `console.log` est
 * redirigé vers stderr par sécurité, les journaux vont sur stderr.
 *
 * Commandes explicites (terminal) :
 *   work-trace-host init-vault <chemin-absolu>
 *   work-trace-host install-manifest [--manifest-dir <dossier>] [--node <node-absolu>]
 *   work-trace-host --version
 */
import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { loadHostConfig } from './config.js';
import { encodeMessage, MessageReader, type FrameEvent } from './framing.js';
import { createGitRunner } from './git.js';
import { handleMessage, type HandlerDeps } from './handler.js';
import { isHostError } from './host-error.js';
import { stderrLogger } from './log.js';
import { defaultManifestDir, installManifest } from './install.js';
import { errorResponse } from './responses.js';
import { initVault } from './vault.js';
import { HOST_VERSION } from './version.js';

function send(output: Writable, response: unknown, deps: HandlerDeps): void {
  try {
    output.write(encodeMessage(response));
  } catch (error) {
    deps.logger?.error('write_failed', { name: error instanceof Error ? error.name : 'unknown' });
  }
}

/** Boucle Native Messaging ; résout quand l'entrée est terminée et tout est répondu. */
export function runNativeHost(input: Readable, output: Writable, deps: HandlerDeps = {}): Promise<void> {
  const reader = new MessageReader();
  let queue: Promise<void> = Promise.resolve();
  output.on('error', () => undefined);

  return new Promise<void>((resolveRun) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      void queue.then(() => resolveRun());
    };
    const dispatch = (events: readonly FrameEvent[]) => {
      for (const event of events) {
        if (event.type === 'message') {
          queue = queue.then(async () => send(output, await handleMessage(event.json, deps), deps));
        } else {
          deps.logger?.warn('framing_error', { reason: event.reason });
          queue = queue.then(() => send(output, errorResponse(null, null, 'INVALID_REQUEST', `framing:${event.reason}`), deps));
          input.removeAllListeners('data');
          input.pause();
          finish();
        }
      }
    };
    input.on('data', (chunk: Buffer | string) => dispatch(reader.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)));
    input.on('end', () => {
      dispatch(reader.end());
      finish();
    });
    input.on('error', () => finish());
  });
}

function option(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function gitForCli() {
  try {
    return createGitRunner((await loadHostConfig()).gitPath);
  } catch {
    return createGitRunner();
  }
}

async function cli(args: readonly string[]): Promise<number> {
  const [command, ...rest] = args;
  if (command === '--version') {
    process.stdout.write(`${HOST_VERSION}\n`);
    return 0;
  }
  if (command === 'init-vault') {
    const target = rest[0];
    if (target === undefined || !target.startsWith('/')) {
      process.stderr.write('usage : work-trace-host init-vault <chemin-absolu>\n');
      return 64;
    }
    const result = await initVault(await gitForCli(), resolve(target));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  if (command === 'install-manifest') {
    const here = dirname(realpathSync(fileURLToPath(import.meta.url)));
    const binDir = join(here, '..', 'bin');
    const result = await installManifest({
      manifestDir: resolve(option(rest, '--manifest-dir') ?? defaultManifestDir()),
      wrapperPath: join(binDir, 'work-trace-host'),
      nodePath: resolve(option(rest, '--node') ?? process.execPath),
      nodePathFile: join(binDir, 'node-path'),
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  process.stderr.write(`commande inconnue : ${command ?? ''}\n`);
  return 64;
}

const CLI_COMMANDS = new Set(['--version', 'init-vault', 'install-manifest']);

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] !== undefined && CLI_COMMANDS.has(args[0])) {
    try {
      process.exitCode = await cli(args);
    } catch (error) {
      process.stderr.write(`échec : ${isHostError(error) ? `${error.code} ${error.reason}` : error instanceof Error ? error.message : 'erreur'}\n`);
      process.exitCode = 1;
    }
    return;
  }
  // Mode Native Messaging : rien d'autre que le protocole sur stdout.
  console.log = console.error;
  console.info = console.error;
  await runNativeHost(process.stdin, process.stdout, { logger: stderrLogger });
}

const invokedDirectly = process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invokedDirectly) await main();
