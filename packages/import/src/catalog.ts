/**
 * Catalogue minimal des sources officielles (PR20, réduit aux éditeurs de modèles et à MCP).
 * Sites vérifiés le 23 décembre 2026. L'hôte est comparé exactement : un sous-domaine non listé
 * (forum community.openai.com, conversations partagées) n'est jamais officiel.
 */
export interface Publisher {
  /** Enregistré dans source.product. */
  name: string;
  /** Produits sur lesquels cet éditeur fait autorité (un nom couvre aussi « nom … » et « nom-… »). */
  products: readonly string[];
  hosts: readonly string[];
  /** Organisations officielles sur les hébergeurs partagés (en minuscules). */
  github?: readonly string[];
  huggingface?: readonly string[];
  /** Pages proposées à l'import depuis l'écran Sources (adresses vérifiées le 24 décembre 2026). */
  pages: readonly { label: string; url: string }[];
}

export const PUBLISHERS: readonly Publisher[] = [
  {
    name: "Anthropic",
    products: ["Anthropic", "Claude"],
    hosts: ["anthropic.com", "claude.com", "platform.claude.com", "code.claude.com", "support.claude.com",
      "docs.claude.com", "docs.anthropic.com", "support.anthropic.com"],
    github: ["anthropics"],
    pages: [
      { label: "Claude Code : vue d'ensemble", url: "https://code.claude.com/docs/en/overview" },
      { label: "Bonnes pratiques de prompt", url: "https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices" },
      { label: "Claude Code sur GitHub", url: "https://github.com/anthropics/claude-code" },
    ],
  },
  {
    name: "OpenAI",
    products: ["OpenAI", "GPT", "ChatGPT", "Codex", "Sora", "Whisper", "DALL-E", "o1", "o3", "o4"],
    hosts: ["openai.com", "developers.openai.com", "platform.openai.com", "help.openai.com", "cookbook.openai.com"],
    github: ["openai"],
    pages: [
      { label: "Guide de prompt", url: "https://developers.openai.com/api/docs/guides/prompt-guidance" },
    ],
  },
  {
    name: "Google",
    products: ["Google", "Gemini", "Gemma", "Veo", "Imagen"],
    hosts: ["ai.google.dev", "deepmind.google", "blog.google", "developers.googleblog.com"],
    github: ["google-gemini"],
    pages: [
      { label: "Gemini API : notes de version", url: "https://ai.google.dev/gemini-api/docs/changelog" },
      { label: "Stratégies de prompt", url: "https://ai.google.dev/gemini-api/docs/prompting-strategies" },
      { label: "Gemini CLI sur GitHub", url: "https://github.com/google-gemini/gemini-cli" },
    ],
  },
  {
    name: "Mistral",
    products: ["Mistral", "Mixtral", "Ministral", "Codestral", "Devstral", "Magistral", "Pixtral", "Le Chat"],
    hosts: ["mistral.ai", "docs.mistral.ai"],
    github: ["mistralai"],
    huggingface: ["mistralai"],
    pages: [
      { label: "Guide de prompt", url: "https://docs.mistral.ai/inference/prompting" },
    ],
  },
  {
    name: "Meta",
    products: ["Meta AI", "Llama", "Muse"],
    hosts: ["ai.meta.com", "llama.com", "llama.meta.com", "dev.meta.ai", "developer.meta.com"],
    github: ["meta-llama", "meta-models"],
    huggingface: ["meta-llama", "meta-models"],
    pages: [
      { label: "Documentation des modèles", url: "https://developer.meta.com/ai/docs/overview" },
    ],
  },
  {
    name: "DeepSeek",
    products: ["DeepSeek"],
    hosts: ["deepseek.com", "api-docs.deepseek.com"],
    github: ["deepseek-ai"],
    huggingface: ["deepseek-ai"],
    pages: [
      { label: "API : journal des changements", url: "https://api-docs.deepseek.com/updates" },
    ],
  },
  {
    name: "MCP",
    products: ["MCP", "Model Context Protocol"],
    hosts: ["modelcontextprotocol.io", "blog.modelcontextprotocol.io"],
    github: ["modelcontextprotocol"],
    pages: [
      { label: "Introduction à MCP", url: "https://modelcontextprotocol.io/docs/getting-started/intro" },
    ],
  },
];

/**
 * Sur GitHub et Hugging Face, seuls comptent la page du dépôt, ses fichiers de la branche principale et ses
 * versions : les issues, pull requests et discussions sont écrites par n'importe qui.
 */
export function isPublisherPage(rest: string[], releases: boolean): boolean {
  const [section, ref] = rest;
  if (!section) return true;
  if (releases && section === "releases") return true;
  return (section === "blob" || section === "tree") && (ref === "main" || ref === "master");
}

/** Éditeur officiel de cette adresse, ou null. */
export function publisherFor(url: string): Publisher | null {
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./, "");
  if (host === "github.com" || host === "huggingface.co") {
    const key = host === "github.com" ? "github" : "huggingface";
    const [org, , ...rest] = u.pathname.split("/").filter(Boolean);
    if (!org || !isPublisherPage(rest, key === "github")) return null;
    return PUBLISHERS.find((p) => p[key]?.includes(org.toLowerCase())) ?? null;
  }
  return PUBLISHERS.find((p) => p.hosts.includes(host)) ?? null;
}

/** Vrai si l'affirmation porte sur un produit de la source (nom d'éditeur du catalogue, ou nom de produit). */
export function isOwnProduct(sourceProduct: string | null, claimProduct: string | null): boolean {
  const norm = (p: string) => p.trim().toLowerCase();
  if (!sourceProduct?.trim() || !claimProduct?.trim()) return false;
  const s = norm(sourceProduct);
  const c = norm(claimProduct);
  const names = PUBLISHERS.find((p) => norm(p.name) === s)?.products.map(norm) ?? [s];
  return names.some((n) => c === n || c.startsWith(`${n} `) || c.startsWith(`${n}-`));
}
