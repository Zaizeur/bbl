import { isUnsafe } from "../lesson/lessons";
import type { Dossier } from "../lesson/dossier";
import { Course, type Passage } from "../lesson/course";
import type { Bench, Metrics, Score } from "./bench";

/** Deux points d'écart peuvent venir du hasard : un seul essai, deux points par ligne du banc. */
const NOISE = 2;
/** En deçà de 20 % d'écart, un coût ne départage pas deux techniques. */
const CHEAPER = 1.2;

export interface Measured {
  skill: string;
  metrics: Metrics;
}

const percent = (n: number) => `${Math.round(n * 100)} %`;

/** Ce que les deux mesures « après » permettent de dire, sans rien ajouter. */
export function verdict(mine: Measured, other: Measured, bench: Bench): string[] {
  const answers = (s: Score) => Math.round(s.score * bench.size * 2);
  const [a, b] = [mine.metrics.after, other.metrics.after];
  const gap = answers(a) - answers(b);
  const [best, worst] = gap > 0 ? [mine, other] : [other, mine];
  const lines = [Math.abs(gap) <= NOISE
    ? `Justesse : pas de différence nette (${percent(a.score)} contre ${percent(b.score)}).`
    : `Justesse : préfère « ${best.skill} » (${percent(best.metrics.after.score)} contre ${percent(worst.metrics.after.score)}).`];
  for (const [label, unit, key] of [["Coût", "tokens", "tokens"], ["Vitesse", "secondes", "seconds"]] as const) {
    const [x, y] = [a[key], b[key]];
    if (x === null || y === null || x <= 0 || y <= 0 || Math.max(x, y) < Math.min(x, y) * CHEAPER) continue;
    const [low, high] = x < y ? [mine, other] : [other, mine];
    lines.push(`${label} : préfère « ${low.skill} » (${low.metrics.after[key]} ${unit} contre ${high.metrics.after[key]}).`);
  }
  for (const m of [mine, other]) {
    if (answers(m.metrics.after) <= answers(m.metrics.before)) lines.push(`« ${m.skill} » n’a pas amélioré ${bench.work} sur ces ${bench.items}.`);
  }
  return lines;
}

export interface Usage {
  why: string[];
  pitfalls: string[];
}

/** Ce que le cours dit de l'usage d'une compétence : passages sourcés, non mis en doute et encore sûrs. */
export function courseUsage(json: string, d: Dossier): Usage | null {
  let course: Course;
  try {
    course = Course.parse(JSON.parse(json));
  } catch {
    return null;
  }
  const sure = (list: Passage[]) => list.filter((p) => (p.claimIds.length > 0 || p.quote !== null) && !p.doubt && !isUnsafe(p, d)).map((p) => p.text);
  const usage = { why: sure(course.why), pitfalls: sure(course.pitfalls) };
  return usage.why.length + usage.pitfalls.length > 0 ? usage : null;
}
