import { nativeAuthHeaders, resolveApiUrl } from "../native/nativeApp";

const namespace = "workspace";
const legacySnapshotKey = "state-v1";
const prefixes = ["workspace:", "todo:", "diary:", "ledger:", "fitness:", "english:", "reading:", "listening:", "writing:", "knowledge:", "expressions:", "dedao:", "intel:", "inspiration:", "mywork:"];
const recoveryKeyPrefix = "personal-workbench:pending-sync-v1:";
const localKeyPrefix = "personal-workbench:local-v1:";
const LAST_USER_ID_KEY = "personal-workbench:last-user-id-v1";

type StoredRecord = { key: string; value: unknown; version: number };
type WorkspaceEntries = { needsMigration: boolean; migrationValues: Record<string, string>; values: Record<string, string>; versions: Record<string, number> };
type SyncErrorListener = (message: string) => void;
type WorkspaceChangeListener = (keys: string[]) => void;
class SyncConflictError extends Error {}

let active = false;
let remote = false;
let values = new Map<string, string>();
let versions = new Map<string, number>();
const dirty = new Map<string, string | null>();
const recovery = new Map<string, string | null>();
const timers = new Map<string, number>();
const saving = new Map<string, Promise<boolean>>();
const syncErrorListeners = new Set<SyncErrorListener>();
const changeListeners = new Set<WorkspaceChangeListener>();
const saveStatusListeners = new Set<(key: string) => void>();
const saveFailures = new Map<string, string>();
const transientRetryCounts = new Map<string, number>();
let pagehideListening = false;
let refreshPromise: Promise<boolean> | null = null;
let sessionGeneration = 0;
let recoveryUserId: string | null = null;

export function privateWorkspaceSaveErrorMessage(status: number): string {
  if (status === 401) return "登录已过期，请重新登录后再保存。";
  if (status === 403) return "当前请求被服务器拒绝，请刷新页面后重试。";
  if (status === 413) return "本次内容过大，未能保存。请拆分内容后重试。";
  if (status >= 500) return "服务器暂时无法保存数据，系统会自动重试。";
  return "云端数据保存失败，系统会自动重试。";
}

export function subscribePrivateWorkspaceSyncErrors(listener: SyncErrorListener) {
  syncErrorListeners.add(listener);
  return () => {
    syncErrorListeners.delete(listener);
  };
}

