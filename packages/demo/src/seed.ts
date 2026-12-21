import type { ClaimStatus } from "@bbl/contracts";
import { DEMO_EDGES, DEMO_SKILLS } from "./demo-data";

/** Interface minimale d'une base SQLite (node:sqlite en test, tauri-plugin-sql dans l'app). */
export interface SqlRunner {
  run(sql: string, params: (string | number | null)[]): void;
}

const NOW = "2026-12-01T10:00:00Z";

/** Statuts d'affirmations et état de maîtrise qui produisent chaque couleur de diode. */
const SETUP: Record<string, { claims: ClaimStatus[]; started: boolean; quiz: boolean; project: boolean; recall: number | null }> = {
  grey: { claims: ["current"], started: false, quiz: false, project: false, recall: null },
  blue: { claims: ["current"], started: true, quiz: true, project: false, recall: null },
  green: { claims: ["current", "current"], started: true, quiz: true, project: true, recall: 0.97 },
  yellow: { claims: ["current"], started: true, quiz: true, project: true, recall: 0.8 },
  orange: { claims: ["contested", "current"], started: true, quiz: true, project: true, recall: 0.95 },
  red: { claims: ["obsolete", "obsolete", "current"], started: true, quiz: true, project: true, recall: 0.95 },
};

/** Probabilité de rappel visée par compétence, pour que l'appelant reproduise la diode (FSRS en WS2). */
export const DEMO_RECALL = new Map<string, number | null>();

/** Remplit une base migrée avec 30 compétences couvrant les 6 couleurs de diode. Idempotent sur base vide. */
export function seedDemo(db: SqlRunner): void {
  db.run("INSERT INTO source (id, kind, url, domain, product, trust_level, user_trusted) VALUES (?,?,?,?,?,?,?)",
    ["src-demo", "credible_catalog", "https://www.anthropic.com/news", "anthropic.com", "Claude", "A", 1]);
  db.run("INSERT INTO knowledge_item (id, source_id, canonical_url, title, imported_at, text, status) VALUES (?,?,?,?,?,?,?)",
    ["item-demo", "src-demo", "https://www.anthropic.com/news", "Contenu de démonstration", NOW, "Texte de démonstration.", "classified"]);

  for (const [slug, title, typology, diode] of DEMO_SKILLS) {
    const id = `skill-${slug}`;
    const s = SETUP[diode]!;
    db.run("INSERT INTO skill (id, slug, title, typology, level, summary) VALUES (?,?,?,?,?,?)",
      [id, slug, title, typology, "intermediate", `Compétence de démonstration : ${title}.`]);
    s.claims.forEach((status, i) => {
      const claimId = `claim-${slug}-${i}`;
      db.run("INSERT INTO claim (id, item_id, text, quote, sort, product, status) VALUES (?,?,?,?,?,?,?)",
        [claimId, "item-demo", `Affirmation ${i + 1} sur ${title}.`, "Texte de démonstration.", "fact", "Claude", status]);
      db.run("INSERT INTO skill_claim (skill_id, claim_id, weight) VALUES (?,?,?)", [id, claimId, 1]);
    });
    db.run("INSERT INTO mastery (skill_id, started_at, quiz_passed_at, project_validated_at) VALUES (?,?,?,?)",
      [id, s.started ? NOW : null, s.quiz ? NOW : null, s.project ? NOW : null]);
    DEMO_RECALL.set(id, s.recall);
  }
  for (const [from, to, type] of DEMO_EDGES) {
    db.run("INSERT INTO skill_edge (from_id, to_id, type) VALUES (?,?,?)", [`skill-${from}`, `skill-${to}`, type]);
  }
}
