import { arbitrate, canonicalUrl, isPastable, listConflicts, listChoices, rankWatch, runWatch, setPersonTrusted, sqlImportRepo, trustSource, untrustSource, verifyConflict, plannedCalls, watchSignals, type Choice, type Conflict, type ImportInput, type ImportResult, type TrustedSource, type Verification, type WatchResult, type WatchSource } from "@bbl/import";
import type { UserProfile } from "@bbl/contracts";
import { invoke } from "@tauri-apps/api/core";
import { openAppDb } from "../db/app-db";
import { createKeep } from "../db/keep";
import { createLessons, type Lessons } from "../lesson/lessons";
import { createPractices, type Practices, type Workspace } from "../practice/practices";
import { ClaudeCodeProvider, sqlTraceSink } from "../llm/claude-code-provider";
import { createQuizzes, type Quizzes } from "../quiz/quizzes";
import { TaskQueue, type Db, type Handler, type TaskKind } from "../queue/task-queue";
import { loadSettings, resolveRoute } from "../settings/agent-settings";
import { createVideos, type Videos } from "../video/videos";
import { readImage } from "../images/tiles";
import { attachUnattached, listImages, listUnattached, importAndQueue, listImports, listFailedLinks, queueMore, refreshImport, registerClasser, retryImport, syncProfile, type ClasserDeps, type InboxRow } from "./classer";
import { deleteImport } from "./delete";
import { submitMessage, type Submission } from "./InboxView";

/** Choix des sources ; chaque changement reclasse les contenus déjà importés et retourne leur nombre. */
export interface Trust {
  list(): Promise<{ trusted: TrustedSource[]; removedPeople: string[] }>;
  /** Null : adresse qu'on ne peut pas juger fiable. */
  add(address: string, name: string): Promise<number | null>;
  remove(key: string): Promise<number>;
  person(id: string, trusted: boolean): Promise<number>;
}

/** Ce que l'écran voit de la chaîne Classer. */
export interface Classer {
  list(): Promise<InboxRow[]>;
  trust: Trust;
  /** Lien, plusieurs liens (un par ligne) ou texte collé. */
  submit(value: string): Promise<Submission>;
  submitPdf(fileName: string, data: Uint8Array): Promise<Submission>;
  /** Relit une page déjà importée. */
  refresh(url: string): Promise<Submission>;
  /** Nouveautés des sources choisies ; rien n'est importé ni analysé. */
  /** « skip » : les adresses écartées, qui ne prennent la place de rien. */
  watch(sources: readonly WatchSource[], skip?: ReadonlySet<string>): Promise<WatchResult>;
  /** Capture d'écran : découpée ici, transcrite par la file, puis importée comme un texte. */
  submitImage(fileName: string, file: Blob): Promise<Submission>;
  /** Relance un lien abandonné ou une analyse en échec. */
  retry(id: string): Promise<void>;
  /** Lit la suite d'un contenu trop long pour avoir été lu en entier. */
  readMore(id: string): Promise<void>;
  /** Supprime un contenu importé ou un lien abandonné. */
  remove(id: string): Promise<void>;
  /** Nombre de contenus analysés qui ne sont dans aucune compétence, et leur rattrapage. */
  unattached(): Promise<number>;
  attach(): Promise<void>;
  /** Pause ou dernière panne de l'analyse, ou null. */
  notice(): string | null;
  /** File « À arbitrer ». */
  conflicts(): Promise<Conflict[]>;
  arbitrate(conflict: Conflict, choice: Choice): Promise<() => Promise<void>>;
  /** Cherche une source officielle qui tranche (un appel Claude avec accès au web, à la demande). */
  verify(conflict: Conflict): Promise<Verification>;
  /** Réponses déjà obtenues, par paire ; celles d'avant la fermeture sont reprises avec `conflicts`. */
  verification(conflict: Conflict): Verification | Promise<Verification> | undefined;
  applyVerification(conflict: Conflict, result: Verification): Promise<() => Promise<void>>;
  subscribe(listener: () => void): () => void;
  /** Cours écrits, servis par la même file. */
  lessons: Lessons;
  /** Mini-projets, servis par la même file. */
  practices: Practices;
  /** Quiz des cours, servis par la même file. */
  quizzes: Quizzes;
  /** Vidéos des cours, servies par la même file. */
  videos: Videos;
}

