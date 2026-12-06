import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { utf8ByteLength } from '@work-trace/shared';
import { closeOpenFence, extractPage, findMainRoot, TRUNCATION_NOTICE, type PageExtraction, type PageWindow } from '../src/injected/page-extractor.js';

const FIXTURES = join(__dirname, '..', '..', 'tests', 'fixtures', 'pages');
const windows: Window[] = [];

afterEach(async () => {
  while (windows.length > 0) await windows.pop()?.happyDOM.close();
});

function load(html: string, url = 'https://docs.example.org/page'): Window {
  const win = new Window({ url });
  win.document.write(html);
  windows.push(win);
  return win;
}

function fixture(name: string, url?: string): Window {
  return load(readFileSync(join(FIXTURES, name), 'utf8'), url);
}

function run(win: Window, maxBytes?: number): PageExtraction {
  return extractPage(win as unknown as PageWindow, maxBytes);
}

function ok(result: PageExtraction): Extract<PageExtraction, { status: 'ok' }> {
  if (result.status !== 'ok') throw new Error(`statut ${result.status}`);
  return result;
}

describe('extracteur de page (T088–T090)', () => {
  it('page standard : titre, URL, langue, contenu principal ; navigation, bandeau cookies et formulaire exclus', () => {
    const r = ok(run(fixture('standard-article.html')));
    expect(r.url).toBe('https://docs.example.org/page');
    expect(r.title.length).toBeGreaterThan(0);
    expect(r.truncated).toBe(false);
    expect(r.hadSelection).toBe(false);
    expect(r.markdown).toMatch(/^# /m);
    expect(r.markdown).toContain('```');
    expect(r.markdown).not.toMatch(/mot de passe fictif|password/i);
    expect(r.markdown).not.toMatch(/<[a-z][^>]*>/i);
  });

  it('code, tableau, liens et images : Markdown inerte', () => {
    const r = ok(run(fixture('code-page.html', 'https://blog.example/tuto')));
    expect(r.lang).toBe('fr');
    expect(r.markdown).toContain('# Scripts npm');
    expect(r.markdown).toContain('```sh\nnpm ci\nnpm test -- --run\n```');
    expect(r.markdown).toContain('```js\nconst x = "<script>alert(1)</script>";');
    expect(r.markdown).toContain('`package.json`');
    expect(r.markdown).toContain('**test**');
    // Lien relatif résolu en absolu et épuré (utm retiré) ; lien javascript: réduit au texte.
    expect(r.markdown).toContain('[la documentation](https://blog.example/docs/scripts)');
    expect(r.markdown).toContain('ce lien piégé');
    expect(r.markdown).not.toContain('javascript:');
    expect(r.markdown).toContain('| Commande | Rôle |\n| --- | --- |\n| npm ci | installe |\n| npm test | teste |');
    expect(r.markdown).toContain('Schéma du pipeline');
    expect(r.markdown).not.toContain('data:image');
    expect(r.markdown).not.toContain('Accueil');
    expect(r.markdown).not.toContain('Articles similaires');
    // Hors blocs de code, aucun HTML brut : < et > neutralisés.
    const outsideCode = r.markdown.replace(/```[\s\S]*?```/g, '');
    expect(outsideCode).not.toMatch(/<[a-z/]/i);
  });

  it('formulaire pré-rempli : aucune valeur de champ, rien de caché (T090)', () => {
    const r = ok(run(fixture('form-page.html')));
    expect(r.markdown).toContain('# Paramètres du compte');
    for (const secret of ['utilisateur-fictif-123', 'MotDePasseFictif!42', 'note privée fictive', 'Plan secret', 'jeton-csrf-fictif', 'Contenu caché fictif', 'Contenu aria caché fictif']) {
      expect(r.markdown).not.toContain(secret);
    }
  });

  it('page dynamique : contenu présent au moment du déclenchement', () => {
    const win = fixture('dynamic-page.html');
    const before = ok(run(win));
    expect(before.markdown).toContain('Chargement');
    const app = win.document.getElementById('app');
    if (app === null) throw new Error('app');
    app.innerHTML = `<article><h1>Rapport chargé</h1><p>${'Données fictives chargées dynamiquement. '.repeat(10)}</p></article>`;
    const after = ok(run(win));
    expect(after.markdown).toContain('# Rapport chargé');
    expect(after.markdown).not.toContain('Chargement');
  });

  it('sélection présente : placée en tête, suivie du contenu principal', () => {
    const win = fixture('selection-page.html');
    const node = win.document.getElementById('important');
    if (node === null) throw new Error('important');
    const range = win.document.createRange();
    range.selectNodeContents(node);
    win.getSelection()?.addRange(range);
    const r = ok(run(win));
    expect(r.hadSelection).toBe(true);
    expect(r.markdown.startsWith('## Passage sélectionné\n\nPhrase choisie')).toBe(true);
    expect(r.markdown).toContain('# Article');
  });

  it('page vide → empty', () => {
    expect(run(load('<html><body><nav>Menu</nav><div hidden>x</div></body></html>')).status).toBe('empty');
  });

  it('heuristique : main > article > bloc dense > body', () => {
    const text = 'Texte principal fictif. '.repeat(20);
    const withMain = load(`<body><div>Bruit</div><main><p>${text}</p></main></body>`);
    expect(findMainRoot(withMain.document as unknown as Document).root.localName).toBe('main');
    const withArticle = load(`<body><article><p>court</p></article><article id="big"><p>${text}</p></article></body>`);
    expect(findMainRoot(withArticle.document as unknown as Document).root.id).toBe('big');
    const dense = load(`<body><div id="menu"><a href="/">a</a></div><div id="content"><p>${text}</p><p>${text}</p></div></body>`);
    expect(findMainRoot(dense.document as unknown as Document).root.id).toBe('content');
    const tiny = load('<body><p>court</p></body>');
    expect(findMainRoot(tiny.document as unknown as Document)).toMatchObject({ keepHeader: false });
    expect(findMainRoot(tiny.document as unknown as Document).root.localName).toBe('body');
  });

  it('langue invalide ignorée', () => {
    const win = load('<html lang="fr&quot;&gt;x"><body><main><p>' + 'x '.repeat(200) + '</p></main></body></html>');
    expect(ok(run(win)).lang).toBeNull();
  });
});

describe('limite de taille (T091)', () => {
  it('documentation longue : contenu coupé, mention explicite, truncated, taille ≤ limite', () => {
    const block = '<p>Paragraphe de documentation fictive avec des accents é è à et du texte répété.</p>';
    const html = readFileSync(join(FIXTURES, 'long-documentation.html'), 'utf8').replace('<p>REPEAT_BLOCK</p>', block.repeat(2000));
    const max = 20_000;
    const r = ok(run(load(html), max));
    expect(r.truncated).toBe(true);
    expect(r.markdown.endsWith(TRUNCATION_NOTICE)).toBe(true);
    expect(utf8ByteLength(r.markdown)).toBeLessThanOrEqual(max);
    expect(r.markdown).toContain('# Reference manual');
    expect(r.markdown).not.toContain('Docs home');
    expect(r.markdown).not.toContain('© Example docs');
  });

  it('page sous la limite : non tronquée', () => {
    const r = ok(run(fixture('code-page.html'), 1_000_000));
    expect(r.truncated).toBe(false);
    expect(r.markdown).not.toContain(TRUNCATION_NOTICE);
  });

  it('coupure dans un bloc de code : bloc refermé', () => {
    expect(closeOpenFence('texte\n```sh\nnpm ci')).toBe('texte\n```sh\nnpm ci\n```');
    expect(closeOpenFence('```\na\n```\nfin')).toBe('```\na\n```\nfin');
    const code = `<main><h1>Code</h1><pre><code>${'ligne de code fictive\n'.repeat(3000)}</code></pre></main>`;
    const r = ok(run(load(code), 5_000));
    expect(r.truncated).toBe(true);
    const fences = r.markdown.split('\n').filter((l) => l.startsWith('```')).length;
    expect(fences % 2).toBe(0);
  });
});
