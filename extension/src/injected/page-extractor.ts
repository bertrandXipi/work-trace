/**
 * Extracteur de page web (T088–T091), injecté PONCTUELLEMENT par
 * `scripting.executeScript({ target: { tabId }, files: [...] })` dans le seul
 * onglet déclencheur, après « Garder et fermer » sur une page ordinaire.
 *
 * Lit, au moment du déclenchement uniquement : titre, URL, langue
 * (`<html lang>`), sélection éventuelle et texte principal. Le texte principal
 * est choisi par une heuristique locale (sans dépendance) :
 *   1. `main` / `[role=main]` avec assez de texte ;
 *   2. sinon le plus gros `article` ;
 *   3. sinon le bloc (`div`/`section`) dont les paragraphes directs sont les
 *      plus denses ;
 *   4. sinon `body`.
 * Navigation, bandeaux, pieds de page, compléments, formulaires, éléments
 * cachés ou `aria-hidden` sont exclus. Aucune valeur de champ, aucun cookie,
 * aucun stockage, aucun autre onglet.
 *
 * Taille : au-delà de `LIMITS.maxPageContentBytes`, le contenu est coupé
 * proprement, suivi d'une mention explicite, et `truncated: true` (qualité
 * `partial` ; le background exige alors une décision de l'utilisateur).
 */

import { LIMITS, truncateUtf8, utf8ByteLength } from '@work-trace/shared';
import { newState, normalize, renderToMarkdown } from './dom-markdown.js';
import { PAGE_RESULT_VERSION, type PageExtraction } from './page-protocol.js';
import { extractSelection, type SelectionWindow } from './selection-extractor.js';

export { PAGE_RESULT_VERSION, type PageExtraction };

export interface PageWindow extends SelectionWindow {
  readonly document: Document;
}

export const TRUNCATION_NOTICE = '> [Capture tronquée : limite de taille atteinte, la suite de la page n’a pas été enregistrée.]';
const MIN_MAIN_TEXT = 200;
const MAX_SCORED_BLOCKS = 3000;
const LANG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/;

/** Copie d'une NodeList par index (l'itérateur peut être refusé par Xray dans un script d'extension). */
function listOf(list: { readonly length: number; item(index: number): Element | null }): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < list.length; i++) {
    const el = list.item(i);
    if (el !== null) out.push(el);
  }
  return out;
}

function textLength(el: Element): number {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim().length;
}

/** Longueur du texte des paragraphes directs d'un bloc (densité de contenu). */
function paragraphScore(el: Element): number {
  let score = 0;
  for (let child = el.firstElementChild; child !== null; child = child.nextElementSibling) {
    const tag = child.localName.toLowerCase();
    if (tag === 'p' || tag === 'pre' || tag === 'ul' || tag === 'ol' || tag === 'table' || tag === 'blockquote' || /^h[1-6]$/.test(tag)) score += textLength(child);
  }
  return score;
}

export function findMainRoot(doc: Document): { readonly root: Element; readonly keepHeader: boolean } {
  const body = doc.body ?? doc.documentElement;
  const mains = listOf(doc.querySelectorAll('main, [role="main"]')).filter((el) => textLength(el) >= MIN_MAIN_TEXT);
  if (mains.length > 0) return { root: mains.reduce((a, b) => (textLength(b) > textLength(a) ? b : a)), keepHeader: true };
  const articles = listOf(doc.querySelectorAll('article')).filter((el) => textLength(el) >= MIN_MAIN_TEXT);
  if (articles.length > 0) return { root: articles.reduce((a, b) => (textLength(b) > textLength(a) ? b : a)), keepHeader: true };
  let best: Element | null = null;
  let bestScore = 0;
  const blocks = doc.querySelectorAll('div, section');
  for (let i = 0; i < blocks.length && i < MAX_SCORED_BLOCKS; i++) {
    const el = blocks[i] as Element;
    const score = paragraphScore(el);
    if (score > bestScore) {
      best = el;
      bestScore = score;
    }
  }
  if (best !== null && bestScore >= MIN_MAIN_TEXT) return { root: best, keepHeader: true };
  return { root: body, keepHeader: false };
}

function pageLang(doc: Document): string | null {
  const lang = (doc.documentElement.getAttribute('lang') ?? '').trim();
  return LANG.test(lang) ? lang : null;
}

export function extractPage(win: PageWindow, maxBytes: number = LIMITS.maxPageContentBytes): PageExtraction {
  const url = win.location.href;
  const doc = win.document;
  const title = (doc.title ?? '').replace(/\s+/g, ' ').trim();

  const selection = extractSelection(win);
  const selectionMd = selection.status === 'ok' ? `## Passage sélectionné\n\n${selection.markdown}\n\n---\n\n` : '';

  const { root, keepHeader } = findMainRoot(doc);
  const state = newState();
  const budgetChars = Math.max(0, maxBytes - utf8ByteLength(selectionMd));
  const rendered = normalize(renderToMarkdown(root, { mode: 'page', maxChars: budgetChars, overflow: 'stop', keepHeader }, state));

  let markdown = normalize(selectionMd + rendered);
  if (markdown === '') return { v: PAGE_RESULT_VERSION, status: 'empty', url };

  let truncated = state.overflowed;
  const reserve = utf8ByteLength(`\n\n${TRUNCATION_NOTICE}`);
  if (truncated || utf8ByteLength(markdown) > maxBytes) {
    const cut = truncateUtf8(markdown, Math.max(0, maxBytes - reserve));
    markdown = `${closeOpenFence(cut.text.trimEnd())}\n\n${TRUNCATION_NOTICE}`;
    truncated = true;
  }
  return { v: PAGE_RESULT_VERSION, status: 'ok', url, title, lang: pageLang(doc), markdown, truncated, hadSelection: selectionMd !== '' };
}

/** Si la coupure tombe dans un bloc de code, le referme (Markdown resté valide). */
export function closeOpenFence(text: string): string {
  let open: string | null = null;
  for (const line of text.split('\n')) {
    const m = /^(`{3,})/.exec(line.trim());
    if (m === null) continue;
    if (open === null) open = m[1] as string;
    else if (line.trim() === open) open = null;
  }
  return open === null ? text : `${text}\n${open}`;
}
