/**
 * Conversion DOM → Markdown INERTE, partagée par les extracteurs injectés
 * (sélection, page). Aucun HTML brut n'est recopié : seul du texte, des
 * marqueurs Markdown et des URL http(s) épurées sortent d'ici.
 *
 * Jamais lus : champs de formulaire (input, textarea, select, button…),
 * scripts, styles, cadres, médias, éléments `hidden` / `display:none` et, en
 * mode page, `aria-hidden="true"`, navigation, bandeaux, pieds de page,
 * compléments et formulaires. Aucune valeur de champ, aucun cookie ni stockage.
 */

import { sanitizeUrl } from '@work-trace/shared';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const DOCUMENT_FRAGMENT_NODE = 11;

/** Éléments jamais lus, ni eux ni leur contenu. */
export const SKIPPED = new Set([
  'input',
  'textarea',
  'select',
  'option',
  'optgroup',
  'datalist',
  'button',
  'output',
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'frame',
  'object',
  'embed',
  'canvas',
  'svg',
  'math',
  'audio',
  'video',
  'head',
  'meta',
  'link',
  'title',
]);

/** Exclus en plus en mode page (chrome du site, pas le contenu principal). */
const PAGE_SKIPPED = new Set(['nav', 'aside', 'footer', 'form', 'dialog', 'menu']);
const PAGE_SKIPPED_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search', 'menu', 'menubar', 'dialog', 'alertdialog', 'tooltip']);

const BLOCKS = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'blockquote',
  'ul',
  'ol',
  'dl',
  'dt',
  'dd',
  'figure',
  'figcaption',
  'details',
  'summary',
  'address',
  'form',
  'fieldset',
  'body',
  'html',
]);

export class TooLarge extends Error {}

export interface RenderOptions {
  /** `page` active les exclusions de chrome de site. */
  readonly mode: 'selection' | 'page';
  /** Plafond en caractères (≥ octets UTF-8 / 4, borne haute de travail). */
  readonly maxChars: number;
  /** `throw` : TooLarge au dépassement ; `stop` : arrêt du rendu, `overflowed` levé. */
  readonly overflow: 'throw' | 'stop';
  /** Garder le `header` (vrai quand la racine est un article/main). */
  readonly keepHeader?: boolean;
}

export interface RenderState {
  chars: number;
  overflowed: boolean;
}

interface Ctx {
  readonly pre: boolean;
  readonly opts: RenderOptions;
  readonly state: RenderState;
}

export function newState(): RenderState {
  return { chars: 0, overflowed: false };
}

export function isHiddenElement(el: Element, mode: RenderOptions['mode'] = 'selection'): boolean {
  if (el.hasAttribute('hidden')) return true;
  const style = el.getAttribute('style');
  if (style !== null && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)) return true;
  if (mode === 'page' && el.getAttribute('aria-hidden') === 'true') return true;
  return false;
}

/** Élément exclu en mode page (navigation, bandeau, pied, complément…). */
export function isPageChrome(el: Element, keepHeader: boolean): boolean {
  const tag = el.localName.toLowerCase();
  if (PAGE_SKIPPED.has(tag)) return true;
  if (tag === 'header' && !keepHeader) return true;
  const role = el.getAttribute('role');
  return role !== null && PAGE_SKIPPED_ROLES.has(role.trim().toLowerCase());
}

function charge(ctx: Ctx, text: string): string {
  if (ctx.state.overflowed) return '';
  ctx.state.chars += text.length;
  if (ctx.state.chars > ctx.opts.maxChars) {
    if (ctx.opts.overflow === 'throw') throw new TooLarge();
    ctx.state.overflowed = true;
    return '';
  }
  return text;
}

function renderChildren(node: Node, ctx: Ctx): string {
  let out = '';
  for (let child = node.firstChild; child !== null && !ctx.state.overflowed; child = child.nextSibling) out += renderNode(child, ctx);
  return out;
}

export function fence(code: string, lang: string): string {
  let marks = '```';
  while (code.includes(marks)) marks += '`';
  const body = code.replace(/^\n+|\n+$/g, '');
  return `\n\n${marks}${lang}\n${body}\n${marks}\n\n`;
}

function inlineCode(code: string): string {
  const text = code.replace(/\s+/g, ' ').trim();
  if (text === '') return '';
  const marks = text.includes('`') ? '``' : '`';
  const pad = marks.length > 1 ? ' ' : '';
  return `${marks}${pad}${text}${pad}${marks}`;
}

export function codeLanguage(el: Element): string {
  const candidates = [el.getAttribute('class') ?? '', el.firstElementChild?.getAttribute('class') ?? ''].join(' ');
  const m = /(?:^|\s)(?:language|lang)-([A-Za-z0-9_+-]{1,32})(?:\s|$)/.exec(candidates);
  return m === null ? '' : (m[1] as string).toLowerCase();
}

