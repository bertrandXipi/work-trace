/**
 * Page d'options : liaison DOM de options-model.ts. Tout texte venant de
 * l'hôte est inséré via `textContent` (jamais d'HTML).
 */
import { ERROR_CATALOG, closingPrompt, type ErrorCode } from '@work-trace/shared';
import { LAST_OUTCOMES_STORAGE_KEY, type OutcomeRecord } from '../background/capture-and-close.js';
import { getBrowserApi } from '../background/browser-api.js';
import { diagnoseHost, loadOptions, saveOptions, summarizeMetrics, type OptionsForm } from './options-model.js';

const api = getBrowserApi();

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`élément absent : ${id}`);
  return node as T;
}

function setStatus(message: string, kind: 'ok' | 'error' | 'info'): void {
  const status = el<HTMLParagraphElement>('status');
  status.textContent = message;
  status.dataset['kind'] = kind;
}

function definitionList(rows: readonly [string, string][]): HTMLDListElement {
  const dl = document.createElement('dl');
  for (const [k, v] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  }
  return dl;
}

async function render(): Promise<void> {
  const state = await loadOptions(api.storage.local);
  el<HTMLTextAreaElement>('exclusions').value = state.exclusionsJson;
  el<HTMLInputElement>('chatTimeout').value = String(state.chatTimeoutSec);
  el<HTMLInputElement>('chatStability').value = String(state.chatStabilityMs);
  el<HTMLSelectElement>('partialPolicy').value = state.partialPolicy;
  el<HTMLInputElement>('nativeAttempts').value = String(state.nativeAttempts);
  el<HTMLInputElement>('nativeTimeout').value = String(state.nativeTimeoutSec);
  el<HTMLTextAreaElement>('closingPrompt').value = closingPrompt().text;

  const tbody = el<HTMLTableSectionElement>('adapters');
  tbody.replaceChildren();
  for (const adapter of state.adapters) {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.textContent = adapter.id;
    const status = document.createElement('td');
    status.textContent = adapter.validated ? 'validé' : 'non validé sur l’interface réelle';
    const cell = document.createElement('td');
    const select = document.createElement('select');
    select.dataset['adapter'] = adapter.id;
    select.setAttribute('aria-label', `Activation de ${adapter.id}`);
    for (const [value, label] of [
      ['auto', adapter.validated ? 'Actif (validé)' : 'Inactif (non validé)'],
      ['enabled', 'Activer explicitement'],
      ['disabled', 'Désactiver'],
    ] as const) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = adapter.override;
    cell.append(select);
    tr.append(name, status, cell);
    tbody.append(tr);
  }

  const metrics = await summarizeMetrics(api.storage.local);
  el('metrics').textContent =
    metrics.count === 0
      ? 'Aucune mesure de chat enregistrée.'
      : `Mesures chat : ${metrics.okCount}/${metrics.count} réussies, durée médiane ${metrics.medianTotalMs === null ? '—' : `${Math.round(metrics.medianTotalMs / 1000)} s`}${metrics.topErrors.length > 0 ? ` ; échecs : ${metrics.topErrors.map((e) => `${e.code} ×${e.count}`).join(', ')}` : ''}.`;
}

function readForm(): OptionsForm {
  const overrides: Record<string, 'auto' | 'enabled' | 'disabled'> = {};
  for (const select of document.querySelectorAll<HTMLSelectElement>('select[data-adapter]')) overrides[select.dataset['adapter'] as string] = select.value as 'auto' | 'enabled' | 'disabled';
  return {
    exclusionsJson: el<HTMLTextAreaElement>('exclusions').value,
    adapterOverrides: overrides,
    chatTimeoutSec: Number(el<HTMLInputElement>('chatTimeout').value),
    chatStabilityMs: Number(el<HTMLInputElement>('chatStability').value),
    partialPolicy: el<HTMLSelectElement>('partialPolicy').value,
    nativeAttempts: Number(el<HTMLInputElement>('nativeAttempts').value),
    nativeTimeoutSec: Number(el<HTMLInputElement>('nativeTimeout').value),
  };
}

