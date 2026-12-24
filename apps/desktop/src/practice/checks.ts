import { normalizeForQuote } from "@bbl/import";
import { z } from "zod";

const Path = z.string().min(1).max(120);
const help = z.string().min(1).max(400);

/**
 * Vérifications que l'app sait faire. Le modèle en choisit une et remplit ses champs :
 * ni commande, ni script, ni expression régulière.
 */
export const Check = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"), path: Path, help,
    minWords: z.number().int().min(0).max(400),
    /** Pour chaque groupe, au moins une des formulations est présente. */
    mentions: z.array(z.array(z.string().min(1).max(80)).min(1).max(8)).max(6),
    avoids: z.array(z.string().min(1).max(80)).max(6),
  }),
  z.object({
    kind: z.literal("sections"), path: Path, help,
    headings: z.array(z.object({ title: z.string().min(1).max(80), minWords: z.number().int().min(0).max(200) })).min(1).max(8),
  }),
  z.object({
    kind: z.literal("json"), path: Path, help,
    /** « hooks.PreToolUse.0.matcher » ; equals null : le champ doit seulement exister. */
    fields: z.array(z.object({ field: z.string().min(1).max(120), equals: z.string().max(200).nullable() })).min(1).max(8),
  }),
  z.object({
    kind: z.literal("table"), path: Path, help,
    columns: z.array(z.string().min(1).max(40)).min(1).max(8),
    minRows: z.number().int().min(1).max(50),
    /** Colonnes dont chaque ligne est un nombre. */
    numeric: z.array(z.string().min(1).max(40)).max(8),
  }),
]);
export type Check = z.infer<typeof Check>;

/** Contenu des fichiers du projet, par chemin. */
export type Files = Record<string, string>;
export interface CheckResult {
  ok: boolean;
  /** Ce que la vérification regarde. */
  label: string;
  /** Ce qui manque, puis l'aide du projet ; null si la vérification passe. */
  problem: string | null;
}

const flat = (s: string) => normalizeForQuote(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const wordCount = (s: string) => s.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
const quote = (s: string) => `« ${s} »`;

/**
 * Mot ou expression entière, sans tenir compte des accents ni des majuscules : « low » n'est pas dans « slow ».
 * `inflected` accepte une terminaison en plus dès 4 lettres : « token » est dans « tokens », « résum » dans « résumer ».
 */
export function mentionsPhrase(text: string, phrase: string, inflected = false): boolean {
  const [t, p] = [flat(text), flat(phrase)];
  const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  if (!p) return false;
  const openEnd = inflected && /\p{L}{4}$/u.test(p);
  for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) {
    if (!(isWord(t[i - 1]) && isWord(p[0])) && (openEnd || !(isWord(t[i + p.length]) && isWord(p.at(-1))))) return true;
  }
  return false;
}

/** Tableau CSV : virgule, point-virgule ou tabulation (Excel en français écrit « ; »), guillemets doublés. */
export function parseCsv(raw: string): { columns: string[]; rows: Record<string, string>[] } {
  const text = raw.replace(/^\uFEFF/, "");
  const first = text.trimStart().split(/\r?\n/, 1)[0]!;
  const sep = [",", ";", "\t"].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const lines: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const row = lines.at(-1)!;
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else quoted = false;
    } else if (c === '"' && row.at(-1) === "") quoted = true;
    else if (c === sep) row.push("");
    else if (c === "\n") lines.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  const filled = lines.filter((l) => l.some((v) => v.trim()));
  const columns = (filled[0] ?? []).map((c) => flat(c));
  return { columns, rows: filled.slice(1).map((l) => Object.fromEntries(columns.map((c, i) => [c, (l[i] ?? "").trim()]))) };
}

/** « 1,250 » : milliers à l'anglaise, bien plus probable ici qu'un nombre à trois décimales. */
const thousands = /^-?[1-9]\d{0,2}(,\d{3})+$/;
/** Nombre écrit à la française ou à l'anglaise, unité courte tolérée (« 1 250 », « 3,5 s »). Null si ce n'en est pas un. */
export function toNumber(s: string): number | null {
  const m = /^[≈~]?\s*(-?\d[\d\s\u00a0\u202f]*(?:,\d{3})*(?:[.,]\d+)?)\s*[\p{L}%€$]{0,8}$/u.exec(s.trim());
  if (!m) return null;
  const n = m[1]!.replace(/\s/g, "");
  return Number(thousands.test(n) ? n.replace(/,/g, "") : n.replace(",", "."));
}

