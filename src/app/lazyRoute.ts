import { lazy, type ComponentType, type LazyExoticComponent } from "react";

const CHUNK_RE =
  /Loading chunk|dynamically imported module|Failed to fetch|Importing a module script failed|error loading/i;

const RELOAD_FLAG = "cadence:lazy-route-reload";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function importWithChunkRecovery<T extends { default: ComponentType<any> }>(
  importer: () => Promise<T>,
): Promise<T> {
  try {
    return await importer();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (typeof window !== "undefined" && CHUNK_RE.test(message) && !sessionStorage.getItem(RELOAD_FLAG)) {
      sessionStorage.setItem(RELOAD_FLAG, "1");
      window.location.reload();
      return new Promise(() => {});
    }
    throw error;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyRoute<T extends { default: ComponentType<any> }>(
  importer: () => Promise<T>,
): LazyExoticComponent<T["default"]> {
  return lazy(() => importWithChunkRecovery(importer));
}