el<HTMLFormElement>('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  void saveOptions(api.storage.local, readForm()).then((result) => {
    if (result.ok) setStatus('Réglages enregistrés.', 'ok');
    else setStatus(result.errors.join(' — '), 'error');
  });
});

el<HTMLButtonElement>('copyPrompt').addEventListener('click', () => {
  const area = el<HTMLTextAreaElement>('closingPrompt');
  area.focus();
  area.select();
  void navigator.clipboard.writeText(area.value).then(
    () => setStatus('Prompt copié.', 'ok'),
    () => setStatus('Copie automatique impossible : le texte est sélectionné, utilise Cmd/Ctrl+C.', 'info'),
  );
});

el<HTMLButtonElement>('diagnose').addEventListener('click', () => {
  const out = el('diagnosis');
  out.textContent = 'Interrogation de l’hôte…';
  void diagnoseHost(api).then((result) => {
    if (!result.ok) {
      out.textContent = { host_unavailable: 'Hôte local absent ou non autorisé (voir docs/install.md).', timeout: 'L’hôte ne répond pas.', invalid_response: 'Réponse de l’hôte invalide.', host_error: 'L’hôte a renvoyé une erreur.' }[result.reason];
      el('worker').textContent = '';
      return;
    }
    const d = result.diagnosis;
    const c = d.captureCounts;
    out.replaceChildren(
      definitionList([
        ['Hôte', `${d.hostVersion} (protocole ${d.supportedProtocolVersions.join(', ')})`],
        ['Dépôt', `${d.repoStatus}${d.vaultPath === null ? '' : ` — ${d.vaultPath}`}`],
        ['Branche', d.branch ?? '—'],
        ['Dernier commit work-trace', d.lastCaptureCommit === null ? '—' : `${d.lastCaptureCommit.sha.slice(0, 12)} (${d.lastCaptureCommit.date})`],
        ['Notes', `chats ${c.chats}, pages ${c.pages}, sélections ${c.selections}, dérivées ${c.notes}, idées ${c.ideas}`],
        ['Verrou', d.lockPresent ? 'présent (opération en cours ou verrou orphelin)' : 'libre'],
      ]),
    );
    el('worker').replaceChildren(
      d.worker === null ? document.createTextNode('Worker non configuré (aucun appel LLM additionnel).') : definitionList([['Mode IA', d.worker.aiMode], ['Tâches en attente', String(d.worker.pending)], ['Tokens ce mois', String(d.worker.monthTokens)]]),
    );
  });
});

const OUTCOME_LABELS: Readonly<Record<string, string>> = {
  closed: 'Sauvegardé, onglet fermé',
  saved_not_closed: 'Sauvegardé, onglet resté ouvert',
  already_running: 'Déjà en cours',
  chat_waiting: 'Prompt envoyé, génération…',
};

async function renderOutcomes(): Promise<void> {
  const stored = (await api.storage.local.get(LAST_OUTCOMES_STORAGE_KEY))[LAST_OUTCOMES_STORAGE_KEY];
  const list = (Array.isArray(stored) ? (stored as OutcomeRecord[]) : []).slice().reverse();
  const tbody = el<HTMLTableSectionElement>('outcomes');
  tbody.replaceChildren();
  if (list.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.textContent = 'Aucune opération enregistrée : le raccourci n’atteint pas l’extension (conflit de raccourci ?).';
    tr.append(td);
    tbody.append(tr);
    return;
  }
  for (const o of list) {
    const tr = document.createElement('tr');
    const code = o.code !== null && Object.prototype.hasOwnProperty.call(ERROR_CATALOG, o.code) ? `${o.code} — ${ERROR_CATALOG[o.code as ErrorCode].message}` : (o.code ?? '');
    for (const text of [new Date(o.at).toLocaleTimeString(), o.mode === 'selection' ? 'Sélection' : 'Garder et fermer', o.site ?? '—', `${OUTCOME_LABELS[o.outcome] ?? 'Échec'}${code === '' ? '' : ` : ${code}`}`]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    tbody.append(tr);
  }
}

el<HTMLButtonElement>('refreshOutcomes').addEventListener('click', () => void renderOutcomes());

void render();
void renderOutcomes();
