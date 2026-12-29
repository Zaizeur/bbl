/**
 * Joue toute la chaîne (faits, compétence, cours, relecture, quiz, projet, vidéo) avec un vrai Claude, prompts et contrôles de l'app.
 * Ignoré par défaut : `BBL_SORTIE=<dossier hors du dépôt> npx vitest run src/eval/parcours.test.ts` (BBL_HORS_LIGNE=1 : aucun appel).
 * BBL_DOSSIERS=<dossier de fichiers JSON { dossier }> : part de dossiers déjà extraits, pour comparer deux versions d'un prompt à données égales.
 * BBL_MODELE : nom exact du modèle à la place de l'alias « sonnet ».
 * Chaque réponse est gardée dans appels.jsonl : relancer reprend où on en était. Les textes des sources restent dans BBL_SORTIE.
 */
import { spawn, execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "vitest";
import { zodToJsonSchema } from "zod-to-json-schema";
import { PRESETS, type LlmRequest, type LlmResult, type Provider } from "@bbl/contracts";
import { classifyItem, importSource, sqlImportRepo } from "@bbl/import";
import { DEMO_SKILLS, TYPOLOGIES } from "../../../../packages/demo/src/demo-data";
import { runAuthor } from "../lesson/author";
import { loadDossier, type Dossier } from "../lesson/dossier";
import { runVerifier } from "../lesson/verify";
import { runDesigner } from "../practice/designer";
import type { Db } from "../queue/task-queue";
import { QUIZ_PROMPT_VERSION, QUIZ_SYSTEM_PROMPT } from "../quiz/prompt";
import { buildQuizInput, checkQuiz, QuizDraft } from "../quiz/quiz";
import { VIDEO_PROMPT_VERSION, VIDEO_SYSTEM_PROMPT } from "../video/prompt";
import { buildVideoInput, checkVideo, VideoDraft } from "../video/write";

const OUT = process.env.BBL_SORTIE!, OFFLINE = !!process.env.BBL_HORS_LIGNE;
const STAGES = (process.env.BBL_ETAPES ?? "cours,quiz,projet,video").split(",");
const REP = process.env.BBL_ESSAI ?? "1";
const URLS = process.env.BBL_URLS?.split(",") ?? ["https://modelcontextprotocol.io/docs/learn/server-concepts", "https://hamel.dev/blog/posts/llm-judge/",
  "https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/", "https://simonwillison.net/2025/Jun/13/prompt-injection-design-patterns/"];
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const LOG = path.join(OUT ?? ".", "appels.jsonl");
const MAX_CALLS = Number(process.env.BBL_MAX ?? 40), MAX_5H = Number(process.env.BBL_MAX_5H ?? 0.97);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^ANTHROPIC_/i.test(k) && !/^CLAUDECODE$/i.test(k) && !/^(VITEST|NODE_OPTIONS)/i.test(k) && !(/^CLAUDE_CODE_/i.test(k) && !/^CLAUDE_CODE_GIT_BASH_PATH$/i.test(k))));
env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
const findClaude = () => {
  const l = execFileSync(process.platform === "win32" ? "where" : "which", ["claude"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
  return l.find((x) => /\.exe$/i.test(x)) ?? l[0]!;
};

let made = 0, stop: string | null = null;
function callClaude(req: { model: string; effort: string; system: string; input: string; schema: string }): Promise<Record<string, any>> {
  return new Promise((resolve) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bbl-parcours-")), cwd = path.join(tmp, "vide"), sys = path.join(tmp, "system.md");
    fs.mkdirSync(cwd); fs.writeFileSync(sys, req.system);
    const t0 = Date.now();
    const p = spawn(findClaude(), ["-p", "--model", req.model, "--effort", req.effort, "--output-format", "stream-json", "--verbose", "--json-schema", req.schema,
      "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--system-prompt-file", sys], { cwd, env, windowsHide: true });
    let so = "", se = "", late = false;
    const timer = setTimeout(() => { late = true; try { process.platform === "win32" ? execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: "ignore" }) : p.kill("SIGKILL"); } catch { /* fini */ } }, 8 * 60_000);
    p.stdout.on("data", (d) => (so += d)); p.stderr.on("data", (d) => (se += d)); p.on("error", (e) => (se += String(e)));
    p.stdin.on("error", () => {}); p.stdin.end(req.input);
    p.on("close", () => {
      clearTimeout(timer); fs.rmSync(tmp, { recursive: true, force: true });
      const ev = so.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      const init = ev.find((e) => e.type === "system" && e.subtype === "init"), r = ev.find((e) => e.type === "result");
      const w = ev.filter((e) => e.type === "rate_limit_event").map((e) => e.rate_limit_info).at(-1);
      if (init?.apiKeySource && init.apiKeySource !== "none") stop = "clé API utilisée";
      if (w?.isUsingOverage) stop = "crédits payants";
      const five = w?.unifiedWindows?.five_hour?.utilization, week = w?.unifiedWindows?.seven_day?.utilization;
      if (five >= MAX_5H) stop ??= `fenêtre de 5 h à ${five}`;
      const status = late ? "timeout" : r?.api_error_status === 429 ? "limit" : r && !r.is_error && r.structured_output ? "ok" : "error";
      if (status === "limit") stop = "limite atteinte";
      resolve({ status, output: r?.structured_output ?? null, error: status === "ok" ? null : (r?.result || r?.errors || se.slice(0, 500)),
        model: Object.entries(r?.modelUsage ?? {}).sort((a: any, b: any) => b[1].outputTokens - a[1].outputTokens)[0]?.[0], costUSD: r?.total_cost_usd, ms: Date.now() - t0, five, week, at: new Date().toISOString() });
    });
  });
}

