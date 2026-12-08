import { nativeAuthHeaders, resolveApiUrl } from "../native/nativeApp";
import { deduplicateEvents, LEARNING_MODULES, legacyLearningId, periodBounds, type LearningEvent, type LearningModule } from "@shared/learning";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";

export type LearningResume = { module: LearningModule; contentId: string; title: string; at: number };
type Snapshot = {
  actorId: string | null | undefined; ready: boolean; events: LearningEvent[]; pending: LearningEvent[];
  resume: Partial<Record<LearningModule, LearningResume>>; imported: string[];
  syncing: boolean; message: string;
};
let snapshot: Snapshot = { actorId: undefined, ready: false, events: [], pending: [], resume: {}, imported: [], syncing: false, message: "" };
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> | null = null;
let pulling: Promise<void> | null = null;
let controller = new AbortController();
const listeners = new Set<() => void>();
const captures = new Set<() => void>();
const RESUME_KEY = "english:learning-resume-v1";
const localKey = (id: string | null) => `cadence:learning-v1:${id ?? "guest"}`;
const outboxPrefix = (id: string) => `cadence:learning-outbox-v1:${encodeURIComponent(id)}:`;
const outboxKey = (id: string, event: LearningEvent) => `${outboxPrefix(id)}${event.id}:${event.endedAt ?? event.occurredAt}`;
// Disk-full failures must still be eligible for immediate network synchronization.
const volatileOutbox = new Map<string, LearningEvent>();
const LEARNING_MODULE_SET = new Set<string>(LEARNING_MODULES);
const ID_RE = /^[a-zA-Z0-9:_-]{1,96}$/;

function isLearningEvent(item: unknown): item is LearningEvent {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const e = item as Record<string, unknown>;
  if (typeof e.id !== "string" || !ID_RE.test(e.id)) return false;
  if (typeof e.module !== "string" || !LEARNING_MODULE_SET.has(e.module)) return false;
  if (typeof e.contentId !== "string" || e.contentId.length < 1 || e.contentId.length > 255) return false;
  if (typeof e.title !== "string" || e.title.length < 1 || e.title.length > 255) return false;
  if (typeof e.occurredAt !== "number" || !Number.isInteger(e.occurredAt) || e.occurredAt < 0 || e.occurredAt > 8_640_000_000_000_000) return false;
  if (e.kind === "activity") {
    return (
      typeof e.endedAt === "number" &&
      Number.isInteger(e.endedAt) &&
      e.endedAt > e.occurredAt &&
      e.endedAt - e.occurredAt <= 60_000
    );
  }
  if (e.kind === "assessment") {
    if (e.module !== "translation" && e.module !== "writing" && e.module !== "listening") return false;
    if (typeof e.score !== "number" || !Number.isInteger(e.score) || e.score < 0 || e.score > 100) return false;
    if (e.verdict !== "acceptable" && e.verdict !== "needs_improvement") return false;
    if (e.details !== undefined) {
      if (!e.details || typeof e.details !== "object" || Array.isArray(e.details)) return false;
      const d = e.details as Record<string, unknown>;
      if (d.prompt !== undefined && (typeof d.prompt !== "string" || d.prompt.length > 20000)) return false;
      if (d.answer !== undefined && (typeof d.answer !== "string" || d.answer.length > 20000)) return false;
      if (d.feedback !== undefined && (typeof d.feedback !== "string" || d.feedback.length > 12000)) return false;
      if (d.kind !== undefined && d.kind !== "fresh" && d.kind !== "review") return false;
    }
    return true;
  }
  return false;
}

function validEvents(value: unknown): LearningEvent[] {
  return Array.isArray(value) ? value.filter(isLearningEvent) : [];
}
function readOutbox(id: string): LearningEvent[] {
  const prefix = outboxPrefix(id);
  const events: LearningEvent[] = [...volatileOutbox].filter(([key])=>key.startsWith(prefix)).map(([,event])=>event);
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (key?.startsWith(prefix)) { try { events.push(...validEvents([JSON.parse(localStorage.getItem(key) ?? "null")])); } catch { /* Ignore damaged cache entries. */ } }
  }
  return deduplicateEvents(events);
}
export const learningSnapshot = () => snapshot;
export const subscribeLearning = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const captureLearningOwner = () => generation;
export const isLearningOwnerCurrent = (owner: number) => owner === generation && snapshot.ready;
export const registerLearningCapture = (flush: () => void) => { captures.add(flush); return () => { captures.delete(flush); }; };

