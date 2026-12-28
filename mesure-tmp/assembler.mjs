// Temporaire (retiré avant fusion). node assembler.mjs <dossier de sortie> <taches-2-projets de mesure-bancs> <resultats-4-conclusion6 de mesure-faits>
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const [out, oldFile, factsFile] = process.argv.slice(2);
const k = JSON.parse(fs.readFileSync(new URL("./kit.json", import.meta.url), "utf8"));
const rows = (f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const old = rows(oldFile), facts = rows(factsFile);
const job = (id, input) => ({ id, model: "claude-sonnet-5-6", effort: "high", system: k.system, input, schema: k.schema });
const jobs = [...k.D.map((id) => { const i = old.find((r) => r.id === id).input; return job(id, k.briefs + i.slice(i.indexOf("## Compétence"))); }),
  ...k.E.map((e) => job(e.id, k.briefs + e.head + facts.find((r) => r.id === e.source).output.claims.slice(0, 13).map((c, i) => `A${i + 1} ${c.text}\n   Citation : « ${c.quote} »`).join("\n") + e.tail))];
for (const [name, list] of [["taches-1-banc.jsonl", k.banc], ["taches-2-projets.jsonl", jobs]]) {
  const text = list.map((j) => JSON.stringify(j) + "\n").join("");
  fs.writeFileSync(path.join(out, name), text);
  console.log(name, crypto.createHash("sha256").update(text).digest("hex").slice(0, 16));
}
