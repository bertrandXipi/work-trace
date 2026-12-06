import { describe, expect, it } from 'vitest';
import { describeFindings, scanFields, scanText } from '../src/secrets.js';

// Valeurs factices construites par concaténation pour ne pas ressembler à des secrets dans le dépôt.
const P = {
  aws: 'AKIA' + 'IOSFODNN7EXAMPLE',
  pem: '-----BEGIN ' + 'RSA PRIVATE KEY-----\nMIIE...',
  pemOpenssh: '-----BEGIN ' + 'OPENSSH PRIVATE KEY-----',
  ghp: 'ghp_' + 'a'.repeat(20) + 'B'.repeat(16),
  ghpat: 'github_pat_' + '11ABCDEFG0' + 'x'.repeat(40),
  slack: 'xoxb-' + '1234567890-abcdefghij',
  openai: 'sk-' + 'proj-' + 'Ab3'.repeat(10),
  anthropic: 'sk-ant-' + 'api03-' + 'Zz9'.repeat(10),
  jwt: 'eyJ' + 'hbGciOiJIUzI1NiJ9' + '.eyJ' + 'zdWIiOiIxMjM0NTY3ODkwIn0' + '.' + 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
};

describe('scanner de secrets (T110)', () => {
  it.each([
    ['aws_access_key_id', `clé ${P.aws} ici`],
    ['private_key_pem', P.pem],
    ['private_key_pem', P.pemOpenssh],
    ['github_token', `token ${P.ghp}`],
    ['github_fine_grained_pat', P.ghpat],
    ['slack_token', P.slack],
    ['openai_api_key', `OPENAI=${P.openai}`],
    ['anthropic_api_key', P.anthropic],
    ['jwt', `Bearer ${P.jwt}`],
    ['credential_assignment', 'password=Hunter2Hunter2'],
    ['credential_assignment', 'api_key: "k9f8e7d6c5b4a3"'],
    ['credential_assignment', 'DB_PASSWORD = s3cr3t-Value!'],
  ])('%s détecté', (rule, text) => {
    expect(scanText(text, 'content').map((f) => f.rule)).toContain(rule);
  });

  it('une clé Anthropic n’est pas comptée comme clé OpenAI', () => {
    expect(scanText(P.anthropic, 'c').map((f) => f.rule)).toEqual(['anthropic_api_key']);
  });

  it.each([
    'password=',
    'password=<ton-mot-de-passe>',
    'api_key=${API_KEY}',
    'api_key=process.env.API_KEY',
    'password: ********',
    'password=xxxxxx',
    'password=changeme',
    'api_key=your_api_key',
    'Le mot password seul, ou api key dans une phrase.',
    'AKIA trop court AKIA1234',
    'sk-court',
    '# Architecture : git commit-tree, update-ref, sha 3f786850e387550fdab836ed7e6dc881de23001b',
  ])('pas de faux positif : %j', (text) => {
    expect(scanText(text, 'content')).toEqual([]);
  });

  it('résultats sans valeur, avec champ et ligne', () => {
    const findings = scanFields({ sourceTitle: 'ok', content: `ligne 1\nligne 2 ${P.aws}`, userNote: null });
    expect(findings).toEqual([{ rule: 'aws_access_key_id', field: 'content', line: 2 }]);
    expect(describeFindings(findings)).toBe('aws_access_key_id@content:2');
    expect(describeFindings(findings)).not.toContain(P.aws);
  });

  it('le scanner est ré-entrant (regex globales réinitialisées)', () => {
    expect(scanText(P.aws, 'a')).toHaveLength(1);
    expect(scanText(P.aws, 'a')).toHaveLength(1);
  });
});
