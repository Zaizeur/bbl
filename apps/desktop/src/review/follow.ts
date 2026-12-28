import { culprits, successors, type Fact } from "../lesson/changes";
import { excludedClaims, type Dossier, type DossierClaim } from "../lesson/dossier";
import { addReviewCard } from "../mastery/repo";
import type { Db } from "../queue/task-queue";
import { isExpired, Question } from "../quiz/quiz";

const DAY = 86_400_000;

/** Question écrite en code sur ce qui a changé : la personne se note elle-même, sans appel à Claude. */
const changeQuestion = (old: DossierClaim, now: Fact): Question => ({
  id: `maj-${old.id}-${now.id}`, kind: "short", level: "recall",
  question: `Un point que tu as appris n’est plus vrai : « ${old.text} » Qu’est-ce qui est vrai maintenant ?`,
  material: null,
  expected: now.text,
  criteria: ["Ta réponse donne la nouvelle version, pas l’ancienne."],
  explanation: `D’après ${now.source.slice(0, 400)}. L’ancienne version : « ${old.text} »`,
  example: "Un horaire de train qui change : garder l’ancien en tête fait rater le nouveau.",
  support: [{ text: now.text, claimIds: [now.id], quote: null }],
});

/**
 * Une carte dont le savoir a été remplacé n'est plus posée. Pour chaque point changé, une carte sur la nouvelle version prend
 * le relais, à revoir tout de suite. L'ancienne reste de côté : elle revient si le changement est annulé. Rejouable.
 */
export async function followCards(db: Db, d: Dossier, now: Date = new Date()): Promise<void> {
  const next = await successors(db, excludedClaims(d));
  if (next.size === 0) return;
  const usable = new Set(d.claims.map((c) => c.id));
  const rows = await db.all<{ question: string }>("SELECT question FROM review_card WHERE skill_id = ?", [d.skill.id]);
  const questions = rows.flatMap((r) => {
    try {
      return Question.safeParse(JSON.parse(r.question)).data ?? [];
    } catch {
      return [];
    }
  });
  const known = new Set(questions.map((q) => q.id));
  for (const old of questions.filter((q) => isExpired(q, d)).flatMap((q) => q.support.flatMap((s) => culprits(s, d)))) {
    const fact = old && next.get(old.id);
    // Un remplaçant hors de la compétence ne pourrait pas prouver la question.
    if (!old || !fact || !usable.has(fact.id)) continue;
    const question = changeQuestion(old, fact);
    if (known.has(question.id)) continue;
    known.add(question.id);
    // Notée « à revoir » hier : elle est donc due maintenant.
    await addReviewCard(db, { skillId: d.skill.id, question: JSON.stringify(question), grade: "again" }, new Date(now.getTime() - DAY));
  }
}