/** Au plus trois appels à la fois. */
let free = 3; const waiting: (() => void)[] = [];
const slot = async <T,>(f: () => Promise<T>) => {
  if (free > 0) free--; else await new Promise<void>((r) => waiting.push(r));
  try { return await f(); } finally { const n = waiting.shift(); if (n) n(); else free++; }
};

const provider = (label: string): Provider => ({
  id: "claude_code", status: async () => ({ ready: true, detail: "" }),
  async call<T>(asked: LlmRequest<T>): Promise<LlmResult<T>> {
    const req = asked.route.model === "sonnet" && process.env.BBL_MODELE ? { ...asked, route: { ...asked.route, model: process.env.BBL_MODELE as never } } : asked;
    const schema = JSON.stringify(zodToJsonSchema(req.schema, { target: "jsonSchema7", $refStrategy: "none" }));
    const key = `${req.promptVersion}.${sha([req.systemPrompt, req.input, schema, req.route.model, req.route.effort].join("\0"))}.${REP}`;
    const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    let r = log.find((x) => x.key === key && x.status === "ok");
    if (!r) {
      if (OFFLINE) return { ok: false, error: "cli_error", message: `HORS LIGNE, appel absent : ${label} ${key}` };
      r = await slot(async () => {
        if (stop || made >= MAX_CALLS) return { status: "error", error: `ARRET : ${stop ?? "plafond d'appels"}` };
        made++;
        const x = { key, label, promptVersion: req.promptVersion, route: req.route, ...(await callClaude({ ...req.route, system: req.systemPrompt, input: req.input, schema })) };
        fs.appendFileSync(LOG, JSON.stringify(x) + "\n");
        return x;
      });
      console.log(`${label} ${req.promptVersion} ${r.status} ${r.ms ?? 0} ms ${r.model ?? ""} ${r.costUSD ?? ""} 5h=${r.five} sem=${r.week} ${r.error ?? ""}`);
    }
    if (r.status !== "ok") return { ok: false, error: r.status === "limit" ? "rate_limited" : "cli_error", message: String(r.error) };
    const parsed = req.schema.safeParse(r.output);
    if (!parsed.success) return { ok: false, error: "invalid_schema", message: parsed.error.message };
    return { ok: true, value: parsed.data, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, durationMs: r.ms, model: r.model }, attempts: 1 };
  },
});

