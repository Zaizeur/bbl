import { mentionsPhrase, parseCsv, toNumber, type CheckResult, type Files } from "./checks";

export type Measure = "before" | "after";
export const RESULT_PATH: Record<Measure, string> = { before: "resultats/avant.csv", after: "resultats/apres.csv" };

export interface Score {
  /** Part de points obtenus : deux par ligne du corrigé. */
  score: number;
  /** Totaux, si la personne les a notés pour chaque ligne. */
  tokens: number | null;
  seconds: number | null;
}
export type Metrics = Record<Measure, Score>;
export type Scored = { score: Score } | { problem: string };

/** Les règles du banc n'arrivent dans le dossier qu'une fois le « avant » enregistré : un assistant qui l'ouvre les lirait. */
export const HELD_FILE = "regles.md";

/** Banc d'essai : le même matériel pour toutes les compétences qu'il sert, pour comparer les techniques. */
export interface Bench {
  /** Valeur de practice_project.testbed. */
  id: "tickets" | "documents" | "agent";
  /** Écrits dans le dossier du projet. Leurs chemins sont aussi listés dans `practice.rs`. */
  files: Files;
  /** Ce que le Concepteur sait du banc. */
  brief: string;
  /** Colonnes demandées dans les fichiers de résultats. */
  columns: string;
  /** Lignes du corrigé. */
  size: number;
  /** « tickets », « questions » : ce sur quoi on mesure. */
  items: string;
  /** « le tri », « les réponses » : ce qu'une technique améliore ou non. */
  work: string;
  score(csv: string): Scored;
}

export const same = (a: string | undefined, b: string) => a !== undefined && mentionsPhrase(b, a) && mentionsPhrase(a, b);

/** Une ligne par identifiant du corrigé, puis les totaux facultatifs : commun à tous les bancs. */
export function readAnswers(csv: string, columns: string[], ids: string[], words: { one: string; absent: string }): { answers: Record<string, string>[] } | { problem: string } {
  const table = parseCsv(csv);
  const missing = columns.filter((c) => !table.columns.includes(c));
  if (missing.length > 0) return { problem: `Colonne absente : ${missing.join(", ")}.` };
  const byId = new Map<string, Record<string, string>>();
  for (const r of table.rows) {
    const key = r.id!.toUpperCase();
    if (byId.has(key)) return { problem: `${words.one} ${key} apparaît deux fois.` };
    byId.set(key, r);
  }
  const absent = ids.filter((id) => !byId.has(id));
  if (absent.length > 0) return { problem: `${words.absent} : ${absent.join(", ")}.` };
  return { answers: ids.map((id) => byId.get(id)!) };
}

export function toScore(answers: Record<string, string>[], right: number): Score {
  const total = (column: string) => {
    const values = answers.map((r) => toNumber(r[column] ?? ""));
    return values.every((v) => v !== null) ? values.reduce<number>((a, b) => a + b!, 0) : null;
  };
  return { score: right / (answers.length * 2), tokens: total("tokens"), seconds: total("secondes") };
}

/** Vérification d'une étape de mesure. Le score s'affiche, il n'est jamais exigé : une technique qui n'aide pas est un résultat. */
export function runMeasure(bench: Bench, m: Measure, files: Files, problems: Record<string, string> = {}): CheckResult {
  const path = RESULT_PATH[m];
  const label = `${path} : une ligne par ${bench.items.replace(/s$/, "")} (${bench.columns})`;
  const text = files[path];
  if (text === undefined) return { ok: false, label, problem: problems[path] ?? `Le fichier ${path} n'existe pas encore.` };
  const r = bench.score(text);
  return "problem" in r ? { ok: false, label, problem: r.problem } : { ok: true, label: `${label}. Score : ${Math.round(r.score.score * 100)} %`, problem: null };
}

export function readMetrics(bench: Bench, files: Files): Metrics | null {
  const [before, after] = (["before", "after"] as const).map((m) => bench.score(files[RESULT_PATH[m]] ?? ""));
  return before && after && "score" in before && "score" in after ? { before: before.score, after: after.score } : null;
}
