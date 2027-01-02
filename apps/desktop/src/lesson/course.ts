import { z } from "zod";

/** Un passage tel que l'Auteur le rend : ses preuves sont encore à contrôler. */
const DraftPassage = z.object({
  text: z.string().min(1).max(1200),
  /** Numéros des affirmations du dossier (« A1 »). */
  refs: z.array(z.string()).max(8),
  /** Extrait mot pour mot d'une source, quand aucune affirmation ne couvre le passage. */
  quote: z.string().max(800).nullable(),
});
export type DraftPassage = z.infer<typeof DraftPassage>;

/** Formes de schéma que l'app sait dessiner. */
export const FigureKind = z.enum(["steps", "cycle", "compare", "scale", "layers", "branches"]);
export const FigureIcon = z.enum([
  "person", "team", "robot", "brain", "message", "book", "file", "folder", "database", "box", "truck", "tool", "key", "lock",
  "shield", "clock", "gauge", "money", "search", "filter", "map", "target", "repeat", "warning", "check", "stop", "kitchen", "building",
]);
export type FigureIcon = z.infer<typeof FigureIcon>;

const FigureNode = z.object({
  icon: FigureIcon,
  label: z.string().min(1).max(80),
  detail: z.string().max(240).nullable(),
  /** L'équivalent de cet élément dans l'analogie de la partie. */
  everyday: z.string().max(100).nullable(),
  /** Colonne de l'élément, pour « compare ». */
  group: z.string().max(80).nullable(),
});
/** Un schéma décrit en données : l'app le dessine, le modèle n'écrit ni image ni code. */
const FigureShape = z.object({
  kind: FigureKind,
  title: z.string().min(1).max(160),
  nodes: z.array(FigureNode).min(2).max(8),
  /** Ce qu'il faut remarquer en regardant le schéma. */
  caption: z.string().min(1).max(400),
});
const Analogy = z.object({ text: z.string().min(1).max(900), limit: z.string().min(1).max(500) });

export const CourseDraft = z.object({
  objectives: z.array(z.string().min(1).max(300)).min(2).max(5),
  why: z.array(DraftPassage).min(1).max(4),
  concept: z.array(z.object({
    heading: z.string().min(1).max(120),
    passages: z.array(DraftPassage.extend({ example: z.string().max(1500).nullable() })).min(1).max(8),
    analogy: Analogy,
    figure: FigureShape.extend({ refs: DraftPassage.shape.refs, quote: DraftPassage.shape.quote }),
  })).min(1).max(6),
  beforeAfter: z.array(DraftPassage.extend({ before: z.string().min(1).max(600) })).max(4),
  pitfalls: z.array(DraftPassage).max(6),
  essentials: z.array(DraftPassage).min(3).max(5),
});
/** Le même format, limité à quelques parties. */
export const shortDraft = (parts: number) => CourseDraft.extend({ concept: CourseDraft.shape.concept.element.array().min(1).max(parts) });
export type CourseDraft = z.infer<typeof CourseDraft>;

export const Proof = z.object({
  claimIds: z.array(z.string()),
  quote: z.object({ itemId: z.string(), text: z.string() }).nullable(),
});
/** Preuves contrôlées d'un passage ou d'un schéma. */
export type Proof = z.infer<typeof Proof>;

/** Un schéma contrôlé : il a toujours au moins une preuve. */
export const Figure = FigureShape.merge(Proof).extend({
  /** Dépassé, et repris par une partie plus récente : plus signalé. */
  merged: z.boolean().optional(),
  /** Le Vérificateur n'a pas trouvé dans les preuves ce que le schéma affirme. */
  doubt: z.boolean().optional(),
});
export type Figure = z.infer<typeof Figure>;

/** Un passage contrôlé. Sans affirmation ni extrait, il s'affiche « Sans source ». */
const Passage = Proof.extend({
  text: z.string(),
  example: z.string().nullable().default(null),
  before: z.string().nullable().default(null),
  /** Le Vérificateur n'a pas trouvé dans les preuves ce que le passage affirme. */
  doubt: z.boolean().optional(),
  /** Instant où une mise à jour l'a écrit, sans réécrire le reste du cours. */
  at: z.string().optional(),
  /** Ce qu'il disait avant, avec ses preuves : il y revient si elles redeviennent sûres. */
  was: Proof.extend({ text: z.string(), example: z.string().nullable(), before: z.string().nullable() }).nullable().optional(),
  /** Dépassé, et son remplacement est déjà dit ailleurs : absent de la lecture tant que sa preuve n'est pas redevenue sûre. */
  merged: z.boolean().optional(),
});
export type Passage = z.infer<typeof Passage>;

/** Format JSON de la colonne lesson.course. */
export const Course = z.object({
  objectives: z.array(z.string()),
  why: z.array(Passage),
  concept: z.array(z.object({ heading: z.string(), passages: z.array(Passage), analogy: Analogy.nullable(), figure: Figure.nullable(),
    /** Instant où une mise à jour a ajouté cette partie. */
    at: z.string().optional() })),
  beforeAfter: z.array(Passage),
  pitfalls: z.array(Passage),
  essentials: z.array(Passage),
  /** Version du prompt qui a relu le cours, ou null s'il n'a pas été relu. */
  reviewed: z.string().nullable().optional(),
});
export type Course = z.infer<typeof Course>;

/** Espaces insécables du français, pour ne pas laisser un « » ou un « : » seul en début de ligne. Exemples et extraits restent intacts. */
export function frenchSpaces<T>(value: T): T {
  if (typeof value === "string") return value.replace(/« /g, "«\u00a0").replace(/ ([»:;?!])/g, "\u00a0$1") as T;
  if (Array.isArray(value)) return value.map(frenchSpaces) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "example" || k === "quote" ? v : frenchSpaces(v)])) as T;
}

/** Tout ce qui porte des preuves, dans l'ordre d'affichage. */
export const allProofs = (c: Course): Proof[] => [
  ...c.why, ...c.concept.flatMap((p) => [...(p.figure ? [p.figure] : []), ...p.passages]), ...c.beforeAfter, ...c.pitfalls, ...c.essentials,
];
export const allPassages = (c: Course): Passage[] =>
  [...c.why, ...c.concept.flatMap((p) => p.passages), ...c.beforeAfter, ...c.pitfalls, ...c.essentials];