type Platform = Pick<ClasserDeps, "db" | "provider" | "fetch" | "parseHtml" | "extractPdf" | "settings"> & { workspace: Workspace; readImage?: typeof readImage };

const describe = (r: ImportResult) =>
  submitMessage(r.status, r.status === "unsupported" || r.status === "error" ? r.message : undefined);

/** « à 17:28 », avec le jour si ce n'est pas aujourd'hui. */
export function resumeLabel(at: Date, now: Date): string {
  const time = at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === now.toDateString() ? `à ${time}` : `${at.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })} à ${time}`;
}

const WEB_ANSWER_MS = 7 * 24 * 60 * 60_000;

/** Assemble file, gestionnaires et exécution en série à partir des accès à la plateforme. */
export function createClasser(platform: Platform, clock: { now(): number } = { now: () => Date.now() }) {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((l) => l());
  let paused: string | null = null;
  let failure: string | null = null;
  const queue = new TaskQueue(platform.db, (name, data) => {
    const resumeAt = "resumeAt" in data && data.resumeAt ? resumeLabel(new Date(data.resumeAt), new Date(clock.now())) : null;
    paused = name === "queue.paused" ? `Limite d'abonnement atteinte : reprise ${resumeAt ?? "plus tard"}.` : null;
    changed();
  }, clock);

  // La file ne garde pas la cause d'un échec : on la retient ici pour l'afficher.
  const on = (kind: TaskKind, handler: Handler) =>
    queue.on(kind, async (payload) => {
      const result = await handler(payload);
      if (result.status === "failed") failure = result.message;
      else if (result.status === "done" || result.status === "more") failure = null;
      return result;
    });
  const deps: ClasserDeps = {
    ...platform,
    queue: { on, enqueue: (kind, payload) => queue.enqueue(kind, payload) },
    newId: () => crypto.randomUUID(),
    now: () => new Date(clock.now()).toISOString(),
    emit: () => {},
  };
  registerClasser(deps);

  let running: Promise<void> | null = null;
  let again = false;
  /** Vide la file, une tâche à la fois ; un appel pendant un passage en demande un autre. */
  const kick = (): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        while (await queue.runNext()) {
          changed();
          // Limite atteinte : on attend le prochain tour, même si l'heure de reprise annoncée est déjà passée.
          if (queue.paused) return;
        }
      } while (again);
    })()
      .catch((e: unknown) => {
        failure = String(e);
      })
      .finally(() => {
        running = null;
        changed();
      });
    return running;
  };

  const run = async (input: ImportInput): Promise<Submission> => {
    const r = await importAndQueue(input, deps);
    let message = describe(r);
    if (input.kind === "url" && r.status === "imported" && new URL(r.item.canonicalUrl!).hostname === "x.com") {
      message = "Seul ce post a été lu. S'il fait partie d'un fil, colle tout le fil avec « Coller le fil complet ».";
    }
    const calls = r.status === "imported" ? plannedCalls(r.item.text) : 1;
    if (calls > 1) message = `Importé : ce contenu est long, Claude va le lire en ${calls} fois.`;
    let accepted = r.status !== "error" && r.status !== "unsupported";
    if (input.kind === "url" && r.status === "error" && r.message.startsWith("Page injoignable")) {
      await queue.enqueue("import", input);
      message = submitMessage("queued");
      accepted = true;
    }
    // L'analyse peut durer plusieurs minutes : l'écran montre le contenu sans l'attendre.
    changed();
    void kick();
    return { message, accepted };
  };

  const submit = async (value: string): Promise<Submission> => {
    const urls = [...new Set(value.trim().split(/\s*\n\s*/).filter(Boolean))];
    if (!urls.length || !urls.every((u) => /^https?:\/\/\S+$/i.test(u))) return run(toInput(value));
    if (urls.length === 1) return run({ kind: "url", url: urls[0]! });
    let failed: string | null = null;
    for (const url of urls) {
      const result = await run({ kind: "url", url });
      if (!result.accepted) failed ??= `${url} : ${result.message}`;
    }
    return failed ? { message: failed, accepted: false } : { message: `${urls.length} liens envoyés : la Boîte de réception montre où ils en sont.`, accepted: true };
  };

  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  };
  const teaching = {
    db: platform.db, provider: platform.provider, settings: platform.settings, queue, newId: deps.newId,
    kick, subscribe, changed, paused: () => paused,
  };
  const lessons = createLessons(teaching);
  const practices = createPractices({ ...teaching, workspace: platform.workspace, now: deps.now });
  const keep = createKeep(platform.db);
  const quizzes = createQuizzes({ ...teaching, keep });
  const videos = createVideos(teaching);

  // Gardées hors de l'écran et dans la base : ni changer d'écran ni fermer l'app ne fait repayer l'appel.
  const verifications = new Map<string, Verification | Promise<Verification>>();
  const pairKey = (c: Conflict) => `${c.old.id} ${c.fresh.id}`;
  const verifKey = (c: Conflict) => `web.${pairKey(c)}`;
  /** Reprend les réponses d'avant la fermeture ; au-delà d'une semaine, la page officielle a pu changer. */
  const recall = async (conflicts: Conflict[]) => {
    for (const c of conflicts) {
      if (verifications.has(pairKey(c))) continue;
      const saved = await keep.read<{ at: number; result: Verification }>(verifKey(c));
      // Une demande lancée pendant la lecture l'emporte.
      if (saved && clock.now() - saved.at < WEB_ANSWER_MS && !verifications.has(pairKey(c))) verifications.set(pairKey(c), saved.result);
    }
    return conflicts;
  };
  const verify = async (c: Conflict): Promise<Verification> => {
    const route = resolveRoute(platform.settings(), "web_verifier");
    if (!route.enabled) return { status: "disabled" };
    return verifyConflict(c, { provider: platform.provider, route, fetch: platform.fetch, parseHtml: platform.parseHtml })
      .catch((e: unknown): Verification => ({ status: "error", message: String(e) }));
  };

  const retrying = new Set<string>();
  let attaching: Promise<unknown> | null = null;
  const reclassified = async <T>(work: Promise<T>): Promise<T> => {
    const result = await work;
    changed();
    return result;
  };
  const api: Classer = {
    lessons, practices, quizzes, videos,
    trust: {
      list: () => listChoices(platform.db),
      add: async (address, name) => (await reclassified(trustSource(platform.db, address, name, deps)))?.moved ?? null,
      remove: (key) => reclassified(untrustSource(platform.db, key, deps)),
      person: (id, trusted) => reclassified(setPersonTrusted(platform.db, id, trusted, deps)),
    },
    unattached: async () => (await listUnattached(platform.db)).length,
    attach: async () => {
      // Un double clic partage le même passage, pour ne rien mettre deux fois en file.
      attaching ??= attachUnattached(platform.db, queue).finally(() => (attaching = null));
      await attaching;
      changed();
      void kick();
    },
    list: async () => [...(await listImages(platform.db)), ...(await listFailedLinks(platform.db)), ...(await listImports(platform.db))],
    retry: async (id) => {
      // Un double clic ne doit pas mettre deux fois le même contenu en file.
      if (retrying.has(id)) return;
      retrying.add(id);
      await retryImport(platform.db, queue, id).finally(() => retrying.delete(id));
      failure = null;
      changed();
      void kick();
    },
    readMore: async (id) => {
      // Un double clic ne doit pas lancer deux lectures.
      if (retrying.has(id)) return;
      retrying.add(id);
      await queueMore(platform.db, queue, id).finally(() => retrying.delete(id));
      changed();
      void kick();
    },
    remove: async (id) => {
      await deleteImport(platform.db, id, deps);
      failure = null;
      changed();
    },
    conflicts: async () => recall(await listConflicts(platform.db)),
    arbitrate: (c, choice) => arbitrate(platform.db, c.old.id, c.fresh.id, choice, deps),
    verification: (c) => verifications.get(pairKey(c)),
    verify: (c) => {
      const key = pairKey(c);
      const open = verifications.get(key);
      // Un double clic partage le même appel.
      if (open instanceof Promise) return open;
      const call = verify(c).then((result) => {
        verifications.set(key, result);
        // Seules les réponses de Claude sont gardées : une panne ou une limite se réessaie.
        if (result.status === "verified" || result.status === "inconclusive") keep.write(verifKey(c), { at: clock.now(), result });
        return result;
      });
      verifications.set(key, call);
      return call;
    },
    applyVerification: (c, r) => {
      if (r.status !== "verified") return Promise.reject(new Error("Rien de vérifié à appliquer."));
      const choice = r.verdict === "old" ? "keep_old" : r.verdict === "new" ? "adopt_new" : "both";
      return arbitrate(platform.db, c.old.id, c.fresh.id, choice, deps, { url: r.url, quote: r.quote });
    },
    submit,
    refresh: async (url) => {
      const result = await refreshImport(url, deps);
      changed();
      void kick();
      return result;
    },
    watch: async (sources, skip) => {
      const { items, errors } = await runWatch(sources, {
        fetch: platform.fetch, now: deps.now,
        parseXml: (xml) => new DOMParser().parseFromString(xml, "application/xml"),
        known: async (url) => skip?.has(url) || Boolean(await sqlImportRepo(platform.db).findItemByUrl(url)),
      });
      return { items: rankWatch(items, await watchSignals(platform.db)), errors };
    },
    submitPdf: (fileName, data) => run({ kind: "pdf", fileName, data }),
    submitImage: async (name, file) => {
      let images;
      try {
        images = await (platform.readImage ?? readImage)(file);
      } catch (e) {
        return { message: e instanceof Error ? e.message : String(e), accepted: false };
      }
      await queue.enqueue("transcribe", { jobId: deps.newId(), name, images });
      changed();
      void kick();
      return { message: submitMessage("image"), accepted: true };
    },
    notice: () => paused ?? (failure ? `Analyse en échec : ${failure}` : null),
    subscribe,
  };
  return { api, queue, kick };
}

