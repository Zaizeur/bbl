// Mesure des liens manquants. Usage : node lanceur.mjs taches.json [--max N]
// Reprend où il s'est arrêté. S'arrête à +3 points de quota hebdo, à 87 % de la fenêtre de 5 h (limite 90 %), ou si l'abonnement est à sa limite.
import { spawn, execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [file, ...rest] = process.argv.slice(2);
const max = rest.includes("--max") ? Number(rest[rest.indexOf("--max") + 1]) : Infinity;
const dir = path.dirname(path.resolve(process.argv[1]));
const out = path.join(dir, "resultats", "resultats.jsonl");
const stateFile = path.join(dir, "resultats", "quota.json");
fs.mkdirSync(path.dirname(out), { recursive: true });

const MAX_POINTS = 0.03, MAX_WEEK = 1, MAX_5H = 0.87, PARALLEL = 3, TIMEOUT = 5 * 60_000;

// Jamais de clé API ni de réglages de la session appelante : uniquement l'abonnement connecté.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^ANTHROPIC_/i.test(k) && !/^CLAUDECODE$/i.test(k) && !(/^CLAUDE_CODE_/i.test(k) && !/^CLAUDE_CODE_GIT_BASH_PATH$/i.test(k))));
env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
if (process.env.PILOTE_BASE_URL) { env.ANTHROPIC_BASE_URL = process.env.PILOTE_BASE_URL; env.CLAUDE_CODE_OAUTH_TOKEN = "dummy"; } // essai à blanc

function findClaude() {
  if (process.env.PILOTE_CLAUDE) return process.env.PILOTE_CLAUDE;
  const lines = execFileSync(process.platform === "win32" ? "where" : "which", ["claude"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
  return lines.find((l) => /\.exe$/i.test(l)) ?? (process.platform === "win32" ? null : lines[0]);
}
const bin = findClaude();
if (!bin) { console.log("ARRET: claude.exe introuvable"); process.exit(1); }

const read = (f) => fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const done = new Set(read(out).filter((r) => r.status !== "timeout" && r.status !== "limit").map((r) => r.id));
const spec = JSON.parse(fs.readFileSync(file, "utf8"));
const jobs = spec.jobs.map((j) => ({ ...j, system: spec.system, schema: spec.schema, input: spec.inputs[j.input] })).filter((j) => !done.has(j.id)).slice(0, max);
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { base: null, last: null, five: null };
let stop = null, blind = 0;

function run(job) {
  return new Promise((resolve) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bbl-pilote-"));
    const cwd = path.join(tmp, "vide"); fs.mkdirSync(cwd);
    const sys = path.join(tmp, "system.md"); fs.writeFileSync(sys, job.system);
    const t0 = Date.now();
    const p = spawn(bin, ["-p", "--model", job.model, "--effort", job.effort, "--output-format", "stream-json", "--verbose",
      "--json-schema", JSON.stringify(job.schema), "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--system-prompt-file", sys],
      { cwd, env, windowsHide: true });
    let so = "", se = "", late = false;
    const timer = setTimeout(() => { late = true; try { process.platform === "win32" ? execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: "ignore" }) : p.kill("SIGKILL"); } catch {} }, TIMEOUT);
    p.stdout.on("data", (d) => (so += d)); p.stderr.on("data", (d) => (se += d));
    p.on("error", (e) => (se += String(e)));
    p.stdin.on("error", () => {}); p.stdin.end(job.input);
    p.on("close", (code) => {
      clearTimeout(timer); fs.rmSync(tmp, { recursive: true, force: true });
      const ev = so.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      const init = ev.find((e) => e.type === "system" && e.subtype === "init");
      const r = ev.find((e) => e.type === "result");
      const w = ev.filter((e) => e.type === "rate_limit_event").map((e) => e.rate_limit_info).at(-1);
      const status = late ? "timeout" : r?.api_error_status === 429 ? "limit" : r && !r.is_error && r.structured_output ? "ok" : "error";
      resolve({ id: job.id, status, code, output: r?.structured_output ?? null, error: status === "ok" ? null : (r?.result || r?.errors || se.slice(0, 500)),
        subtype: r?.subtype, modelUsage: r?.modelUsage, costUSD: r?.total_cost_usd, turns: r?.num_turns, ms: Date.now() - t0,
        keySource: init?.apiKeySource, model: init?.model, cli: init?.claude_code_version, windows: w?.unifiedWindows ?? null, overage: w?.isUsingOverage ?? null, at: new Date().toISOString() });
    });
  });
}

function judge(r) {
  if (r.status === "limit") stop = `limite atteinte : ${r.error}`;
  if (r.keySource && r.keySource !== "none") stop = `une clé API est utilisée (${r.keySource}) : on n'appelle pas`;
  if (r.overage) stop = "crédits payants en cours d'utilisation";
  const week = r.windows?.seven_day?.utilization, five = r.windows?.five_hour?.utilization;
  if (week == null) { if (++blind >= 3) stop ??= "quota non lisible sur 3 appels"; return; }
  blind = 0; state.base ??= week; state.last = Math.max(week, state.last ?? 0); state.five = five;
  if (week - state.base >= MAX_POINTS) stop ??= "plafond de 3 points hebdo de plus atteint";
  if (week >= MAX_WEEK) stop ??= "usage hebdomadaire à 100 %";
  if (five >= MAX_5H) stop ??= `fenêtre de 5 h à ${Math.round(five * 100)} %, reprise ${new Date(r.windows.five_hour.resetsAt * 1000).toLocaleString()}`;
}

let i = 0, n = 0, bad = 0, cost = 0;
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (i < jobs.length && !stop) {
    const r = await run(jobs[i++]);
    console.log(r.id, r.status, r.model, JSON.stringify(r.output ?? r.error));
    fs.appendFileSync(out, JSON.stringify(r) + "\n"); judge(r);
    fs.writeFileSync(stateFile, JSON.stringify(state));
    n++; cost += r.costUSD ?? 0; if (r.status !== "ok") { bad++; if (bad >= 8 && bad > n / 3) stop ??= "trop d'erreurs"; }
    if (n % 25 === 0) console.log(`${n}/${jobs.length} erreurs=${bad} hebdo=${state.last} 5h=${state.five}`);
  }
}));
console.log(JSON.stringify({ fichier: path.basename(file), faits: n, restants: jobs.length - n, erreurs: bad, equivalentUSD: +cost.toFixed(2), quotaDebut: state.base, quotaFin: state.last, cinqHeures: state.five, arret: stop }));