/** Échappe les caractères qui transformeraient du texte en syntaxe active. */
function escapeText(text: string): string {
  // `<` et `>` neutralisés : aucun HTML brut ne peut apparaître dans la sortie.
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function absoluteHref(el: Element): string | null {
  const href = el.getAttribute('href');
  if (href === null || href.trim() === '') return null;
  try {
    return new URL(href.trim(), el.ownerDocument?.baseURI ?? undefined).href;
  } catch {
    return null;
  }
}

function renderLink(el: Element, inner: string): string {
  const text = inner.trim();
  const href = absoluteHref(el);
  if (text === '' || href === null) return inner;
  // sanitizeUrl refuse tout sauf http(s) : javascript:, data:, blob:… → texte seul.
  const clean = sanitizeUrl(href);
  if (clean === null || clean.url === text) return inner;
  return `[${text.replace(/[[\]]/g, '\\$&')}](${clean.url.replace(/[()\s]/g, encodeURIComponent)})`;
}

function cellText(cell: Element, ctx: Ctx): string {
  return normalize(renderChildren(cell, ctx)).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim();
}

/** Tableau simple → tableau Markdown ; première ligne = en-tête. */
function renderTable(table: Element, ctx: Ctx): string {
  const rows: string[][] = [];
  const visit = (el: Element) => {
    for (let child = el.firstElementChild; child !== null; child = child.nextElementSibling) {
      const tag = child.localName.toLowerCase();
      if (isHiddenElement(child, ctx.opts.mode)) continue;
      if (tag === 'tr') {
        const cells: string[] = [];
        for (let cell = child.firstElementChild; cell !== null; cell = cell.nextElementSibling) {
          const ct = cell.localName.toLowerCase();
          if (ct === 'td' || ct === 'th') cells.push(cellText(cell, ctx));
        }
        if (cells.length > 0) rows.push(cells);
      } else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
        visit(child);
      }
    }
  };
  visit(table);
  if (rows.length === 0) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  const [head, ...body] = rows as [string[], ...string[][]];
  return `\n\n${[line(head), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...body.map(line)].join('\n')}\n\n`;
}

export function renderNode(node: Node, ctx: Ctx): string {
  if (ctx.state.overflowed) return '';
  if (node.nodeType === TEXT_NODE) {
    const raw = node.nodeValue ?? '';
    return charge(ctx, ctx.pre ? raw : escapeText(raw.replace(/[ \t\n\r\f]+/g, ' ')));
  }
  if (node.nodeType === DOCUMENT_FRAGMENT_NODE) return renderChildren(node, ctx);
  if (node.nodeType !== ELEMENT_NODE) return '';
  const el = node as Element;
  const tag = el.localName.toLowerCase();
  if (SKIPPED.has(tag) || isHiddenElement(el, ctx.opts.mode)) return '';
  if (ctx.opts.mode === 'page' && isPageChrome(el, ctx.opts.keepHeader === true)) return '';
  if (tag === 'br') return charge(ctx, '\n');
  if (tag === 'hr') return '\n\n---\n\n';
  if (tag === 'img') {
    const alt = (el.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim();
    return alt === '' ? '' : charge(ctx, ` ${escapeText(alt)} `);
  }
  if (tag === 'pre') {
    if (ctx.pre) return renderChildren(el, ctx);
    return fence(renderChildren(el, { ...ctx, pre: true }), codeLanguage(el));
  }
  if (tag === 'code') return ctx.pre ? renderChildren(el, ctx) : inlineCode(renderChildren(el, ctx));
  const heading = /^h([1-6])$/.exec(tag);
  if (heading !== null) {
    const text = renderChildren(el, ctx).replace(/\s+/g, ' ').trim();
    return text === '' ? '' : `\n\n${'#'.repeat(Number(heading[1]))} ${text}\n\n`;
  }
  if (tag === 'li') {
    const parent = el.parentElement;
    let marker = '-';
    if (parent !== null && parent.localName.toLowerCase() === 'ol') {
      let index = 1;
      for (let prev = el.previousElementSibling; prev !== null; prev = prev.previousElementSibling) index++;
      marker = `${index}.`;
    }
    return `\n${marker} ${renderChildren(el, ctx).trim()}`;
  }
  if (tag === 'table') return renderTable(el, ctx);
  if (tag === 'tr') return `\n${renderChildren(el, ctx)}`;
  if (tag === 'td' || tag === 'th') return `${renderChildren(el, ctx).trim()} | `;
  if (tag === 'a') return renderLink(el, renderChildren(el, ctx));
  if (tag === 'strong' || tag === 'b') {
    const inner = renderChildren(el, ctx).trim();
    return inner === '' ? '' : ` **${inner}** `;
  }
  if (tag === 'em' || tag === 'i') {
    const inner = renderChildren(el, ctx).trim();
    return inner === '' ? '' : ` *${inner}* `;
  }
  if (tag === 'blockquote') {
    const inner = normalize(renderChildren(el, ctx));
    return inner === '' ? '' : `\n\n${inner.split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')}\n\n`;
  }
  if (BLOCKS.has(tag)) return `\n\n${renderChildren(el, ctx)}\n\n`;
  return renderChildren(el, ctx);
}

/** Rend un nœud (élément, fragment) selon les options. */
export function renderToMarkdown(node: Node, opts: RenderOptions, state: RenderState = newState(), pre = false): string {
  return renderNode(node, { pre, opts, state });
}

// eslint-disable-next-line no-control-regex -- suppression volontaire des caractères de contrôle
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** Nettoie espaces et lignes vides hors blocs de code ; les blocs clôturés restent intacts. */
export function normalize(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').replace(CONTROL, '').split('\n');
  const out: string[] = [];
  let fenceMarks: string | null = null;
  for (const line of lines) {
    const fenceMatch = /^(`{3,})/.exec(line.trimStart());
    if (fenceMarks !== null) {
      out.push(line);
      if (fenceMatch !== null && line.trim() === fenceMarks) fenceMarks = null;
      continue;
    }
    if (fenceMatch !== null) {
      fenceMarks = fenceMatch[1] as string;
      out.push(line.trim());
      continue;
    }
    out.push(line.replace(/\u00a0/g, ' ').replace(/[ \t]{2,}/g, ' ').trim());
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