/** Lien seul, lien YouTube ou X suivi du texte collé, ou texte libre. */
export function toInput(value: string): ImportInput {
  if (/^https?:\/\/\S+$/i.test(value)) return { kind: "url", url: value };
  const [, url, text] = /^(https?:\/\/\S+)[ \t]*\r?\n\s*([\s\S]+)$/i.exec(value) ?? [];
  if (url && text && URL.canParse(url) && isPastable(canonicalUrl(url))) return { kind: "text", url, text };
  return { kind: "text", text: value };
}

/** pdf.js n'est chargé qu'au premier PDF, avec son worker servi par l'app (CSP « self »). */
async function extractPdf(data: Uint8Array, fileName: string) {
  const [{ pdfExtractor }, pdfjs, worker] = await Promise.all([
    import("@bbl/import"), import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfExtractor(pdfjs.getDocument)(data, fileName);
}

/** Nouvelle tentative périodique : page injoignable, reprise après la limite Pro. */
const TICK_MS = 60_000;
let started: Promise<Classer> | null = null;

/** Démarre la chaîne sur la base et le cœur Rust de l'app (une seule fois). */
export function startClasser(profile: UserProfile | null): Promise<Classer> {
  started ??= openAppDb().then(async (db: Db) => {
    const provider = new ClaudeCodeProvider(invoke as never, sqlTraceSink(db.run));
    const { api, queue, kick } = createClasser({
      db, provider, settings: () => loadSettings(), extractPdf,
      fetch: (url) => invoke("http_fetch", { url }),
      parseHtml: (html) => new DOMParser().parseFromString(html, "text/html"),
      workspace: {
        create: (projectId, name, files) =>
          invoke("practice_create", { projectId, name, files: Object.entries(files).map(([path, content]) => ({ path, content })) }),
        read: (projectId, paths) => invoke("practice_read", { projectId, paths }),
        open: (projectId) => invoke("practice_open", { projectId }),
      },
    });
    if (profile) await syncProfile(db, profile);
    await queue.recover();
    void kick();
    setInterval(() => void kick(), TICK_MS);
    return api;
  });
  return started;
}
