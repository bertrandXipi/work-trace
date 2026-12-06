/**
 * Traitement d'un message JSON décodé → réponse du protocole v2. Ne lève
 * jamais : toute exception devient une réponse `error` (INTERNAL), et chaque
 * réponse est revalidée par le validateur partagé avant envoi.
 */
import { PROTOCOL_VERSION, validateHostResponse, type HostResponse, type PongResponse, type RepoStatus } from '@work-trace/shared';
import { loadHostConfig, type HostConfig } from './config.js';
import { createGitRunner, type GitRunner } from './git.js';
import { isHostError } from './host-error.js';
import { silentLogger, type Logger } from './log.js';
import { preflight, repoStatusFromError } from './repo/preflight.js';
import { errorResponse } from './responses.js';
import { saveCapture, type SaveHooks } from './save.js';
import { checkRequestJson } from './validate.js';
import { buildDiagnosis, readWorkerInfo, type WorkerInfo } from './diagnose.js';
import { HOST_VERSION } from './version.js';

export interface HandlerDeps {
  readonly loadConfig?: () => Promise<HostConfig>;
  readonly gitFor?: (config: HostConfig) => GitRunner;
  readonly logger?: Logger;
  /** Lecture de l'état du worker (tests) ; par défaut fichiers de config/état hors dépôt. */
  readonly workerInfo?: () => Promise<WorkerInfo>;
  readonly hooks?: SaveHooks;
  readonly now?: () => Date;
}

async function repoStatus(config: HostConfig, git: GitRunner): Promise<RepoStatus> {
  try {
    const repo = await preflight(git, config.vaultPath, { expectedBranch: config.expectedBranch });
    return repo.head === null ? 'empty' : 'ready';
  } catch (error) {
    return repoStatusFromError(error);
  }
}

function finalize(response: HostResponse, logger: Logger): HostResponse {
  const check = validateHostResponse(response);
  if (check.ok) return response;
  logger.error('invalid_response_suppressed', { status: response.status, errors: check.errors.length });
  return errorResponse(response.requestId, null, 'INTERNAL', 'réponse invalide');
}

export async function handleMessage(json: string, deps: HandlerDeps = {}): Promise<HostResponse> {
  const logger = deps.logger ?? silentLogger;
  const now = deps.now ?? (() => new Date());
  const check = checkRequestJson(json, now());
  if (!check.ok) {
    logger.warn('request_rejected', { code: check.code, errors: check.errors.length });
    return finalize(errorResponse(check.requestId, check.captureId, check.code, check.errors.slice(0, 3).join(' ; ')), logger);
  }
  const { request } = check;
  const captureId = request.operation === 'saveCapture' ? request.capture.id : null;
  try {
    let config: HostConfig | null = null;
    let configError: unknown = null;
    try {
      config = await (deps.loadConfig ?? (() => loadHostConfig()))();
    } catch (error) {
      configError = error;
    }

    if (request.operation === 'ping') {
      const status: RepoStatus = config === null ? 'config_invalid' : await repoStatus(config, (deps.gitFor ?? ((c) => createGitRunner(c.gitPath)))(config));
      const pong: PongResponse = { protocolVersion: PROTOCOL_VERSION, requestId: request.requestId, status: 'pong', hostVersion: HOST_VERSION, supportedProtocolVersions: [PROTOCOL_VERSION], repoStatus: status };
      return finalize(pong, logger);
    }

    if (request.operation === 'diagnose') {
      const git = config === null ? null : (deps.gitFor ?? ((c) => createGitRunner(c.gitPath)))(config);
      return finalize(await buildDiagnosis(request.requestId, config, git, await (deps.workerInfo ?? (() => readWorkerInfo()))()), logger);
    }

    if (config === null) {
      const reason = isHostError(configError) ? configError.reason : 'configuration';
      logger.error('config_invalid', { captureId });
      return finalize(errorResponse(request.requestId, captureId, 'CONFIG_INVALID', reason), logger);
    }
    const git = (deps.gitFor ?? ((c) => createGitRunner(c.gitPath)))(config);
    const ctx = { git, config, logger, ...(deps.hooks === undefined ? {} : { hooks: deps.hooks }), now };
    return finalize(await saveCapture(request, check.sanitizedUrl as string, ctx), logger);
  } catch (error) {
    logger.error('internal_error', { captureId, code: isHostError(error) ? error.code : 'unexpected', name: error instanceof Error ? error.name : 'unknown' });
    return finalize(errorResponse(request.requestId, captureId, 'INTERNAL'), logger);
  }
}
