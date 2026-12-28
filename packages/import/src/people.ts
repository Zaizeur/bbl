import { isPublisherPage } from "./catalog";

/**
 * Personnes du catalogue (niveau B). Chaque fiche vient d'une page publique (`proof`), lue le 24 décembre 2026.
 * Une personne n'est reconnue que par une adresse récupérée par l'app (son site, son dépôt, son post X),
 * jamais par un nom d'auteur ni par un texte collé. Liste à relire par le propriétaire du projet avant la V1.
 */
export interface Person {
  id: string;
  name: string;
  /** Rôle à la date de vérification. */
  role: string;
  /** Nom d'éditeur du catalogue si la personne y travaille : « équipe », sinon « expert ». */
  publisher?: string;
  /** Pourquoi elle est crédible, en une ligne. */
  why: string;
  proof: string;
  /** Hôtes exacts, sans « www. ». */
  sites?: readonly string[];
  github?: string;
  x?: string;
}

export const PEOPLE_VERIFIED_ON = "24 décembre 2026";

export const PEOPLE: readonly Person[] = [
  // Équipes des éditeurs
  { id: "addy-osmani", name: "Addy Osmani", publisher: "Anthropic", role: "Ingénierie de Claude Code chez Anthropic", why: "Quatorze ans chez Google, dernièrement directeur à Google Cloud AI.", proof: "https://addyosmani.com/bio/", sites: ["addyosmani.com"], github: "addyosmani", x: "addyosmani" },
  { id: "alex-albert", name: "Alex Albert", publisher: "Anthropic", role: "Responsable des relations développeurs Claude chez Anthropic", why: "Porte-parole technique de Claude auprès des développeurs.", proof: "https://www.ai.engineer/speakers/alex-albert", sites: ["alexalbert.me"], x: "alexalbert__" },
  { id: "andrej-karpathy", name: "Andrej Karpathy", publisher: "Anthropic", role: "Pré-entraînement chez Anthropic depuis mai 2026", why: "Cofondateur d'OpenAI, ancien responsable de l'IA d'Autopilot chez Tesla.", proof: "https://techcrunch.com/2026/05/19/openai-co-founder-andrej-karpathy-joins-anthropics-pre-training-team/", sites: ["karpathy.ai", "karpathy.bearblog.dev", "karpathy.github.io"], github: "karpathy", x: "karpathy" },
  { id: "boris-cherny", name: "Boris Cherny", publisher: "Anthropic", role: "Responsable des applications chez Anthropic", why: "Créateur de Claude Code.", proof: "https://www.ai.engineer/speakers/boris-cherny", sites: ["borischerny.com"], github: "bcherny", x: "bcherny" },
  { id: "chris-olah", name: "Chris Olah", publisher: "Anthropic", role: "Cofondateur d'Anthropic, interprétabilité", why: "A dirigé l'interprétabilité chez OpenAI et cofondé la revue Distill.", proof: "https://colah.github.io/about.html", sites: ["colah.github.io"], x: "ch402" },
  { id: "eugene-yan", name: "Eugene Yan", publisher: "Anthropic", role: "Membre de l'équipe technique d'Anthropic", why: "A dirigé des équipes d'apprentissage automatique chez Amazon et Alibaba.", proof: "https://eugeneyan.com/", sites: ["eugeneyan.com"], github: "eugeneyan", x: "eugeneyan" },
  { id: "hamel-husain", name: "Hamel Husain", publisher: "OpenAI", role: "Évaluations appliquées chez OpenAI", why: "Ancien de GitHub et d'Airbnb, coanime un cours sur les évaluations de LLM.", proof: "https://hamel.dev", sites: ["hamel.dev"], github: "hamelsmu", x: "HamelHusain" },
  { id: "jason-liu", name: "Jason Liu", publisher: "OpenAI", role: "Expérience développeur de Codex chez OpenAI", why: "Auteur de la bibliothèque Instructor.", proof: "https://www.ai.engineer/speakers/jason-liu", sites: ["jxnl.co"], github: "jxnl", x: "jxnlco" },
  { id: "lilian-weng", name: "Lilian Weng", publisher: "OpenAI", role: "Recherche chez OpenAI (retour annoncé par la presse en juillet 2026)", why: "Ancienne vice-présidente recherche et sécurité d'OpenAI, autrice de Lil'Log.", proof: "https://cryptobriefing.com/lilian-weng-rejoins-openai-recursive-self-improvement/", sites: ["lilianweng.github.io"], github: "lilianweng", x: "lilianweng" },
  { id: "philipp-schmid", name: "Philipp Schmid", publisher: "Google", role: "Relations développeurs IA chez Google DeepMind", why: "Ancien responsable technique chez Hugging Face.", proof: "https://www.philschmid.de/philipp-schmid", sites: ["philschmid.de"], github: "philschmid", x: "_philschmid" },
  // Experts reconnus
  { id: "simon-willison", name: "Simon Willison", role: "Développeur open source indépendant", why: "Cocréateur de Django, créateur de Datasette ; a nommé l'injection de prompt.", proof: "https://simonwillison.net/about", sites: ["simonwillison.net"], github: "simonw", x: "simonw" },
  { id: "armin-ronacher", name: "Armin Ronacher", role: "Fondateur d'Earendil", why: "Créateur de Flask et Jinja, dix ans chez Sentry.", proof: "https://lucumr.pocoo.org/about/", sites: ["lucumr.pocoo.org"], github: "mitsuhiko", x: "mitsuhiko" },
  { id: "chip-huyen", name: "Chip Huyen", role: "Autrice et entrepreneuse", why: "Autrice d'« AI Engineering » ; a travaillé chez NVIDIA, Snorkel AI et Netflix.", proof: "https://huyenchip.com/", sites: ["huyenchip.com"], github: "chiphuyen", x: "chipro" },
  { id: "drew-breunig", name: "Drew Breunig", role: "Cofondateur de Cmpnd", why: "Écrit sur l'ingénierie de contexte et prépare un livre sur le sujet chez O'Reilly.", proof: "https://dbreunig.com/", sites: ["dbreunig.com"], github: "dbreunig", x: "dbreunig" },
  { id: "francois-chollet", name: "François Chollet", role: "Cofondateur de Ndea et d'ARC Prize", why: "Créateur de Keras.", proof: "https://fchollet.com/", sites: ["fchollet.com"], github: "fchollet", x: "fchollet" },
  { id: "jay-alammar", name: "Jay Alammar", role: "Ingénieur de recherche chez Cohere", why: "Coauteur de « Hands-On Large Language Models » (O'Reilly).", proof: "https://github.com/jalammar", sites: ["jalammar.github.io"], github: "jalammar", x: "JayAlammar" },
  { id: "jeremy-howard", name: "Jeremy Howard", role: "PDG d'Answer.AI, cofondateur de fast.ai", why: "Créateur d'ULMFiT et de la bibliothèque fastai.", proof: "https://www.fast.ai/about", x: "jeremyphoward" },
  { id: "mitchell-hashimoto", name: "Mitchell Hashimoto", role: "Fondateur de Superlogical", why: "Créateur du terminal Ghostty ; publie sa pratique du code avec des agents.", proof: "https://mitchellh.com/writing/superlogical", sites: ["mitchellh.com"], github: "mitchellh", x: "mitchellh" },
  { id: "nathan-lambert", name: "Nathan Lambert", role: "Auteur d'Interconnects", why: "A dirigé le post-entraînement à l'institut Ai2 jusqu'en juin 2026.", proof: "https://www.interconnects.ai/p/farewell-ai2", sites: ["interconnects.ai"] },
  { id: "ethan-mollick", name: "Ethan Mollick", role: "Professeur à Wharton", why: "Auteur de « Co-Intelligence » et de la lettre One Useful Thing.", proof: "https://www.oneusefulthing.org/about", sites: ["oneusefulthing.org"] },
  { id: "salvatore-sanfilippo", name: "Salvatore Sanfilippo (antirez)", role: "Créateur de Redis, de retour chez Redis", why: "Publie des retours détaillés sur la programmation avec des LLM.", proof: "https://redis.io/blog/welcome-back-to-redis-antirez/", sites: ["antirez.com"], github: "antirez" },
  { id: "sebastian-raschka", name: "Sebastian Raschka", role: "Ingénieur de recherche sur les LLM", why: "Auteur de « Build a Large Language Model (From Scratch) », ancien professeur à l'université du Wisconsin.", proof: "https://sebastianraschka.com/about/", sites: ["sebastianraschka.com", "magazine.sebastianraschka.com"], github: "rasbt", x: "rasbt" },
  { id: "shawn-wang", name: "Shawn Wang (swyx)", role: "Latent Space, AI Engineer et Cognition", why: "Organise la conférence AI Engineer.", proof: "https://swyx.io/about", sites: ["swyx.io"], github: "swyxio", x: "swyx" },
  { id: "thorsten-ball", name: "Thorsten Ball", role: "Cofondateur d'Amp, agent de code", why: "Ancien de Zed et Sourcegraph, auteur de deux livres sur les interpréteurs.", proof: "https://registerspill.thorstenball.com/about", sites: ["registerspill.thorstenball.com", "thorstenball.com"], x: "thorstenball" },
  { id: "tim-dettmers", name: "Tim Dettmers", role: "Professeur assistant à Carnegie Mellon, chercheur à Ai2", why: "Créateur de la bibliothèque bitsandbytes.", proof: "https://timdettmers.com/about/", sites: ["timdettmers.com"], x: "Tim_Dettmers" },
];

/** Les commentaires d'un site sont écrits par ses lecteurs. */
export const COMMENTS = /\/comments?(\/|$)/;

const bare = (host: string) => host.replace(/^www\./, "");

/** Personne dont cette page (article ou dépôt GitHub) vient ; les posts X passent par `personForHandle`. */
export function personFor(url: string): Person | null {
  const u = new URL(url);
  const host = bare(u.hostname);
  if (host === "github.com") {
    const [owner, , ...rest] = u.pathname.split("/").filter(Boolean);
    // Comme pour un éditeur : ni issues, ni pull requests, ni discussions.
    if (!owner || !isPublisherPage(rest, true)) return null;
    return PEOPLE.find((p) => p.github?.toLowerCase() === owner.toLowerCase()) ?? null;
  }
  if (COMMENTS.test(u.pathname)) return null;
  return PEOPLE.find((p) => p.sites?.includes(host)) ?? null;
}

export function personForHandle(handle: string): Person | null {
  return PEOPLE.find((p) => p.x?.toLowerCase() === handle.toLowerCase()) ?? null;
}
