import type { LlmRoute, LlmUsage, Provider } from "@bbl/contracts";
import { z } from "zod";

export const JUDGE_PROMPT_VERSION = "relation_judge@1";

export const JUDGE_SYSTEM_PROMPT = `Tu es le Juge de relations de BBL. On te donne deux affirmations sur l'IA, une ANCIENNE et une NOUVELLE, avec leurs dates.
Dis comment la NOUVELLE se situe par rapport à l'ANCIENNE, en JSON :
- "same" : elles disent la même chose ;
- "refines" : la nouvelle précise ou complète l'ancienne sans la contredire (autre contexte, autre version, détail en plus) ;
- "contradicts" : elles ne peuvent pas être vraies en même temps, dans le même contexte ;
- "replaces" : la nouvelle annonce un changement qui rend l'ancienne périmée (nouvelle version, nouveau prix, fonction retirée) ;
- "unrelated" : elles parlent de choses différentes.
Dans le doute entre "contradicts" et "refines", choisis "refines". evidence : une phrase en français qui justifie ton choix.`;

export const Judgement = z.object({
  relation: z.enum(["same", "refines", "contradicts", "replaces", "unrelated"]),
  evidence: z.string().min(1).max(300),
});
export type Judgement = z.infer<typeof Judgement>;

export interface JudgedPair {
  newId: string;
  oldId: string;
  judgement: Judgement;
}

type Side = { id: string; text: string; date: string | null };

export function judgeInput(oldC: Side, newC: Side): string {
  return `ANCIENNE (${oldC.date ?? "date inconnue"}) : ${oldC.text}\nNOUVELLE (${newC.date ?? "date inconnue"}) : ${newC.text}`;
}

/** Juge chaque paire, 3 appels simultanés au plus. S'arrête à la première limite d'abonnement. */
export async function judgePairs(
  pairs: { old: Side; fresh: Side }[], deps: { provider: Provider; route: LlmRoute; concurrency?: number },
): Promise<{ judged: JudgedPair[]; usage: LlmUsage[]; rateLimited?: { resumeAt?: string } }> {
  const judged: JudgedPair[] = [];
  const usage: LlmUsage[] = [];
  let rateLimited: { resumeAt?: string } | undefined;
  let next = 0;
  const worker = async () => {
    while (next < pairs.length && !rateLimited) {
      const { old, fresh } = pairs[next++]!;
      const res = await deps.provider.call({
        agent: "relation_judge", promptVersion: JUDGE_PROMPT_VERSION, route: deps.route,
        systemPrompt: JUDGE_SYSTEM_PROMPT, input: judgeInput(old, fresh), schema: Judgement,
      });
      if (res.ok) {
        usage.push(res.usage);
        judged.push({ newId: fresh.id, oldId: old.id, judgement: res.value });
      } else if (res.error === "rate_limited") rateLimited = { resumeAt: res.resumeAt };
    }
  };
  await Promise.all(Array.from({ length: Math.min(deps.concurrency ?? 3, pairs.length) }, worker));
  return { judged, usage, rateLimited };
}
