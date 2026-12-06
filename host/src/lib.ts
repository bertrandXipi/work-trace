/**
 * API interne de l'hôte réutilisée par le worker facultatif (commit isolé,
 * écriture atomique, verrou, scanner de secrets, configuration). Aucun
 * comportement nouveau : mêmes garanties que le chemin `saveCapture`.
 */
export { loadHostConfig, type HostConfig } from './config.js';
export { createGitRunner, trimOut, type GitRunner } from './git.js';
export { HostError, isHostError } from './host-error.js';
export { commitFiles, type CommitEntry, type CommitResult } from './repo/commit.js';
export { writeFileAtomic } from './repo/atomic-write.js';
export { acquireLock } from './repo/lock.js';
export { prepareCapturePath, type CapturePath } from './repo/paths.js';
export { preflight, type RepoInfo } from './repo/preflight.js';
export { scanFields, scanText, describeFindings } from './secrets.js';
export { yamlQuote } from './render.js';
export { sha256Hex } from './hash.js';