/** Texte de chaque titre Markdown, sous-titres compris. */
function sections(md: string): { title: string; body: string }[] {
  const lines = md.split(/\r?\n/);
  let fenced = false;
  const heads = lines.flatMap((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fenced = !fenced;
    const m = fenced ? null : /^(#{1,6})\s+(.*)$/.exec(l);
    return m ? [{ i, level: m[1]!.length, title: m[2]! }] : [];
  });
  return heads.map((h, n) => {
    const end = heads.slice(n + 1).find((x) => x.level <= h.level)?.i ?? lines.length;
    return { title: h.title, body: lines.slice(h.i + 1, end).join("\n") };
  });
}

function field(json: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>(
    (v, k) => (typeof v === "object" && v !== null && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined), json);
}

/** Ce qui manque dans le fichier, une ligne par défaut. */
function defects(c: Check, text: string): string[] {
  switch (c.kind) {
    case "text": return [
      ...(wordCount(text) < c.minWords ? [wordCount(text) === 0 ? "Le fichier est vide." : `${wordCount(text)} mots sur ${c.minWords} attendus.`] : []),
      ...c.mentions.filter((g) => !g.some((p) => mentionsPhrase(text, p, true))).map((g) => `Il manque ${g.map(quote).join(" ou ")}.`),
      ...c.avoids.filter((p) => mentionsPhrase(text, p)).map((p) => `${quote(p)} est encore là.`),
    ];
    case "sections": {
      const found = sections(text);
      return c.headings.flatMap((h) => {
        const matches = found.filter((x) => mentionsPhrase(x.title, h.title));
        if (matches.length === 0) return [`Il manque la partie ${quote(h.title)}.`];
        const words = Math.max(...matches.map((x) => wordCount(x.body)));
        return words < h.minWords ? [words === 0 ? `La partie ${quote(h.title)} est vide.` : `La partie ${quote(h.title)} a ${words} mots sur ${h.minWords} attendus.`] : [];
      });
    }
    case "json": {
      let json: unknown;
      try {
        json = JSON.parse(text.replace(/^\uFEFF/, ""));
      } catch {
        return ["Ce n'est pas du JSON valide : cherche une virgule ou un guillemet en trop ou en moins."];
      }
      return c.fields.flatMap(({ field: path, equals }) => {
        const v = field(json, path);
        if (v === undefined) return [`Il manque le champ ${quote(path)}.`];
        const shown = typeof v === "string" ? v : JSON.stringify(v);
        return equals !== null && shown !== equals ? [`${quote(path)} vaut ${quote(shown.slice(0, 80))}, attendu ${quote(equals)}.`] : [];
      });
    }
    case "table": {
      const { columns, rows } = parseCsv(text);
      const missing = [...new Set([...c.columns, ...c.numeric])].filter((x) => !columns.includes(flat(x)));
      if (missing.length > 0) return [`Colonne absente : ${missing.map(quote).join(", ")}.`];
      return [
        ...(rows.length < c.minRows ? [`${rows.length} ligne(s) sur ${c.minRows}.`] : []),
        ...c.columns.filter((x) => rows.some((r) => !r[flat(x)])).map((x) => `Case vide dans la colonne ${quote(x)}.`),
        ...c.numeric.filter((x) => rows.some((r) => r[flat(x)] && toNumber(r[flat(x)]!) === null)).map((x) => `La colonne ${quote(x)} doit contenir des nombres.`),
      ];
    }
  }
}

/** Annoncé avant la vérification : la personne sait ce qui est regardé. */
export function describeCheck(c: Check): string {
  switch (c.kind) {
    case "text": return `${c.path} : ${[
      c.minWords > 1 ? `au moins ${c.minWords} mots` : c.minWords === 1 ? "le fichier est rempli" : "le fichier existe",
      ...c.mentions.map((g) => `parle de ${g.map(quote).join(" ou ")}`),
      ...c.avoids.map((p) => `ne contient plus ${quote(p)}`),
    ].join(", ")}`;
    case "sections": return `${c.path} : ${c.headings.map((h) => `partie ${quote(h.title)}${h.minWords > 1 ? ` (${h.minWords} mots ou plus)` : h.minWords === 1 ? " remplie" : ""}`).join(", ")}`;
    case "json": return `${c.path} : JSON valide avec ${c.fields.map((f) => quote(f.field) + (f.equals === null ? "" : ` = ${quote(f.equals)}`)).join(", ")}`;
    case "table": return `${c.path} : tableau d'au moins ${c.minRows} ligne${c.minRows > 1 ? "s" : ""} avec ${c.columns.map(quote).join(", ")}`;
  }
}

/** Vérifie un fichier déjà lu : rien n'est exécuté. */
export function runCheck(c: Check, files: Files, problems: Record<string, string> = {}): CheckResult {
  const text = files[c.path];
  const found = text === undefined ? [problems[c.path] ?? `Le fichier ${c.path} n'existe pas encore.`] : defects(c, text);
  return { ok: found.length === 0, label: describeCheck(c), problem: found.length === 0 ? null : `${found.join(" ")} ${c.help}` };
}
