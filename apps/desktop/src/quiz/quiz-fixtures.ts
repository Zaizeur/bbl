import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { LlmRequest, LlmResult, Provider } from "@bbl/contracts";
import { createClasser } from "../classer/runtime";
import type { Course } from "../lesson/course";
import type { Db } from "../queue/task-queue";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import type { QuizDraft } from "./quiz";

/** Base, cours et faux fournisseur partagés par les tests du quiz et du diagnostic. */
export const passage = (text: string, claimIds: string[]) => ({ text, claimIds, quote: null, example: null, before: null });
export const COURSE: Course = {
  objectives: ["Appliquer le cache"], why: [passage("Une transition sans preuve.", [])],
  concept: [{ heading: "Le préfixe", analogy: { text: "a", limit: "b" }, figure: null, passages: [passage("Le début du prompt est réutilisé.", ["c1"])] }],
  beforeAfter: [], pitfalls: [passage("Après cinq minutes, le cache est vide.", ["c2"])], essentials: [],
};

export function database() {
  const sqlite = new DatabaseSync(":memory:");
  for (const m of ["001_init.sql", "002_relevance_reason.sql", "003_practice.sql", "004_app_setting.sql"]) sqlite.exec(readFileSync(join(__dirname, "../../../../packages/contracts/migrations", m), "utf8"));
  const db: Db = {
    all: async <T,>(sql: string, params: (string | number | null)[]) => sqlite.prepare(sql).all(...params) as T[],
    run: async (sql, params) => void sqlite.prepare(sql).run(...params),
  };
  sqlite.exec(`
    INSERT INTO source (id, kind, domain, trust_level) VALUES ('s','manual','exemple.dev','C');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('cache','cache','Cache de prompt','models','beginner'), ('vide','vide','Sans cours','models','beginner');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('k','s','Guide','2026-12-20T10:00:00Z','texte','classified');
    INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES
      ('c1','k','Le cache réutilise un préfixe.','reuse a prefix','fact','current'),
      ('c2','k','Le cache dure cinq minutes.','a five minute lifetime','practice','to_test'),
      ('c3','k','Le cache dure une heure.','lasts one hour','fact','contested');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache','c1'), ('cache','c2'), ('cache','c3');`);
  sqlite.prepare("INSERT INTO lesson (id, skill_id, version, course, claim_ids, prompt_version, model) VALUES ('l','cache',1,?,'[\"c1\",\"c2\"]','p','m')").run(JSON.stringify(COURSE));
  return { sqlite, db };
}

export type Choice = QuizDraft["choices"][number];
export const option = (text: string, correct = false) => ({ text, correct, why: `Raison de ${text}` });
export const choice = (question: string, over: Partial<Choice> = {}): Choice => ({
  level: "apply", question, material: null, refs: ["P1"], explanation: "Le préfixe est relu.", example: "Un marque-page.",
  options: [option("Bonne piste", true), option("Piste deux"), option("Piste trois"), option("Piste quatre")], ...over,
});
export const order: QuizDraft["orders"][number] = {
  level: "analyze", question: "Remets en ordre.", material: null, refs: ["P2"], explanation: "Le temps passe.", example: "Un minuteur.",
  steps: ["écrire", "relire", "expirer"].map((text) => ({ text, why: `Place de ${text}` })),
};
export const draft = (over: Partial<QuizDraft> = {}): QuizDraft => ({ choices: ["Q1", "Q2", "Q3", "Q4"].map((q) => choice(q)), orders: [order], shorts: [], ...over });
export const OK = (value: unknown): LlmResult<never> => ({ ok: true, value: value as never, attempts: 1,
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, durationMs: 1, model: "claude-sonnet-5-6" } });

export function setup(answers: LlmResult<never>[] = [OK(draft())]) {
  const { sqlite, db } = database();
  const calls: LlmRequest<unknown>[] = [];
  const provider: Provider = {
    id: "fake", status: async () => ({ ready: true, detail: "" }),
    call: async (req) => {
      calls.push(req as LlmRequest<unknown>);
      return answers[Math.min(calls.length, answers.length) - 1]!;
    },
  };
  const classer = createClasser({
    db, provider, settings: () => DEFAULT_SETTINGS, workspace: { create: async () => null, read: async () => null, open: async () => {} }, extractPdf: async () => null,
    fetch: async () => { throw new Error("hors ligne"); }, parseHtml: () => document,
  });
  return { sqlite, db, calls, kick: classer.kick, quizzes: classer.api.quizzes, lessons: classer.api.lessons };
}
