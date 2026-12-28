import { z } from "zod";

export const ExtractedClaim = z.object({
  // L'extrait d'abord : le modèle remplit les champs dans cet ordre, et l'affirmation doit partir de sa preuve.
  quote: z.string().min(1).max(1000),
  text: z.string().min(1).max(400),
  sort: z.enum(["fact", "practice"]),
  product: z.string().min(1).nullable(),
});
export type ExtractedClaim = z.infer<typeof ExtractedClaim>;

/** Sortie de l'Extracteur ; les typologies sont passées par l'appelant (catalogue partagé). */
export function extractorSchema(typologies: readonly [string, ...string[]]) {
  return z.object({
    summary: z.string().min(1).max(1200),
    /** Vide si le contenu n'apprend rien de vérifiable. La consigne en demande 30 au plus ; un léger dépassement ne fait pas tout perdre. */
    claims: z.array(ExtractedClaim).max(40),
    typology: z.enum(typologies),
    skill: z.object({
      existing: z.boolean(),
      slug: z.string().regex(/^[a-z0-9-]+$/),
      title: z.string().min(1).max(120),
      level: z.enum(["beginner", "intermediate", "advanced"]),
    }),
    /** Liens vers d'autres compétences existantes ; contrôlés en code (links.ts). */
    links: z.array(z.object({ slug: z.string(), relation: z.enum(["needed_first", "builds_on_this", "neighbor"]) })).max(6),
    relevance: z.object({
      profile: z.number().int().min(0).max(5),
      actionability: z.number().int().min(0).max(5),
      why: z.string().min(1).max(300),
    }),
  });
}
export type ExtractorOutput = z.infer<ReturnType<typeof extractorSchema>>;