export function subscribePrivateWorkspaceChanges(listener: WorkspaceChangeListener) {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

export function subscribePrivateWorkspaceSaveStatus(listener: (key: string) => void) {
  saveStatusListeners.add(listener);
  return () => { saveStatusListeners.delete(listener); };
}

export function getPrivateWorkspaceSaveStatus(key: string): { state: "saved" | "saving" | "error"; message?: string } {
  const message = saveFailures.get(key);
  if (message) return { state: "error", message };
  return { state: dirty.has(key) || saving.has(key) || recovery.has(key) ? "saving" : "saved" };
}

function notifySaveStatus(key: string) {
  for (const listener of saveStatusListeners) listener(key);
}

function notifySyncError(message: string) {
  for (const listener of syncErrorListeners) listener(message);
}

function recoveryStorageKey() {
  return recoveryUserId ? `${recoveryKeyPrefix}${recoveryUserId}` : null;
}

function writeRecoveryBackup() {
  const key = recoveryStorageKey();
  if (!key) return;
  try {
    if (recovery.size === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(Object.fromEntries(recovery)));
  } catch {
    // Browser storage can be unavailable in private mode. Cloud sync remains active.
  }
}

function readRecoveryBackup(userId: string): Array<[string, string | null]> {
  try {
    const raw = localStorage.getItem(`${recoveryKeyPrefix}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    return Object.entries(parsed).filter((entry): entry is [string, string | null] =>
      isPrivateWorkspaceKey(entry[0]) && (typeof entry[1] === "string" || entry[1] === null));
  } catch {
    return [];
  }
}

export function hasPrivateWorkspaceRecoveryBackup(key: string): boolean {
  if (!recoveryUserId || !recovery.has(key)) return false;
  return readRecoveryBackup(recoveryUserId).some(([storedKey, value]) =>
    storedKey === key && value === recovery.get(key));
}

export function isPrivateWorkspaceKey(key: string) {
  return prefixes.some((prefix) => key.startsWith(prefix));
}

export type WorkspaceStorageMode = "remote" | "local";

export function getWorkspaceStorageMode(): WorkspaceStorageMode | "off" {
  if (!active) return "off";
  return remote ? "remote" : "local";
}

function readLastUserId(): string {
  try {
    return localStorage.getItem(LAST_USER_ID_KEY) || "dev-user";
  } catch {
    return "dev-user";
  }
}

function saveLastUserId(userId: string) {
  try {
    localStorage.setItem(LAST_USER_ID_KEY, userId);
  } catch {
    // Ignore storage errors in private browsing.
  }
}

function readLocalSnapshot(userId = recoveryUserId): Record<string, string> {
  if (!userId) return {};
  try {
    const raw = localStorage.getItem(`${localKeyPrefix}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] =>
      isPrivateWorkspaceKey(entry[0]) && typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

let localSnapshotTimer: number | undefined;

function writeLocalSnapshot(immediate = false) {
  const userId = recoveryUserId;
  if (!userId) return;
  if (localSnapshotTimer !== undefined) window.clearTimeout(localSnapshotTimer);
  const commit = () => {
    localSnapshotTimer = undefined;
    try {
      localStorage.setItem(`${localKeyPrefix}${userId}`, JSON.stringify(Object.fromEntries(values)));
    } catch {
      // Private mode or a full disk: keep the in-memory copy for this page.
    }
  };
  if (immediate) commit();
  else localSnapshotTimer = window.setTimeout(commit, 200);
}

function legacyEntries(value: unknown): Record<string, string> {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return {}; }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries = (value as { entries?: unknown }).entries;
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return {};
  return Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, string] => isPrivateWorkspaceKey(entry[0]) && typeof entry[1] === "string"));
}

const validWorkspacePreferences: Record<string, readonly string[]> = {
  "workspace:theme-v1": ["light", "dark"],
  "workspace:page-v1": ["overview", "todos", "diary", "ledger", "fitness", "english", "expressions", "knowledge", "settings"],
  "workspace:mobile-tab-v1": ["overview", "todos", "diary", "expressions", "ledger", "fitness", "english", "knowledge", "ai"],
  "workspace:sidebar-collapsed-v1": ["true", "false"],
};

function normalizeDirectValue(key: string, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  let normalized = typeof value === "string" ? value : JSON.stringify(value);
  try {
    const parsed = JSON.parse(normalized) as unknown;
    if (typeof parsed === "string") normalized = parsed;
  } catch {
    // The original string is already in the expected storage format.
  }
  const allowed = validWorkspacePreferences[key];
  return allowed && !allowed.includes(normalized) ? null : normalized;
}

export function workspaceEntriesFromRecords(records: StoredRecord[]): WorkspaceEntries {
  const snapshot = records.find((record) => record.key === legacySnapshotKey);
  const legacy = legacyEntries(snapshot?.value);
  const values: Record<string, string> = {};
  const versions: Record<string, number> = {};
  const migrationValues: Record<string, string> = {};

  for (const [key, rawValue] of Object.entries(legacy)) {
    const value = normalizeDirectValue(key, rawValue);
    if (value !== null) values[key] = value;
  }

  for (const record of records) {
    if (record.key === legacySnapshotKey || !isPrivateWorkspaceKey(record.key)) continue;
    const value = normalizeDirectValue(record.key, record.value);
    if (value === null) continue;
    values[record.key] = value;
    versions[record.key] = record.version;
    if (record.value !== value) migrationValues[record.key] = value;
  }

  for (const [key, rawValue] of Object.entries(legacy)) {
    const value = normalizeDirectValue(key, rawValue);
    if (value !== null && !(key in versions)) migrationValues[key] = value;
  }
  return { needsMigration: Object.keys(migrationValues).length > 0, migrationValues, values, versions };
}

