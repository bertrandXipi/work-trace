/**
 * Verrou par onglet (T053).
 *
 * Une seule opération à la fois par `tabId`. Le verrou est pris de façon
 * SYNCHRONE au tout début de `captureAndClose`, avant le moindre `await`,
 * pour que deux appuis rapprochés ne puissent pas passer tous les deux.
 * Un second appui pendant une opération ne relance rien : il reçoit la phase
 * courante (l'UI affiche « déjà en cours »).
 *
 * Le verrou vit en mémoire du background : si l'event page est arrêtée,
 * l'opération en cours meurt avec lui et le verrou disparaît. La reprise
 * passe alors par l'état minimal persistant de `pending.ts` (mêmes IDs).
 */

export type OperationPhase = 'checking' | 'capturing' | 'saving' | 'retrying' | 'closing';

export type CaptureMode = 'main' | 'selection';

export interface OperationInfo {
  readonly tabId: number;
  readonly mode: CaptureMode;
  readonly startedAt: number;
  phase: OperationPhase;
}

export interface Lease {
  readonly info: OperationInfo;
  setPhase(phase: OperationPhase): void;
  release(): void;
}

export class OperationRegistry {
  readonly #running = new Map<number, OperationInfo>();

  /** Prend le verrou de l'onglet ; `null` s'il est déjà tenu. */
  tryAcquire(tabId: number, mode: CaptureMode, now: number = Date.now()): Lease | null {
    if (this.#running.has(tabId)) return null;
    const info: OperationInfo = { tabId, mode, startedAt: now, phase: 'checking' };
    this.#running.set(tabId, info);
    let released = false;
    return {
      info,
      setPhase: (phase) => {
        if (!released) info.phase = phase;
      },
      release: () => {
        if (released) return;
        released = true;
        if (this.#running.get(tabId) === info) this.#running.delete(tabId);
      },
    };
  }

  current(tabId: number): Readonly<OperationInfo> | undefined {
    return this.#running.get(tabId);
  }

  get size(): number {
    return this.#running.size;
  }
}
