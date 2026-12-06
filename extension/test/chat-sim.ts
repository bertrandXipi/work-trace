/**
 * Simulateur d'un service de chat sur les fixtures claude.ai (happy-dom) :
 * au clic sur « Envoyer », affiche le message utilisateur, montre le bouton
 * stop, puis « génère » la réponse par mutations successives (streaming),
 * enfin marque la fin de génération. Scénarios configurables.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';

export const THREAD_UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';
export const THREAD_URL = `https://claude.ai/chat/${THREAD_UUID}`;
const FIXTURES = join(__dirname, '..', '..', 'tests', 'fixtures', 'claude-ai');

export const VALID_REPLY_HTML = [
  '<p>CAPTURE_ARCHIVE_V1</p>',
  '<h1>Script de test fictif</h1>',
  '<h2>Objectif</h2><p>Écrire un script de test pour un projet de démonstration fictif.</p>',
  '<h2>Ce qui a réellement été fait ou testé</h2><ul><li>Rapporté par l’utilisateur : <code>npm test</code> lancé localement.</li></ul>',
  '<h2>Résultats et éléments réutilisables</h2><pre><code class="language-sh">npm ci\nnpm test</code></pre><p>Voir <a href="https://docs.example.org/ci">la doc CI</a>.</p>',
  '<h2>Décisions prises et raisons</h2><p>Ajout de <code>npm ci</code> pour des installations reproductibles.</p>',
  '<h2>Incertitudes et éléments non faits</h2><p>La CI n’a pas été exécutée dans ce fil.</p>',
  '<h2>Prochaine action</h2><p>Configurer le pipeline CI.</p>',
].join('');

export interface SimOptions {
  /** HTML de la réponse (défaut : note de clôture valide). */
  readonly replyHtml?: string;
  readonly chunks?: number;
  readonly chunkDelayMs?: number;
  /** Délai avant l'apparition du message utilisateur. */
  readonly userEchoDelayMs?: number;
  /** Le clic ne fait rien (envoi ignoré par le site). */
  readonly ignoreClick?: boolean;
  /** Le champ est vidé mais aucun message n'apparaît (état incertain). */
  readonly swallowMessage?: boolean;
  /** La génération ne se termine jamais. */
  readonly neverFinish?: boolean;
  /** L'utilisateur presse « stop » après N morceaux. */
  readonly stopAfterChunks?: number;
  /** Texte affiché dans le message utilisateur à la place du texte saisi. */
  readonly echoOverride?: string;
}

export interface ChatSim {
  readonly win: Window;
  readonly clicks: number;
  readonly userMessagesAdded: number;
  close(): Promise<void>;
  setUrl(url: string): void;
}

export function loadFixture(name: string, url = THREAD_URL): Window {
  const win = new Window({ url });
  win.document.write(readFileSync(join(FIXTURES, name), 'utf8'));
  return win;
}

/** Insère un ancien échange « prompt de clôture → résumé » (ancienne capture) dans le fil. */
export function addOldClosingExchange(win: Window, prompt: string): void {
  const doc = win.document;
  const list = doc.querySelector('.messages');
  if (list === null) throw new Error('messages');
  const user = doc.createElement('div');
  user.setAttribute('data-testid', 'user-message');
  for (const line of prompt.split('\n')) {
    const p = doc.createElement('p');
    p.textContent = line;
    user.appendChild(p);
  }
  const reply = doc.createElement('div');
  reply.setAttribute('data-is-streaming', 'false');
  reply.innerHTML = `<div class="font-claude-message">${VALID_REPLY_HTML.replace('Script de test fictif', 'ANCIEN résumé')}</div>`;
  list.appendChild(user);
  list.appendChild(reply);
}

