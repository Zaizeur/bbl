// Temporaire. node assembler-2b.mjs <dossier contenant taches-2-projets.jsonl>
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const dir = process.argv[2], system = JSON.parse(fs.readFileSync(new URL("./system-2b.json", import.meta.url), "utf8"));
const text = fs.readFileSync(path.join(dir, "taches-2-projets.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  .filter((r) => /\.(D1|D2|D3|E1|E2)-/.test(r.id)).map((r) => JSON.stringify({ ...r, id: `${r.id}.b`, system }) + "\n").join("");
fs.writeFileSync(path.join(dir, "taches-2b-projets.jsonl"), text);
console.log(crypto.createHash("sha256").update(text).digest("hex").slice(0, 16));