function publish(patch: Partial<Snapshot>, persist = true) {
  snapshot = { ...snapshot, ...patch };
  if (persist && snapshot.ready) {
    try {
      const cutoff = Date.now() - 45 * 86_400_000;
      const saved = JSON.parse(localStorage.getItem(localKey(snapshot.actorId ?? null)) ?? "{}") as Partial<Snapshot> | null;
      const events = deduplicateEvents([...snapshot.events, ...validEvents(saved?.events)]);
      const pending = snapshot.actorId ? readOutbox(snapshot.actorId) : [];
      snapshot = { ...snapshot, events: deduplicateEvents([...events, ...pending]), pending };
      // Pending events have immutable per-event keys. Two tabs cannot overwrite each other's queue.
      const cached = { ...snapshot, pending: [], syncing: false, events: snapshot.events.filter(event => (event.endedAt ?? event.occurredAt) >= cutoff) };
      localStorage.setItem(localKey(snapshot.actorId ?? null), JSON.stringify(cached));
    } catch { snapshot = { ...snapshot, message: "本机缓存空间不足，请保持联网完成同步。" }; }
  }
  listeners.forEach(listener => listener());
}

export function setLearningUser(actorId: string | null | undefined) {
  if (snapshot.ready && snapshot.actorId === actorId) return;
  captures.forEach(flush => flush());
  generation++; controller.abort(); controller = new AbortController();
  if (timer) clearTimeout(timer);
  timer = undefined; flushing = null; pulling = null;
  let saved: Partial<Snapshot> = {};
  if (actorId !== undefined) {
    try { saved = JSON.parse(localStorage.getItem(localKey(actorId)) ?? "{}") as Partial<Snapshot>; } catch { /* New local workspace. */ }
  }
  snapshot = { actorId, ready: actorId !== undefined, events: [], pending: [], resume: {}, imported: [], syncing: false, message: "" };
  if (actorId !== undefined) {
    snapshot.events = validEvents(saved?.events);
    try {
      if (actorId) for (const event of validEvents(saved?.pending)) localStorage.setItem(outboxKey(actorId,event),JSON.stringify(event));
      snapshot.pending = actorId ? readOutbox(actorId) : [];
    } catch { snapshot.pending = validEvents(saved?.pending); snapshot.message = "本机缓存空间不足，请保持联网完成同步。"; }
    snapshot.events = deduplicateEvents([...snapshot.events, ...snapshot.pending]);
    snapshot.imported = Array.isArray(saved?.imported) ? saved.imported.filter(item=>typeof item==="string") : [];
    snapshot.resume = saved?.resume ?? {};
    try {
      const remoteResume = JSON.parse(workspaceStorage.getItem(RESUME_KEY) ?? "{}") as Snapshot["resume"];
      for (const [key, value] of Object.entries(remoteResume)) if (value && value.at > (snapshot.resume[key as LearningModule]?.at ?? 0)) snapshot.resume[key as LearningModule] = value;
    } catch { /* A missing resume record does not block learning. */ }
  }
  publish({}, false);
  if (actorId) { scheduleSync(); void refreshLearningEvents(); }
  if (actorId !== undefined) void importLegacyLearning();
}

export function rememberLearningResume(module: LearningModule, contentId: string, title: string) {
  if (!snapshot.ready || !contentId || !title) return;
  const resume = { ...snapshot.resume, [module]: { module, contentId, title, at: Date.now() } };
  publish({ resume });
  workspaceStorage.setItem(RESUME_KEY, JSON.stringify(resume));
}

export function recordLearningEvent(event: LearningEvent, owner = generation) {
  if (!isLearningOwnerCurrent(owner)) return;
  const existing = snapshot.events.find(item => item.id === event.id);
  if (existing?.kind === "assessment") return;
  const events = deduplicateEvents([...snapshot.events, event]);
  const pending = snapshot.actorId ? deduplicateEvents([...snapshot.pending, event]) : [];
  if (snapshot.actorId) {
    const key = outboxKey(snapshot.actorId,event);
    try { localStorage.setItem(key,JSON.stringify(event)); volatileOutbox.delete(key); }
    catch { volatileOutbox.set(key,event); publish({message:"本机缓存空间不足，请保持联网完成同步。"},false); }
  }
  publish({ events, pending });
  if (snapshot.actorId) scheduleSync();
}

