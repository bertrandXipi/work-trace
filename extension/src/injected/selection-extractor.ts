/**
 * Extracteur de sélection (T054–T055), injecté PONCTUELLEMENT par
 * `scripting.executeScript({ target: { tabId }, files: [...] })` dans le seul
 * onglet déclencheur, après la commande « Capturer la sélection et fermer ».
 *
 * - Lit uniquement `window.getSelection()` : une sélection vide ⇒ `empty`.
 * - Produit un texte lisible en Markdown léger : sauts de ligne et blocs
 *   préservés, `<pre>` → bloc de code clôturé, `<code>` → code en ligne,
 *   titres, listes, liens http(s) avec URL épurée.
 * - Ne lit JAMAIS : champs de formulaire (input, textarea, select, mots de
 *   passe, valeurs), cookies, localStorage/sessionStorage/IndexedDB, éléments
 *   `hidden`, scripts et styles.
 * - Taille bornée par `LIMITS.maxSelectionBytes` : au-delà ⇒ `too_large`
 *   (aucune troncature silencieuse).
 *
 * Le bundle (esbuild, IIFE) se termine par un appel dont la valeur est le
 * résultat de l'injection (dernière expression évaluée du script).
 */

import { LIMITS, utf8ByteLength } from '@work-trace/shared';
import { SKIPPED, TooLarge, codeLanguage, fence, isHiddenElement, newState, normalize, renderToMarkdown } from './dom-markdown.js';
import { SELECTION_RESULT_VERSION, type SelectionExtraction } from './selection-protocol.js';

export { SELECTION_RESULT_VERSION, type SelectionExtraction };

/** Surface minimale de `window` utilisée (facilite les tests hors navigateur). */
export interface SelectionWindow {
  getSelection(): Selection | null;
  readonly location: { readonly href: string };
}

const ELEMENT_NODE = 1;

export { normalize };

/** Ancêtres de la plage : refuse les zones interdites, détecte un contexte `<pre>`. */
function rangeContext(range: Range): { readonly skip: boolean; readonly pre: boolean; readonly lang: string } {
  let pre = false;
  let lang = '';
  let node: Node | null = range.commonAncestorContainer;
  while (node !== null) {
    if (node.nodeType === ELEMENT_NODE) {
      const el = node as Element;
      const tag = el.localName.toLowerCase();
      if (SKIPPED.has(tag) || isHiddenElement(el)) return { skip: true, pre: false, lang: '' };
      if (tag === 'pre' && !pre) {
        pre = true;
        lang = codeLanguage(el);
      }
    }
    node = node.parentNode;
  }
  return { skip: false, pre, lang };
}

export function extractSelection(win: SelectionWindow, maxBytes: number = LIMITS.maxSelectionBytes): SelectionExtraction {
  const url = win.location.href;
  const selection = win.getSelection();
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return { v: SELECTION_RESULT_VERSION, status: 'empty', url };
  const parts: string[] = [];
  const state = newState();
  try {
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      const context = rangeContext(range);
      if (context.skip) continue;
      const rendered = renderToMarkdown(range.cloneContents(), { mode: 'selection', maxChars: maxBytes, overflow: 'throw' }, state, context.pre);
      const text = context.pre ? fence(rendered, context.lang) : rendered;
      const clean = normalize(text);
      if (clean !== '') parts.push(clean);
    }
  } catch (error) {
    if (error instanceof TooLarge) return { v: SELECTION_RESULT_VERSION, status: 'too_large', url };
    throw error;
  }
  const markdown = parts.join('\n\n');
  if (markdown === '') return { v: SELECTION_RESULT_VERSION, status: 'empty', url };
  if (utf8ByteLength(markdown) > maxBytes) return { v: SELECTION_RESULT_VERSION, status: 'too_large', url };
  return { v: SELECTION_RESULT_VERSION, status: 'ok', markdown, url };
}
