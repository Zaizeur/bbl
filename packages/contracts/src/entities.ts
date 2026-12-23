import { z } from "zod";

// Miroir Zod de migrations/*.sql (les noms de champs suivent le SQL en camelCase).
export const TrustLevel = z.enum(["A", "B", "C"]);
export const ClaimStatus = z.enum(["current", "contested", "obsolete", "rejected", "to_test"]);
export const SkillLevel = z.enum(["beginner", "intermediate", "advanced"]);
export const EdgeType = z.enum(["prerequisite", "neighbor", "replaces", "variant_of"]);

const Id = z.string().min(1);
const IsoDate = z.string().datetime({ offset: true });

export const Source = z.object({
  id: Id,
  kind: z.enum(["manual", "credible_catalog", "rss"]),
  url: z.string().url().nullable(),
  domain: z.string().nullable(),
  product: z.string().nullable(),
  trustLevel: TrustLevel,
  userTrusted: z.boolean(),
});

export const KnowledgeItem = z.object({
  id: Id,
  sourceId: Id,
  canonicalUrl: z.string().url().nullable(),
  title: z.string().min(1),
  author: z.string().nullable(),
  publishedAt: IsoDate.nullable(),
  importedAt: IsoDate,
  text: z.string(),
  summary: z.string().nullable(),
  typology: z.string().nullable(),
  simhash: z.string().nullable(),
  score: z.number().min(0).max(1).nullable(),
  /** « Pourquoi ça te concerne », une phrase de l'Extracteur ; null tant que le contenu n'est pas classé. */
  relevanceReason: z.string().min(1).nullable(),
  status: z.enum(["pending", "classified", "duplicate", "error"]),
});

export const Claim = z.object({
  id: Id,
  itemId: Id,
  text: z.string().min(1),
  quote: z.string().min(1),
  sort: z.enum(["fact", "practice"]),
  product: z.string().nullable(),
  status: ClaimStatus,
  supersededBy: Id.nullable(),
});

export const Skill = z.object({
  id: Id,
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  typology: z.string().min(1),
  level: SkillLevel,
  summary: z.string().nullable(),
});

export const SkillEdge = z.object({ fromId: Id, toId: Id, type: EdgeType });

export const Mastery = z.object({
  skillId: Id,
  startedAt: IsoDate.nullable(),
  quizPassedAt: IsoDate.nullable(),
  projectValidatedAt: IsoDate.nullable(),
});

export const UserProfile = z.object({
  typologies: z.array(z.string()),
  level: SkillLevel,
  tools: z.array(z.string()),
  goal: z.string().nullable(),
  language: z.literal("fr"),
});

export type Source = z.infer<typeof Source>;
export type KnowledgeItem = z.infer<typeof KnowledgeItem>;
export type Claim = z.infer<typeof Claim>;
export type ClaimStatus = z.infer<typeof ClaimStatus>;
export type Skill = z.infer<typeof Skill>;
export type SkillEdge = z.infer<typeof SkillEdge>;
export type Mastery = z.infer<typeof Mastery>;
export type UserProfile = z.infer<typeof UserProfile>;
