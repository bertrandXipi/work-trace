/**
 * Attente d'une condition sur le DOM : MutationObserver sur un conteneur +
 * contrôle périodique (stabilité, navigation) + timeout global + annulation.
 * Observer, intervalle et timeout sont TOUJOURS nettoyés, quel que soit le
 * chemin de sortie (succès, erreur, timeout, annulation). Un compteur de
 * ressources actives permet aux tests de prouver l'absence de fuite.
 */

let active = 0;

/** Nombre d'attentes en cours (observer + timers non nettoyés). */
export function activeWaits(): number {
  return active;
}

export type Check<T> = { readonly done: true; readonly value: T } | { readonly done: false };

export interface WaitSpec<T> {
  readonly root: Node;
  readonly timeoutMs: number;
  readonly pollMs: number;
  readonly signal: AbortSignal;
  /** Évaluée à chaque mutation et à chaque tick ; peut conclure en succès ou en erreur. */
  readonly check: () => Check<T>;
  readonly onTimeout: () => T;
  readonly onAbort: () => T;
}

export function waitFor<T>(spec: WaitSpec<T>): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    active++;
    const win = (spec.root.ownerDocument ?? (spec.root as Document)).defaultView ?? globalThis;
    const Observer = (win as unknown as { MutationObserver: typeof MutationObserver }).MutationObserver;
    const observer = new Observer(() => evaluate());
    const interval = setInterval(() => evaluate(), spec.pollMs);
    const timeout = setTimeout(() => finish(spec.onTimeout()), spec.timeoutMs);
    const abort = () => finish(spec.onAbort());

    function finish(value: T): void {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearInterval(interval);
      clearTimeout(timeout);
      spec.signal.removeEventListener('abort', abort);
      active--;
      resolve(value);
    }

    function evaluate(): void {
      if (settled) return;
      let result: Check<T>;
      try {
        result = spec.check();
      } catch {
        return;
      }
      if (result.done) finish(result.value);
    }

    if (spec.signal.aborted) {
      abort();
      return;
    }
    spec.signal.addEventListener('abort', abort);
    observer.observe(spec.root, { childList: true, subtree: true, characterData: true, attributes: true });
    evaluate();
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
