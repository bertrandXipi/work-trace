/**
 * Exécution de Git : toujours `execFile` avec un tableau d'arguments (jamais de
 * shell), environnement contrôlé (liste blanche), délai et tampon bornés.
 *
 * Les variables qui pourraient rediriger Git ailleurs (`GIT_DIR`,
 * `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`…) ne sont jamais
 * héritées : seules celles posées explicitement par l'hôte sont transmises.
 */
import { execFile } from 'node:child_process';
import { HostError, errnoCode } from './host-error.js';

/** PATH fixe : Firefox lance l'hôte sans le PATH du shell de l'utilisateur. */
export const SAFE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin';
const INHERITED = ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'] as const;
const GIT_TIMEOUT_MS = 30_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;

export interface GitOptions {
  readonly cwd: string;
  /** Variables supplémentaires (ex. `GIT_INDEX_FILE` temporaire). */
  readonly env?: Readonly<Record<string, string>>;
  readonly input?: string | Buffer;
  /** Code de sortie non nul accepté (ex. `rev-parse -q --verify` absent). */
  readonly allowFailure?: boolean;
}

export interface GitResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface GitRunner {
  readonly gitPath: string;
  run(args: readonly string[], options: GitOptions): Promise<GitResult>;
}

export function baseGitEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {
    PATH: SAFE_PATH,
    LANG: 'C',
    LC_ALL: 'C',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '/usr/bin/false',
    GIT_PAGER: 'cat',
    GIT_EDITOR: '/usr/bin/false',
  };
  for (const key of INHERITED) {
    const value = source[key];
    if (value !== undefined && value !== '') env[key] = value;
  }
  return env;
}

export function createGitRunner(gitPath = 'git', sourceEnv: NodeJS.ProcessEnv = process.env): GitRunner {
  const base = baseGitEnv(sourceEnv);
  return {
    gitPath,
    run(args, options) {
      return new Promise<GitResult>((resolve, reject) => {
        const child = execFile(
          gitPath,
          [...args],
          { cwd: options.cwd, env: { ...base, ...options.env }, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER, encoding: 'utf8', windowsHide: true },
          (error, stdout, stderr) => {
            if (error === null) {
              resolve({ stdout, stderr, exitCode: 0 });
              return;
            }
            const errno = errnoCode(error);
            if (errno === 'ENOENT' && typeof (error as { code?: unknown }).code === 'string') {
              reject(new HostError('REPO_INVALID', 'git_missing', { cause: error }));
              return;
            }
            const exitCode = typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : -1;
            if (options.allowFailure === true && exitCode > 0) {
              resolve({ stdout, stderr, exitCode });
              return;
            }
            reject(new HostError('GIT_FAILED', `git ${args[0] ?? ''} a échoué (code ${exitCode})`, { cause: error }));
          },
        );
        if (options.input !== undefined) {
          child.stdin?.on('error', () => undefined);
          child.stdin?.end(options.input);
        } else {
          child.stdin?.end();
        }
      });
    },
  };
}

/** `stdout` sans le retour à la ligne final. */
export function trimOut(result: GitResult): string {
  return result.stdout.replace(/\n+$/, '');
}
