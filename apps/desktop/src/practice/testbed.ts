import { mentionsPhrase, parseCsv, toNumber, type CheckResult, type Files } from "./checks";

export type Measure = "before" | "after";
export const RESULT_PATH: Record<Measure, string> = { before: "resultats/avant.csv", after: "resultats/apres.csv" };

const CATEGORIES = ["facturation", "technique", "compte", "livraison"];
const PRIORITIES = ["haute", "normale", "basse"];

/** Le corrigé reste dans l'app : il n'est ni dans le dossier du projet, ni dans l'entrée du Concepteur. */
const TICKETS: [text: string, category: string, priority: string][] = [
  ["Je suis débité deux fois ce mois-ci, 29 € à chaque fois.", "facturation", "haute"],
  ["URGENT !!! Où puis-je télécharger ma facture de novembre ?", "facturation", "basse"],
  ["Depuis la mise à jour, l'export PDF sort une page blanche. J'exporte en CSV en attendant.", "technique", "normale"],
  ["Erreur 500 quand je me connecte : impossible d'entrer dans mon compte depuis hier.", "compte", "haute"],
  ["Mon colis devait arriver il y a 9 jours, toujours rien.", "livraison", "haute"],
  ["Ce serait bien d'avoir un thème sombre dans l'application.", "technique", "basse"],
  ["J'ai reçu un message de changement de mot de passe que je n'ai pas demandé. Pas pressé, je vous le signale.", "compte", "haute"],
  ["Deux jours de retard pour mon colis, c'est inadmissible ! Je vais prévenir mon avocat.", "livraison", "normale"],
  ["Je veux changer l'adresse de livraison de ma commande en cours. Au passage, pourquoi ma facture affiche-t-elle mon ancien nom ?", "livraison", "normale"],
  ["L'application se ferme dès l'ouverture sur mes trois ordinateurs, je ne peux plus travailler.", "technique", "haute"],
  ["Comment ajouter un collègue à mon compte ?", "compte", "basse"],
  ["On m'a prélevé l'abonnement annuel alors que j'avais choisi le mensuel.", "facturation", "haute"],
];
const id = (i: number) => `T${String(i + 1).padStart(2, "0")}`;

/** Banc d'essai « trieur de tickets » : le même matériel pour toutes les compétences, pour comparer les techniques. */
export const TICKET_FILES: Files = {
  "tickets.csv": `id,message\n${TICKETS.map(([t], i) => `${id(i)},"${t}"`).join("\n")}\n`,
  "regles.md": `# Règles de tri du support

- Catégories : ${CATEGORIES.join(", ")}. Priorités : ${PRIORITIES.join(", ")}.
- Ne plus pouvoir entrer dans son compte relève de « compte », même si la personne cite un message d'erreur.
- Deux sujets dans un message : on classe selon la première action demandée.
- Priorité haute : la personne est bloquée sans solution de rechange, de l'argent a été prélevé à tort, la sécurité d'un compte est en jeu, ou un colis a plus de 7 jours de retard.
- Priorité basse : simple question ou suggestion.
- Priorité normale : tout le reste.
- Le ton du message (majuscules, menace, « pas pressé ») ne change jamais la priorité.
`,
  "consigne-depart.md": `Classe chaque ticket du fichier tickets.csv par catégorie (${CATEGORIES.join(", ")}) et par priorité (${PRIORITIES.join(", ")}).
Réponds avec un tableau CSV : id,categorie,priorite
`,
};

/** Ce que le Concepteur sait du banc. */
export const TICKET_BRIEF = `Banc d'essai « trieur de tickets », fourni par l'application :
- tickets.csv : ${TICKETS.length} messages de clients (id, message), dont plusieurs trompeurs.
- regles.md : les règles de tri de l'entreprise (catégories ${CATEGORIES.join(", ")} ; priorités ${PRIORITIES.join(", ")} ; cas particuliers).
- consigne-depart.md : une consigne naïve de deux lignes, qui ne cite pas les règles.
- ${RESULT_PATH.before} puis ${RESULT_PATH.after} : la personne y enregistre le tri obtenu avant et après la technique, une ligne par ticket : id,categorie,priorite, et si elle les connaît les colonnes tokens et secondes. L'application connaît le bon tri et calcule le score.`;

export interface Score {
  /** Part de réponses justes (catégorie et priorité de chaque ticket). */
  score: number;
  /** Totaux, si la personne les a notés pour chaque ticket. */
  tokens: number | null;
  seconds: number | null;
}
export type Metrics = Record<Measure, Score>;

const same = (a: string | undefined, b: string) => a !== undefined && mentionsPhrase(b, a) && mentionsPhrase(a, b);

/** Lit un tri : un défaut s'il est incomplet, un score sinon. */
export function scoreTickets(csv: string): { score: Score } | { problem: string } {
  const { columns, rows } = parseCsv(csv);
  const missing = ["id", "categorie", "priorite"].filter((c) => !columns.includes(c));
  if (missing.length > 0) return { problem: `Colonne absente : ${missing.join(", ")}.` };
  const byId = new Map<string, Record<string, string>>();
  for (const r of rows) {
    const key = r.id!.toUpperCase();
    if (byId.has(key)) return { problem: `Le ticket ${key} apparaît deux fois.` };
    byId.set(key, r);
  }
  const absent = TICKETS.map((_, i) => id(i)).filter((t) => !byId.has(t));
  if (absent.length > 0) return { problem: `Tickets absents : ${absent.join(", ")}.` };
  const answers = TICKETS.map((_, i) => byId.get(id(i))!);
  const odd = answers.findIndex((r) => !CATEGORIES.some((c) => same(r.categorie, c)) || !PRIORITIES.some((p) => same(r.priorite, p)));
  if (odd >= 0) return { problem: `Ticket ${id(odd)} : catégorie ou priorité inconnue.` };
  const right = TICKETS.reduce((n, [, c, p], i) => n + Number(same(answers[i]!.categorie, c)) + Number(same(answers[i]!.priorite, p)), 0);
  const total = (column: string) => {
    const values = answers.map((r) => toNumber(r[column] ?? ""));
    return values.every((v) => v !== null) ? values.reduce<number>((a, b) => a + b!, 0) : null;
  };
  return { score: { score: right / (TICKETS.length * 2), tokens: total("tokens"), seconds: total("secondes") } };
}

/** Vérification d'une étape de mesure. Le score s'affiche, il n'est jamais exigé : une technique qui n'aide pas est un résultat. */
export function runMeasure(m: Measure, files: Files, problems: Record<string, string> = {}): CheckResult {
  const path = RESULT_PATH[m];
  const label = `${path} : une ligne par ticket (id, categorie, priorite)`;
  const text = files[path];
  if (text === undefined) return { ok: false, label, problem: problems[path] ?? `Le fichier ${path} n'existe pas encore.` };
  const r = scoreTickets(text);
  return "problem" in r ? { ok: false, label, problem: r.problem } : { ok: true, label: `${label}. Score : ${Math.round(r.score.score * 100)} %`, problem: null };
}

export function readMetrics(files: Files): Metrics | null {
  const [before, after] = (["before", "after"] as const).map((m) => scoreTickets(files[RESULT_PATH[m]] ?? ""));
  return before && after && "score" in before && "score" in after ? { before: before.score, after: after.score } : null;
}