export function addMessages(win: Window, count: number): void {
  const doc = win.document;
  const list = doc.querySelector('.messages');
  if (list === null) throw new Error('messages');
  for (let i = 0; i < count; i++) {
    const u = doc.createElement('div');
    u.setAttribute('data-testid', 'user-message');
    u.innerHTML = `<p>Question fictive ${i}</p>`;
    const a = doc.createElement('div');
    a.setAttribute('data-is-streaming', 'false');
    a.innerHTML = `<div class="font-claude-message"><p>Réponse fictive ${i}</p></div>`;
    list.append(u, a);
  }
}

export function simulateChat(win: Window, options: SimOptions = {}): ChatSim {
  const doc = win.document as unknown as Document;
  const composer = (doc.querySelector('div.ProseMirror') ?? doc.querySelector('[contenteditable]')) as unknown as HTMLElement | null;
  if (composer === null) return { win, clicks: 0, userMessagesAdded: 0, setUrl: (url) => win.happyDOM.setURL(url), close: () => win.happyDOM.close() };
  const fieldset = doc.querySelector('fieldset') as unknown as HTMLElement;
  const list = doc.querySelector('.messages') as unknown as HTMLElement;
  let clicks = 0;
  let userMessagesAdded = 0;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms));

  let send = doc.querySelector('button[aria-label="Send message"]') as unknown as HTMLButtonElement | null;
  if (send === null) {
    send = doc.createElement('button') as unknown as HTMLButtonElement;
    send.setAttribute('aria-label', 'Send message');
    send.setAttribute('disabled', '');
  }
  const sendButton = send;
  if (!sendButton.isConnected && doc.querySelector('button[aria-label="Stop response"]') === null) fieldset.appendChild(sendButton as unknown as Node);

  composer.addEventListener('input', () => {
    if ((composer.textContent ?? '').trim() !== '') sendButton.removeAttribute('disabled');
    else sendButton.setAttribute('disabled', '');
  });

  sendButton.addEventListener('click', () => {
    clicks++;
    if (options.ignoreClick === true) return;
    const lines = [...composer.querySelectorAll('p')].map((p) => p.textContent ?? '');
    const typed = lines.length > 0 ? lines.join('\n') : (composer.textContent ?? '');
    composer.innerHTML = '<p><br></p>';
    sendButton.setAttribute('disabled', '');
    if (options.swallowMessage === true) return;
    later(() => {
      const user = doc.createElement('div');
      user.setAttribute('data-testid', 'user-message');
      for (const line of (options.echoOverride ?? typed).split('\n')) {
        const p = doc.createElement('p');
        p.textContent = line;
        user.appendChild(p);
      }
      list.appendChild(user);
      userMessagesAdded++;
      const stop = doc.createElement('button');
      stop.setAttribute('aria-label', 'Stop response');
      sendButton.replaceWith(stop);
      const reply = doc.createElement('div');
      reply.setAttribute('data-is-streaming', 'true');
      const content = doc.createElement('div');
      content.className = 'font-claude-message';
      reply.appendChild(content);
      list.appendChild(reply);
      const html = options.replyHtml ?? VALID_REPLY_HTML;
      const chunks = options.chunks ?? 4;
      const delay = options.chunkDelayMs ?? 15;
      const finish = () => {
        reply.setAttribute('data-is-streaming', 'false');
        stop.replaceWith(sendButton as unknown as Node);
      };
      for (let i = 1; i <= chunks; i++) {
        later(() => {
          if (reply.getAttribute('data-is-streaming') !== 'true') return;
          content.innerHTML = html.slice(0, Math.ceil((html.length * i) / chunks));
          if (options.stopAfterChunks === i) finish();
          else if (i === chunks && options.neverFinish !== true) finish();
        }, delay * i);
      }
    }, options.userEchoDelayMs ?? 10);
  });

  return {
    win,
    get clicks() {
      return clicks;
    },
    get userMessagesAdded() {
      return userMessagesAdded;
    },
    setUrl(url: string) {
      win.happyDOM.setURL(url);
    },
    async close() {
      for (const t of timers) clearTimeout(t);
      await win.happyDOM.close();
    },
  };
}