export function recordLearningAssessment(event: Omit<LearningEvent, "kind">, owner: number) {
  recordLearningEvent({ ...event, kind: "assessment", title: event.title.slice(0,255),
    contentId: event.contentId.slice(0,255), score: Math.round(Math.max(0,Math.min(100,event.score ?? 0))),
    details: event.details ? { ...event.details, prompt: event.details.prompt?.slice(0,20000), answer: event.details.answer?.slice(0,20000), feedback: event.details.feedback?.slice(0,12000) } : undefined,
  }, owner);
}
function scheduleSync(delay = 2000) {
  if (timer || !snapshot.actorId || !snapshot.pending.length) return;
  timer = setTimeout(() => { timer = undefined; void flushLearningEvents(); }, delay);
}

export function flushLearningEvents(keepalive = false): Promise<void> {
  if (flushing) return flushing;
  if (!snapshot.actorId || !snapshot.pending.length) return Promise.resolve();
  const owner = generation, actorId = snapshot.actorId, signal = controller.signal;
  const job = Promise.resolve().then(async () => {
    if (!isLearningOwnerCurrent(owner)) return;
    publish({ syncing: true }, false);
    try {
      while (isLearningOwnerCurrent(owner) && snapshot.pending.length) {
        const batch: LearningEvent[] = [];
        for (const event of snapshot.pending.slice(0,50)) {
          const bytes = new TextEncoder().encode(JSON.stringify({ actorId, events: [...batch,event] })).length;
          if (bytes > (keepalive ? 58_000 : 220_000) && batch.length) break;
          if (keepalive && bytes > 58_000) return;
          batch.push(event);
        }
        const response = await fetch(resolveApiUrl("/api/learning/events"), {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", ...nativeAuthHeaders() },
          body: JSON.stringify({ actorId, events: batch }),
          signal,
          keepalive,
        });
        if (!response.ok) throw new Error(response.status === 409 ? "账号已切换，记录仍保留在原账号，请刷新页面。" : response.status === 401 ? "登录已过期，学习记录已暂存本机。" : "学习记录已暂存本机，联网后会自动同步。");
        if (!isLearningOwnerCurrent(owner)) return;
        // Remove only acknowledged versions. A newer checkpoint uses a different key.
        for (const event of batch) {
          const prefix = `${outboxPrefix(actorId)}${event.id}:`;
          const keys: string[] = [];
          for (let index=0;index<localStorage.length;index++) { const key=localStorage.key(index); if(key?.startsWith(prefix) && Number(key.slice(prefix.length)) <= (event.endedAt ?? event.occurredAt)) keys.push(key); }
          for (const key of keys) localStorage.removeItem(key);
          for (const key of volatileOutbox.keys()) if(key.startsWith(prefix) && Number(key.slice(prefix.length)) <= (event.endedAt ?? event.occurredAt)) volatileOutbox.delete(key);
        }
        publish({ pending: readOutbox(actorId), message: "" });
        if (keepalive) break;
      }
    } catch (error) {
      if (isLearningOwnerCurrent(owner) && !signal.aborted) publish({ message: error instanceof Error ? error.message : "学习记录已暂存本机。" });
    } finally {
      if (isLearningOwnerCurrent(owner)) publish({ syncing: false }, false);
      if (flushing === job) { flushing = null; scheduleSync(snapshot.message ? 30_000 : 2000); }
    }
  });
  flushing = job;
  return job;
}