async function fetchWithTimeout(url: string, request: RequestInit, timeoutMs = 15_000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(resolveApiUrl(url), {
      ...request,
      headers: { ...nativeAuthHeaders(), ...request.headers },
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("连接云端数据超时，请刷新后重试。");
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

async function listRemoteRecords(timeoutMs = 10_000): Promise<StoredRecord[]> {
  const response = await fetchWithTimeout(`/api/private-records/${namespace}`, { credentials: "include" }, timeoutMs);
  if (!response.ok) throw new Error("无法读取你的云端工作台数据。");
  const body = await response.json() as { records?: StoredRecord[] };
  return body.records ?? [];
}

async function listRemoteVersions(): Promise<Array<{ key: string; version: number }>> {
  const response = await fetchWithTimeout(`/api/private-records/${namespace}/manifest`, { credentials: "include" });
  if (!response.ok) throw new Error("无法检查云端工作台数据。");
  const body = await response.json() as { records?: Array<{ key: string; version: number }> };
  return body.records ?? [];
}

async function getRemoteRecords(keys: string[]): Promise<StoredRecord[] | null> {
  if (!keys.length) return [];
  const response = await fetchWithTimeout(`/api/private-records/${namespace}/batch`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ keys }),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("无法读取更新后的云端数据。");
  const body = await response.json() as { records?: StoredRecord[] };
  return body.records ?? [];
}

async function getRemoteRecord(key: string): Promise<StoredRecord | null> {
  const response = await fetchWithTimeout(`/api/private-records/${namespace}/${encodeURIComponent(key)}`, { credentials: "include" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("无法读取更新后的云端数据。");
  const body = await response.json() as { record?: StoredRecord };
  return body.record ?? null;
}

async function saveRemoteValue(key: string, value: string | null, keepalive = false) {
  const request: RequestInit = {
    method: value === null ? "DELETE" : "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value === null ? { version: versions.get(key) ?? 0 } : { value, version: versions.get(key) ?? 0 }),
  };
  if (keepalive) request.keepalive = true;
  const response = await fetchWithTimeout(`/api/private-records/${namespace}/${encodeURIComponent(key)}`, request);
  if (response.status === 409) throw new SyncConflictError("另一台设备已修改这项数据。当前编辑已保留在本页，请不要关闭页面，先检查冲突。");
  if (!response.ok) throw new Error(privateWorkspaceSaveErrorMessage(response.status));
  if (value === null) {
    versions.delete(key);
    return;
  }
  const body = await response.json() as { record: { version: number } };
  versions.set(key, body.record.version);
}

function schedule(key: string, delay = 250) {
  if (!active) return;
  const previous = timers.get(key);
  if (previous !== undefined) window.clearTimeout(previous);
  timers.set(key, window.setTimeout(() => {
    timers.delete(key);
    void persistKey(key);
  }, delay));
}

function persistKey(key: string, keepalive = false): Promise<boolean> {
  if (!active || !remote) return Promise.resolve(true);
  const inFlight = saving.get(key);
  if (inFlight) return inFlight;
  if (!dirty.has(key)) return Promise.resolve(true);
  saveFailures.delete(key);
  if (saveFailures.size === 0) notifySyncError("");
  notifySaveStatus(key);
  const pending = (async () => {
    let conflictRetries = 0;
    try {
      while (dirty.has(key)) {
        const value = dirty.get(key) ?? null;
        dirty.delete(key);
        try {
          await saveRemoteValue(key, value, keepalive);
          if (!dirty.has(key) && recovery.get(key) === value) {
            recovery.delete(key);
            writeRecoveryBackup();
          }
          transientRetryCounts.delete(key);
          saveFailures.delete(key);
          if (saveFailures.size === 0) notifySyncError("");
          conflictRetries = 0;
        } catch (error) {
          // A version conflict is normal when the same account is used on two devices.
          // Refresh the record version and retry the user's latest local edit once.
          if (error instanceof SyncConflictError && conflictRetries < 2) {
            conflictRetries += 1;
            try {
              const remote = await getRemoteRecord(key);
              if (remote) versions.set(key, remote.version);
              else versions.delete(key);
              // If both devices already deleted the record, the requested deletion is complete.
              if (remote || value !== null) {
                if (!dirty.has(key)) dirty.set(key, value);
              }
              continue;
            } catch {
              // Fall through to the normal retry path below.
            }
          }
          // An edit made while this request was in flight must win over the failed payload.
          if (!dirty.has(key)) dirty.set(key, value);
          if (!(error instanceof SyncConflictError)) {
            const count = (transientRetryCounts.get(key) ?? 0) + 1;
            transientRetryCounts.set(key, count);
            schedule(key, count === 1 ? 800 : 2_000);
            if (count === 1) {
              // Silently retry the first transient timeout/network hiccup before surfacing a warning.
              return false;
            }
          }
          const message = error instanceof Error ? error.message : "云端数据保存失败，系统会自动重试。";
          saveFailures.set(key, message);
          notifySyncError(message);
          return false;
        }
      }
      return true;
    } finally {
      saving.delete(key);
      notifySaveStatus(key);
    }
  })();
  saving.set(key, pending);
  return pending;
}

const preSyncDirtyKeys = new Set<string>();

function queue(key: string, value: string | null) {
  writeLocalSnapshot();
  if (!remote) {
    preSyncDirtyKeys.add(key);
    return;
  }
  saveFailures.delete(key);
  dirty.set(key, value);
  recovery.set(key, value);
  writeRecoveryBackup();
  schedule(key);
  notifySaveStatus(key);
}

/** Hydrate workspace memory synchronously from localStorage so routes render immediately with zero gate delay. */
export function primeLocalWorkspaceStorage(userId?: string): void {
  if (active) return;
  const resolvedUserId = userId || readLastUserId();
  recoveryUserId = resolvedUserId;
  values = new Map(Object.entries(readLocalSnapshot(resolvedUserId)));
  for (const [key, value] of readRecoveryBackup(resolvedUserId)) {
    if (value === null) values.delete(key);
    else values.set(key, value);
  }
  versions = new Map();
  dirty.clear();
  preSyncDirtyKeys.clear();
  remote = false;
  active = true;
  if (typeof window !== "undefined" && !pagehideListening) {
    window.addEventListener("pagehide", flushWhenPageHides);
    pagehideListening = true;
  }
}

export const workspaceStorage = {
  getItem(key: string): string | null {
    return values.get(key) ?? null;
  },
  removeItem(key: string) {
    if (!isPrivateWorkspaceKey(key)) throw new Error("不允许写入非工作台数据。");
    if (!values.has(key)) return;
    values.delete(key);
    queue(key, null);
  },
  setItem(key: string, value: string) {
    if (!isPrivateWorkspaceKey(key)) throw new Error("不允许写入非工作台数据。");
    const next = String(value);
    if (values.get(key) === next) return;
    values.set(key, next);
    queue(key, next);
  },
};

export async function activatePrivateWorkspaceStorage(
  userId = "anonymous",
  options?: { remoteSync?: boolean },
): Promise<WorkspaceStorageMode> {
  const generation = ++sessionGeneration;
  const sameUser = active && recoveryUserId === userId;
  if (!sameUser) {
    recoveryUserId = userId;
    values = new Map(Object.entries(readLocalSnapshot(userId)));
    versions = new Map();
    dirty.clear();
    preSyncDirtyKeys.clear();
    remote = false;
    active = true;
  }
  saveLastUserId(userId);
  if (options?.remoteSync === false) {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("workspace:stats-updated"));
    }
    return "local";
  }
  try {
    const remoteEntries = workspaceEntriesFromRecords(await listRemoteRecords(4_000));
    if (generation !== sessionGeneration) return "remote";
    const changedKeys: string[] = [];
    const nextValues = new Map(Object.entries(remoteEntries.values));
    if (sameUser && preSyncDirtyKeys.size > 0) {
      for (const dirtyKey of preSyncDirtyKeys) {
        const localVal = values.get(dirtyKey);
        if (localVal === undefined) nextValues.delete(dirtyKey);
        else nextValues.set(dirtyKey, localVal);
      }
    }
    for (const key of new Set([...values.keys(), ...nextValues.keys()])) {
      if (values.get(key) !== nextValues.get(key)) changedKeys.push(key);
    }
    values = nextValues;
    versions = new Map(Object.entries(remoteEntries.versions));
    remote = true;
    active = true;
    if (sameUser && preSyncDirtyKeys.size > 0) {
      for (const dirtyKey of preSyncDirtyKeys) {
        const localVal = values.get(dirtyKey) ?? null;
        dirty.set(dirtyKey, localVal);
        recovery.set(dirtyKey, localVal);
        schedule(dirtyKey, 0);
      }
      preSyncDirtyKeys.clear();
    }
    if (values.size === 0) {
      for (const [key, value] of Object.entries(readLocalSnapshot(userId))) {
        values.set(key, value);
        queue(key, value);
      }
    }
    for (const [key, value] of readRecoveryBackup(userId)) {
      recovery.set(key, value);
      dirty.set(key, value);
      if (value === null) values.delete(key);
      else values.set(key, value);
      schedule(key, 0);
    }
    if (!pagehideListening) { window.addEventListener("pagehide", flushWhenPageHides); pagehideListening = true; }
    if (remoteEntries.needsMigration) {
      for (const [key, value] of Object.entries(remoteEntries.migrationValues)) {
        // A newer recovered edit must not be replaced by normalization of an
        // older server record (e.g. ledger arrays written by background sync).
        if (!dirty.has(key) && !saving.has(key)) queue(key, value);
      }
      void flushPrivateWorkspaceStorage().then((saved) => {
        if (!saved) notifySyncError("旧版数据正在后台修复，暂时未能保存。");
      });
    }
    writeLocalSnapshot(true);
    if (changedKeys.length) {
      for (const listener of changeListeners) listener(changedKeys);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("workspace:stats-updated"));
    }
    return "remote";
  } catch {
    if (generation !== sessionGeneration) return "local";
    if (!sameUser) {
      values = new Map(Object.entries(readLocalSnapshot(userId)));
    }
    versions = new Map();
    dirty.clear();
    remote = false;
    active = true;
    if (!pagehideListening) { window.addEventListener("pagehide", flushWhenPageHides); pagehideListening = true; }
    return "local";
  }
}

export async function refreshPrivateWorkspaceStorage(): Promise<boolean> {
  if (!active) return false;
  if (refreshPromise) return refreshPromise;
  const generation = sessionGeneration;
  const refresh = async () => {
    const manifest = new Map((await listRemoteVersions())
      .filter((record) => isPrivateWorkspaceKey(record.key))
      .map((record) => [record.key, record.version]));
    if (!active || generation !== sessionGeneration) return false;
    let changed = false;
    const changedKeys: string[] = [];
    const staleKeys = [...manifest].filter(([key, version]) =>
      versions.get(key) !== version && !dirty.has(key) && !saving.has(key));
    const downloaded: Array<{ key: string; record: StoredRecord | null }> = [];
    const staleKeyNames = staleKeys.map(([key]) => key);
    const batched = await getRemoteRecords(staleKeyNames);
    if (!active || generation !== sessionGeneration) return false;
    if (batched) {
      const byKey = new Map(batched.map((record) => [record.key, record]));
      for (const key of staleKeyNames) downloaded.push({ key, record: byKey.get(key) ?? null });
    } else {
      for (let offset = 0; offset < staleKeys.length; offset += 6) {
        const batch = await Promise.all(staleKeys.slice(offset, offset + 6).map(async ([key]) =>
          ({ key, record: await getRemoteRecord(key) })));
        if (!active || generation !== sessionGeneration) return false;
        downloaded.push(...batch);
      }
    }
    for (const { key, record } of downloaded) {
      if (dirty.has(key) || saving.has(key) || !record) continue;
      const value = normalizeDirectValue(key, record.value);
      if (value === null) continue;
      if (values.get(key) !== value) {
        changed = true;
        changedKeys.push(key);
      }
      values.set(key, value);
      versions.set(key, record.version);
    }
    for (const key of [...versions.keys()]) {
      if (manifest.has(key) || dirty.has(key) || saving.has(key)) continue;
      if (values.has(key)) {
        changed = true;
        changedKeys.push(key);
      }
      values.delete(key);
      versions.delete(key);
    }
    if (changedKeys.length) for (const listener of changeListeners) listener(changedKeys);
    return changed;
  };
  const pending = refresh();
  refreshPromise = pending;
  try { return await pending; }
  catch (error) {
    if (active && generation === sessionGeneration) {
      notifySyncError(error instanceof Error ? error.message : "无法检查云端工作台数据。");
    }
    throw error;
  }
  finally { if (refreshPromise === pending) refreshPromise = null; }
}

export function retryFailedPrivateWorkspaceSaves() {
  for (const key of saveFailures.keys()) schedule(key, 0);
  notifySyncError("");
}

export async function replaceFailedPrivateWorkspaceWithCloud() {
  const keys = [...saveFailures.keys()];
  for (const key of keys) {
    dirty.delete(key);
    const remoteRecord = await getRemoteRecord(key);
    if (remoteRecord) {
      const value = normalizeDirectValue(key, remoteRecord.value);
      if (value !== null) values.set(key, value);
      versions.set(key, remoteRecord.version);
    }
    saveFailures.delete(key);
    notifySaveStatus(key);
  }
  writeLocalSnapshot(true);
  if (keys.length) for (const listener of changeListeners) listener(keys);
  notifySyncError("");
}

export async function flushPrivateWorkspaceStorage(options: { keepalive?: boolean } = {}): Promise<boolean> {
  for (const [key, timer] of timers) {
    window.clearTimeout(timer);
    timers.delete(key);
  }
  const keys = new Set([...dirty.keys(), ...saving.keys()]);
  const results = await Promise.all([...keys].map((key) => persistKey(key, options.keepalive)));
  return results.every(Boolean);
}

function flushWhenPageHides() {
  writeLocalSnapshot(true);
  if (remote) void flushPrivateWorkspaceStorage({ keepalive: true });
}

function clearPrivateWorkspaceMemory(clearRecovery: boolean) {
  if (pagehideListening) { window.removeEventListener("pagehide", flushWhenPageHides); pagehideListening = false; }
  sessionGeneration++;
  refreshPromise = null;
  active = false;
  remote = false;
  values.clear();
  versions.clear();
  dirty.clear();
  saving.clear();
  saveFailures.clear();
  if (clearRecovery) {
    recovery.clear();
    writeRecoveryBackup();
  }
  recoveryUserId = null;
}

export async function deactivatePrivateWorkspaceStorage(): Promise<boolean> {
  if (!await flushPrivateWorkspaceStorage()) return false;
  clearPrivateWorkspaceMemory(true);
  return true;
}

export function abandonPrivateWorkspaceStorage() {
  clearPrivateWorkspaceMemory(false);
}

export function privateWorkspaceKeys(): string[] {
  return [...values.keys()];
}
export function resetPrivateWorkspaceMemoryForTests() {
  for (const timer of timers.values()) window.clearTimeout(timer);
  timers.clear();
  values.clear();
  versions.clear();
  dirty.clear();
  recovery.clear();
  saving.clear();
  active = false;
  remote = false;
  recoveryUserId = null;
  sessionGeneration++;
  refreshPromise = null;
  changeListeners.clear();
  saveStatusListeners.clear();
  saveFailures.clear();
}