test.skipIf(!process.env.BBL_SORTIE)("parcours complet avec un vrai Claude", async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const routes = PRESETS.balanced;
  type Skill = { id: string; slug: string; title: string; n: number };
  const teach = async (s: Skill, d: Dossier) => {
    const p = provider(s.slug);
    const out: Record<string, unknown> = { skill: s, dossier: d };
    const save = () => fs.writeFileSync(path.join(OUT, `${s.slug}.json`), JSON.stringify(out, null, 1));
    let k = 0; const qid = () => `${s.slug}-q${++k}`;
    const a = await runAuthor(d, { provider: p, route: routes.author });
    if (!a.ok) { out.erreurCours = a.message; save(); console.log(s.slug, a.message); return; }
    out.retires = a.rejected;
    const v = await runVerifier(a.course, d, { provider: p, route: routes.pedagogy_verifier });
    if (!v.ok || v.refusal) { out.erreurRelecture = v.ok ? v.refusal : v.message; save(); console.log(s.slug, out.erreurRelecture); return; }
    const course = v.course;
    Object.assign(out, { course, findings: v.findings }); save();
    let project = null;
    await Promise.all([
      STAGES.includes("quiz") && (async () => {
        const r = await p.call({ agent: "author", promptVersion: QUIZ_PROMPT_VERSION, route: routes.author, systemPrompt: QUIZ_SYSTEM_PROMPT, input: buildQuizInput(course, d), schema: QuizDraft });
        out.quiz = r.ok ? checkQuiz(r.value, course, d, qid) : r.message; save();
      })(),
      STAGES.includes("projet") && (async () => {
        const r = await runDesigner(d, [], { provider: p, route: routes.designer });
        out.projet = r.ok ? r.project : r.message; if (r.ok) project = r.project; save();
      })(),
    ]);
    if (STAGES.includes("video")) {
      const r = await p.call({ agent: "author", promptVersion: VIDEO_PROMPT_VERSION, route: routes.author, systemPrompt: VIDEO_SYSTEM_PROMPT, input: buildVideoInput(course, d, project), schema: VideoDraft });
      out.video = r.ok ? checkVideo(r.value, course, d, project) : r.message; save();
    }
  };
  if (process.env.BBL_DOSSIERS) {
    const dir = process.env.BBL_DOSSIERS;
    await Promise.all(fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => {
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).dossier as Dossier;
      return teach({ id: d.skill.id, slug: path.basename(f, ".json"), title: d.skill.title, n: d.claims.length }, d);
    }));
    console.log(`FIN appels=${made} arret=${stop}`);
    return;
  }
  const sqlite = new DatabaseSync(":memory:");
  for (const m of fs.readdirSync("../../packages/contracts/migrations").sort()) sqlite.exec(fs.readFileSync(`../../packages/contracts/migrations/${m}`, "utf8"));
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  let n = 0;
  const newId = () => `id${String(++n).padStart(4, "0")}`, now = () => "2026-12-29T00:00:00.000Z";
  await db.run("INSERT OR REPLACE INTO user_profile (id, typologies, level, tools, goal) VALUES (1,?,?,?,?)",
    ['["agents_tools","prompting"]', "intermediate", '["Claude Code"]', "Me tenir à jour sur l'IA et mieux utiliser Claude Code"]);
  for (const [slug, title, typology] of DEMO_SKILLS) await db.run("INSERT INTO skill (id, slug, title, typology, level) VALUES (?,?,?,?,'intermediate')", [`s-${slug}`, slug, title, typology]);

  const items: { id: string; title: string; url: string; len: number; sha: string }[] = [];
  const textsFile = path.join(OUT, "pages.json");
  const pages: Record<string, { status: number; body: string; finalUrl: string }> = fs.existsSync(textsFile) ? JSON.parse(fs.readFileSync(textsFile, "utf8")) : {};
  for (const url of URLS) {
    const r = await importSource({ kind: "url", url }, {
      repo: sqlImportRepo(db as never), now, newId, extractPdf: async () => null,
      fetch: async (u) => pages[u] ??= await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" } }).then(async (x) => ({ status: x.status, body: await x.text(), finalUrl: x.url })),
      parseHtml: (html, u) => { const doc = new DOMParser().parseFromString(html, "text/html"); const b = doc.createElement("base"); b.href = u; doc.head.prepend(b); return doc; },
    });
    if (!("item" in r)) throw new Error(`${url} : ${JSON.stringify(r)}`);
    items.push({ id: r.item.id, title: r.item.title, url, len: r.item.text.length, sha: sha(r.item.text) });
    fs.writeFileSync(path.join(OUT, `source-${items.length}.txt`), `${r.item.title}\n${url}\n${r.item.publishedAt}\n\n${r.item.text}`);
  }
  fs.writeFileSync(textsFile, JSON.stringify(pages));
  console.log(JSON.stringify(items));

  for (const it of items) {
    const res = await classifyItem(it.id, { db: db as never, provider: provider(`classer:${it.id}`), routes, typologies: Object.keys(TYPOLOGIES) as never, newId, now, emit: () => {} });
    if (res.status !== "done") throw new Error(`${it.url} : ${JSON.stringify(res)}`);
  }
  const skills = await db.all<Skill>("SELECT s.id, s.slug, s.title, COUNT(*) AS n FROM skill s JOIN skill_claim c ON c.skill_id = s.id GROUP BY s.id ORDER BY s.slug", []);
  const etat = { items: await db.all("SELECT id, title, summary, typology, score, relevance_reason, published_at, status FROM knowledge_item", []), skills,
    claims: await db.all("SELECT c.id, c.item_id, c.text, c.quote, c.sort, c.product, c.status, c.superseded_by FROM claim c", []) , liens: await db.all("SELECT * FROM skill_edge", []) };
  fs.writeFileSync(path.join(OUT, "etat.json"), JSON.stringify(etat, null, 1));
  console.log(JSON.stringify(skills));

  await Promise.all(skills.map(async (s) => teach(s, (await loadDossier(db, s.id))!)));
  console.log(`FIN appels=${made} arret=${stop}`);
}, 3 * 60 * 60_000);
