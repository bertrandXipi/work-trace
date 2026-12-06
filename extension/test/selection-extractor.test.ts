import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { extractSelection, normalize, type SelectionWindow } from '../src/injected/selection-extractor.js';

const windows: Window[] = [];

afterEach(async () => {
  while (windows.length > 0) await windows.pop()?.happyDOM.close();
});

function page(html: string, url = 'https://example.org/article?id=4'): Window {
  const win = new Window({ url });
  win.document.body.innerHTML = html;
  windows.push(win);
  return win;
}

function selectNode(win: Window, selector: string): void {
  const node = win.document.querySelector(selector);
  if (node === null) throw new Error(`absent : ${selector}`);
  const range = win.document.createRange();
  range.selectNodeContents(node);
  const selection = win.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function run(win: Window, maxBytes?: number) {
  return extractSelection(win as unknown as SelectionWindow, maxBytes);
}

function markdownOf(win: Window): string {
  const result = run(win);
  if (result.status !== 'ok') throw new Error(`statut ${result.status}`);
  return result.markdown;
}

describe('extracteur de sélection (T054, T055)', () => {
  it('aucune sélection → empty', () => {
    const win = page('<p>Texte</p>');
    expect(run(win)).toEqual({ v: 1, status: 'empty', url: 'https://example.org/article?id=4' });
  });

  it('sélection réduite à des espaces → empty', () => {
    const win = page('<p id="s">   \n  </p><p>Autre</p>');
    selectNode(win, '#s');
    expect(run(win).status).toBe('empty');
  });

  it('préserve paragraphes, sauts de ligne, titres et listes', () => {
    const win = page(
      '<article id="s"><h2>Résultat   du test</h2><p>Ligne un<br>Ligne deux</p><p>Paragraphe <b>gras</b>   et  espaces.</p><ul><li>alpha</li><li>beta</li></ul><ol><li>un</li><li>deux</li></ol></article>',
    );
    selectNode(win, '#s');
    expect(markdownOf(win)).toBe('## Résultat du test\n\nLigne un\nLigne deux\n\nParagraphe **gras** et espaces.\n\n- alpha\n- beta\n\n1. un\n2. deux');
  });

  it('bloc pre/code → bloc de code clôturé avec langage, indentation intacte', () => {
    const win = page('<div id="s"><p>Commande :</p><pre class="language-bash"><code>npm ci\n  npm run build\n</code></pre><p>Puis <code>npm test</code>.</p></div>');
    selectNode(win, '#s');
    expect(markdownOf(win)).toBe('Commande :\n\n```bash\nnpm ci\n  npm run build\n```\n\nPuis `npm test`.');
  });

  it('sélection entièrement à l’intérieur d’un pre → bloc de code', () => {
    const win = page('<pre><code id="c">const a = 1;\n    return a;</code></pre>');
    selectNode(win, '#c');
    expect(markdownOf(win)).toBe('```\nconst a = 1;\n    return a;\n```');
  });

  it('code contenant des ``` → clôture plus longue', () => {
    const win = page('<div id="s"><pre>```\nx\n```</pre></div>');
    selectNode(win, '#s');
    expect(markdownOf(win)).toBe('````\n```\nx\n```\n````');
  });

  it('ne lit jamais formulaires, mots de passe, champs cachés, scripts ni styles', () => {
    const win = page(
      '<form id="s"><p>Visible</p><input type="password" value="motdepasse123"><input type="hidden" value="csrf-999"><input value="saisie-libre"><textarea>brouillon privé</textarea><select><option>choix-secret</option></select><button>Envoyer</button><script>var jeton = "tok";</script><style>.x{}</style><div hidden>caché</div><span style="display: none">invisible</span></form>',
    );
    selectNode(win, '#s');
    const markdown = markdownOf(win);
    expect(markdown).toBe('Visible');
    for (const secret of ['motdepasse123', 'csrf-999', 'saisie-libre', 'brouillon privé', 'choix-secret', 'Envoyer', 'jeton', 'caché', 'invisible']) expect(markdown).not.toContain(secret);
  });

  it('sélection à l’intérieur d’un textarea → ignorée (empty)', () => {
    const win = page('<textarea id="t">texte du brouillon</textarea>');
    selectNode(win, '#t');
    expect(run(win).status).toBe('empty');
  });

  it('liens http(s) conservés avec URL épurée ; liens javascript: réduits au texte', () => {
    const win = page('<p id="s">Voir <a href="https://doc.example/p?utm_source=x&amp;id=2&amp;token=zzz">la doc</a> et <a href="javascript:alert(1)">ceci</a>.</p>');
    selectNode(win, '#s');
    expect(markdownOf(win)).toBe('Voir [la doc](https://doc.example/p?id=2) et ceci.');
  });

  it('taille bornée : au-delà de la limite → too_large, jamais de troncature silencieuse', () => {
    const win = page(`<p id="s">${'x'.repeat(5000)}</p>`);
    selectNode(win, '#s');
    expect(run(win, 1000).status).toBe('too_large');
    expect(run(win, 10_000).status).toBe('ok');
  });

  it('limite en octets UTF-8 (caractères multi-octets)', () => {
    const win = page(`<p id="s">${'é'.repeat(600)}</p>`);
    selectNode(win, '#s');
    expect(run(win, 1000).status).toBe('too_large');
  });

  it('retire les caractères de contrôle, normalise CRLF et espaces insécables', () => {
    expect(normalize('a\u0007b\r\nc  d\n\n\n\ne')).toBe('ab\nc d\n\ne');
  });
});
