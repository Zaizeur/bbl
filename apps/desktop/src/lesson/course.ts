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

export const CourseDraft = z.object({
  objectives: z.array(z.string().min(1).max(300)).min(2).max(5),
  why: z.array(DraftPassage).min(1).max(4),
  concept: z.array(z.object({
    heading: z.string().min(1).max(120),
    passages: z.array(DraftPassage.extend({ example: z.string().max(1500).nullable() })).min(1).max(6),
  })).min(1).max(6),
  beforeAfter: z.array(DraftPassage.extend({ before: z.string().min(1).max(600) })).max(4),
  pitfalls: z.array(DraftPassage).max(6),
  essentials: z.array(DraftPassage).min(3).max(5),
});
export type CourseDraft = z.infer<typeof CourseDraft>;

/** Un passage contrôlé. Sans affirmation ni extrait, il s'affiche « Sans source ». */
const Passage = z.object({
  text: z.string(),
  claimIds: z.array(z.string()),
  quote: z.object({ itemId: z.string(), text: z.string() }).nullable(),
  example: z.string().nullable().default(null),
  before: z.string().nullable().default(null),
});
export type Passage = z.infer<typeof Passage>;

/** Format JSON de la colonne lesson.course. */
export const Course = z.object({
  objectives: z.array(z.string()),
  why: z.array(Passage),
  concept: z.array(z.object({ heading: z.string(), passages: z.array(Passage) })),
  beforeAfter: z.array(Passage),
  pitfalls: z.array(Passage),
  essentials: z.array(Passage),
});
export type Course = z.infer<typeof Course>;

export const allPassages = (c: Course): Passage[] =>
  [...c.why, ...c.concept.flatMap((p) => p.passages), ...c.beforeAfter, ...c.pitfalls, ...c.essentials];
