/**
 * Services de chat IA connus (T087). Un domaine reconnu ici n'autorise RIEN
 * à lui seul : il sert à ne PAS traiter un fil de chat comme une page web
 * ordinaire. Sans adaptateur prêt, la commande principale s'arrête
 * (UNSUPPORTED_SITE) et propose le mode sélection + la copie du prompt.
 */

export interface KnownChatSite {
  readonly id: string;
  readonly label: string;
  /** Domaine et ses sous-domaines. */
  readonly domains: readonly string[];
}

export const KNOWN_CHAT_SITES: readonly KnownChatSite[] = Object.freeze([
  { id: 'claude-ai', label: 'Claude', domains: ['claude.ai'] },
  { id: 'chatgpt', label: 'ChatGPT', domains: ['chatgpt.com', 'chat.openai.com'] },
  { id: 'gemini', label: 'Gemini', domains: ['gemini.google.com', 'aistudio.google.com'] },
  { id: 'mistral', label: 'Le Chat (Mistral)', domains: ['chat.mistral.ai'] },
  { id: 'perplexity', label: 'Perplexity', domains: ['perplexity.ai'] },
  { id: 'copilot', label: 'Copilot', domains: ['copilot.microsoft.com'] },
  { id: 'deepseek', label: 'DeepSeek', domains: ['chat.deepseek.com'] },
  { id: 'grok', label: 'Grok', domains: ['grok.com'] },
  { id: 'poe', label: 'Poe', domains: ['poe.com'] },
]);

function hostOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

/** Service de chat connu hébergeant cette URL, ou null. */
export function knownChatSite(url: string, sites: readonly KnownChatSite[] = KNOWN_CHAT_SITES): KnownChatSite | null {
  const host = hostOf(url);
  if (host === null) return null;
  return sites.find((s) => s.domains.some((d) => host === d || host.endsWith(`.${d}`))) ?? null;
}