export function refreshLearningEvents(): Promise<void> {
  if (pulling) return pulling;
  if (!snapshot.actorId) return Promise.resolve();
  const owner = generation, actorId = snapshot.actorId, signal = controller.signal;
  const now = Date.now(), from = Math.min(periodBounds(now,"week").start, periodBounds(now,"month").start);
  const job = Promise.resolve().then(async () => {
    try {
      const remote: LearningEvent[] = [];
      let cursor: string | null = null;
      do {
        const query = new URLSearchParams({ from: String(from), until: String(now + 300_000) });
        if (cursor) query.set("cursor",cursor);
        const response = await fetch(resolveApiUrl(`/api/learning/events?${query}`), {
          credentials: "include",
          headers: { "X-Learning-User": actorId, ...nativeAuthHeaders() },
          signal,
        });
        if (!response.ok) throw new Error("云端统计暂未同步，当前显示本机已保存的记录。");
        const result = await response.json() as { events: LearningEvent[]; nextCursor: string | null };
        if (!isLearningOwnerCurrent(owner)) return;
        remote.push(...result.events); cursor = result.nextCursor;
      } while (cursor);
      if (!isLearningOwnerCurrent(owner)) return;
      const resume = { ...snapshot.resume };
      for (const event of remote) {
        const at = event.endedAt ?? event.occurredAt;
        if (at > (resume[event.module]?.at ?? 0)) resume[event.module] = { module: event.module, contentId: event.contentId, title: event.title, at };
      }
      publish({ events: deduplicateEvents([...remote,...snapshot.events,...snapshot.pending]), resume, message: snapshot.pending.length ? snapshot.message : "" });
    } catch (error) {
      if (isLearningOwnerCurrent(owner) && !signal.aborted) publish({ message: error instanceof Error ? error.message : "当前显示本机已保存的记录。" });
    } finally { if (pulling === job) pulling = null; }
  });
  pulling = job; return job;
}

async function importLegacyLearning() {
  const owner = generation;
  type Legacy = { completedAt?: number; createdAt?: number; learningEventId?:string; learningAt?:number; learningScore?:number; topic?: {id:string;title:string}; article?: {id:string;title:string}; draft?:string; answer?:string;
    question?:{sentence:{id:string;en:string};kind?:"fresh"|"review"}; evaluation?:{totalScore?:number;score?:number;verdict?:LearningEvent["verdict"];feedback?:string}; attempts?:Legacy[] };
  const read = (key: string) => { try { return JSON.parse(workspaceStorage.getItem(key) ?? "null") as unknown; } catch { return null; } };
  const translationReports = read("english:reports-v3");
  const current = read("english:translation-session-v1") as {attempts?:Legacy[]} | null;
  const translation = [...(Array.isArray(translationReports) ? translationReports.flatMap((report:Legacy)=>report.attempts ?? []) : []), ...(Array.isArray(current?.attempts) ? current.attempts : [])];
  const sets: Array<[LearningModule, Legacy[]]> = [["translation",translation]];
  for (const module of ["writing","listening"] as const) { const saved=read(`english:${module}-reports-v2`); if(Array.isArray(saved)) sets.push([module,saved]); }
  const imported = new Set(snapshot.imported);
  for (const [module, rows] of sets) for (const row of rows) {
    const content = module === "translation" ? row.question?.sentence : row.topic ?? row.article;
    const occurredAt = row.learningAt ?? row.completedAt;
    const score = row.learningScore ?? row.evaluation?.totalScore ?? row.evaluation?.score;
    if (!content?.id || typeof occurredAt !== "number" || typeof score !== "number" || !Number.isFinite(score)) continue;
    const id = row.learningEventId ?? legacyLearningId(module,content.id,occurredAt);
    if (!isLearningOwnerCurrent(owner)) return;
    if (imported.has(id)) continue;
    recordLearningAssessment({id,module,contentId:content.id,title:"title" in content ? content.title : content.en,occurredAt,score:Math.round(Math.max(0,Math.min(100,score))),verdict:row.evaluation?.verdict ?? (score>=60?"acceptable":"needs_improvement"),
      details:{answer:row.draft ?? row.answer,feedback:row.evaluation?.feedback,kind:row.question?.kind}},owner);
    imported.add(id);
  }
  if (isLearningOwnerCurrent(owner)) publish({imported:[...imported]});
}

if (typeof window !== "undefined") {
  window.addEventListener("storage",event=>{
    if (snapshot.actorId && event.key?.startsWith(outboxPrefix(snapshot.actorId))) { publish({}); scheduleSync(); }
  });
  window.addEventListener("online",()=>{void flushLearningEvents();void refreshLearningEvents();});
  window.addEventListener("pagehide",()=>{ captures.forEach(flush=>flush()); void flushLearningEvents(true); });
}
