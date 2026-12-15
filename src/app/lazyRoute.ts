import { lazy, type ComponentType, type LazyExoticComponent } from "react";

/** Match Vite / browser dynamic-import failures only (not generic fetch errors). */
export function isChunkLoadError(message: string) {
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed/i.test(
    message,
  );
}

const RELOAD_FLAG = "cadence:lazy-route-reload";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function importWithChunkRecovery<T extends { default: ComponentType<any> }>(
  importer: () => Promise<T>,
): Promise<T> {
  try {
    return await importer();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (typeof window !== "undefined" && isChunkLoadError(message) && !sessionStorage.getItem(RELOAD_FLAG)) {
      sessionStorage.setItem(RELOAD_FLAG, "1");
      window.location.reload();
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