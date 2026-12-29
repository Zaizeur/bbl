import type { BblEvents } from "@bbl/contracts";

/** Accès SQLite minimal (tauri-plugin-sql dans l'app, node:sqlite en test). */
export interface Db {
  all<T>(sql: string, params: (string | number | null)[]): Promise<T[]>;
  run(sql: string, params: (string | number | null)[]): Promise<void>;
}

/** Priorités de la spec : plus petit = plus urgent. */
export const PRIORITY = { grade: 0, review: 0, lesson: 1, quiz: 2, project: 2, video: 3, import: 4, classify: 4, transcribe: 4 } as const;
export type TaskKind = keyof typeof PRIORITY;

/**
 * Un gestionnaire doit être idempotent : il écrit son résultat d'un coup (une transaction),
 * pour qu'une tâche coupée puisse simplement être rejouée.
 */
export type HandlerResult = { status: "done" }
  /** Étape finie et enregistrée, il en reste : la tâche repart avec ses trois essais, après ce qui est plus urgent. */
  | { status: "more" }
  | { status: "rate_limited"; resumeAt?: string } | { status: "failed"; message: string };
export type Handler = (payload: unknown) => Promise<HandlerResult>;

type Emit = <K extends "queue.paused" | "queue.resumed">(name: K, data: BblEvents[K]) => void;

interface Row {
  id: string;
  kind: TaskKind;
  payload: string;
  attempts: number;
}

const BASE_BACKOFF_MS = 15 * 60_000;
const MAX_BACKOFF_MS = 2 * 60 * 60_000;
const MAX_ATTEMPTS = 3;

export class TaskQueue {
  private handlers = new Map<TaskKind, Handler>();
  private pausedUntil: number | null = null;
  private rateLimitStreak = 0;
  private pauseReason: "rate_limit" | "user_cap" | null = null;

  constructor(
    private readonly db: Db,
    private readonly emit: Emit,
    private readonly opts: { capReached?: () => Promise<boolean>; now?: () => number; newId?: () => string } = {},
  ) {}

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  on(kind: TaskKind, handler: Handler) {
    this.handlers.set(kind, handler);
  }

  async enqueue(kind: TaskKind, payload: unknown): Promise<string> {
    const id = this.opts.newId?.() ?? crypto.randomUUID();
    await this.db.run("INSERT INTO task_queue (id, kind, payload, priority, created_at) VALUES (?,?,?,?,?)", [
      id, kind, JSON.stringify(payload), PRIORITY[kind], new Date(this.now()).toISOString(),
    ]);
    return id;
  }

  /** L'utilisateur remonte une tâche en tête de file. */
  async bump(id: string) {
    await this.db.run("UPDATE task_queue SET priority = -1 WHERE id = ?", [id]);
  }

  /** Au démarrage : une tâche restée « running » a été coupée, on la rejoue. */
  async recover() {
    await this.db.run("UPDATE task_queue SET status = 'queued' WHERE status = 'running'", []);
  }

  get paused() {
    return this.pauseReason !== null;
  }

  private pause(reason: "rate_limit" | "user_cap", until: number | null, resumeAt?: string) {
    this.pauseReason = reason;
    this.pausedUntil = until;
    this.emit("queue.paused", resumeAt ? { reason, resumeAt } : { reason });
  }

  /** Exécute la tâche la plus prioritaire. Renvoie false s'il n'y avait rien à faire (ou si la file est en pause). */
  async runNext(): Promise<boolean> {
    const now = this.now();
    if (this.opts.capReached && (await this.opts.capReached())) {
      if (this.pauseReason !== "user_cap") this.pause("user_cap", null);
      return false;
    }
    if (this.pauseReason === "user_cap") {
      this.pauseReason = null;
      this.emit("queue.resumed", {});
    }
    if (this.pauseReason === "rate_limit") {
      if (this.pausedUntil !== null && now < this.pausedUntil) return false;
      this.pauseReason = null;
      this.emit("queue.resumed", {});
    }

    // Seules les tâches dont le traitement est branché sont éligibles : une autre ne bloque pas la file.
    const kinds = [...this.handlers.keys()];
    if (kinds.length === 0) return false;
    const [task] = await this.db.all<Row>(
      `SELECT id, kind, payload, attempts FROM task_queue
       WHERE status = 'queued' AND (not_before IS NULL OR not_before <= ?)
         AND kind IN (${kinds.map(() => "?").join(",")})
       ORDER BY priority, created_at LIMIT 1`,
      [new Date(now).toISOString(), ...kinds],
    );
    if (!task) return false;
    const handler = this.handlers.get(task.kind)!;

    await this.db.run("UPDATE task_queue SET status = 'running', attempts = attempts + 1 WHERE id = ?", [task.id]);
    let result: HandlerResult;
    try {
      result = await handler(JSON.parse(task.payload));
    } catch (e) {
      result = { status: "failed", message: String(e) };
    }

    if (result.status === "done") {
      this.rateLimitStreak = 0;
      await this.db.run("UPDATE task_queue SET status = 'done' WHERE id = ?", [task.id]);
    } else if (result.status === "more") {
      this.rateLimitStreak = 0;
      await this.db.run("UPDATE task_queue SET status = 'queued', attempts = 0 WHERE id = ?", [task.id]);
    } else if (result.status === "rate_limited") {
      // La limite n'est pas la faute de la tâche : on ne compte pas l'essai.
      await this.db.run("UPDATE task_queue SET status = 'queued', attempts = attempts - 1 WHERE id = ?", [task.id]);
      this.rateLimitStreak++;
      const given = result.resumeAt ? Date.parse(result.resumeAt) : NaN;
      const backoff = Math.min(BASE_BACKOFF_MS * 2 ** (this.rateLimitStreak - 1), MAX_BACKOFF_MS);
      const until = Number.isFinite(given) ? given : now + backoff;
      this.pause("rate_limit", until, new Date(until).toISOString());
    } else {
      const status = task.attempts + 1 >= MAX_ATTEMPTS ? "failed" : "queued";
      await this.db.run("UPDATE task_queue SET status = ? WHERE id = ?", [status, task.id]);
    }
    return true;
  }

  /** Vide la file tant qu'il y a du travail exécutable. */
  async drain(): Promise<number> {
    let n = 0;
    while (await this.runNext()) n++;
    return n;
  }
}
