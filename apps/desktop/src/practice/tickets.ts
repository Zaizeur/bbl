import { readAnswers, RESULT_PATH, same, toScore, type Bench, type Scored } from "./bench";
import type { Files } from "./checks";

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

/** Banc d'essai « trieur de tickets ». */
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
const BRIEF = `Banc « tickets » (trier des messages de clients) :
- tickets.csv : ${TICKETS.length} messages de clients (id, message), dont plusieurs trompeurs.
- regles.md : les règles de tri de l'entreprise (catégories ${CATEGORIES.join(", ")} ; priorités ${PRIORITIES.join(", ")} ; cas particuliers).
- consigne-depart.md : une consigne naïve de deux lignes, qui ne cite pas les règles.
- ${RESULT_PATH.before} puis ${RESULT_PATH.after} : la personne y enregistre le tri obtenu avant et après la technique, une ligne par ticket : id,categorie,priorite, et si elle les connaît les colonnes tokens et secondes. L'application connaît le bon tri et calcule le score.`;

/** Lit un tri : un défaut s'il est incomplet, un score sinon. */
export function scoreTickets(csv: string): Scored {
  const read = readAnswers(csv, ["id", "categorie", "priorite"], TICKETS.map((_, i) => id(i)), { one: "Le ticket", absent: "Tickets absents" });
  if ("problem" in read) return read;
  const { answers } = read;
  const odd = answers.findIndex((r) => !CATEGORIES.some((c) => same(r.categorie, c)) || !PRIORITIES.some((p) => same(r.priorite, p)));
  if (odd >= 0) return { problem: `Ticket ${id(odd)} : catégorie ou priorité inconnue.` };
  const right = TICKETS.reduce((n, [, c, p], i) => n + Number(same(answers[i]!.categorie, c)) + Number(same(answers[i]!.priorite, p)), 0);
  return { score: toScore(answers, right) };
}

export const TICKET_BENCH: Bench = {
  id: "tickets", files: TICKET_FILES, brief: BRIEF, columns: "id, categorie, priorite",
  size: TICKETS.length, items: "tickets", work: "le tri", score: scoreTickets,
};
