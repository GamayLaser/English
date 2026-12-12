declare const __CADENCE_DATA_VERSION__: string | undefined;

/**
 * Content hash of the shipped data indexes (computed in vite.config.ts at build
 * time). Appending it to otherwise unversioned data URLs means a content update
 * reaches users on the next deploy instead of after the 24 h static cache, with
 * no hand-edited revision string to forget.
 */
export const DATA_VERSION: string =
  typeof __CADENCE_DATA_VERSION__ === "string" && __CADENCE_DATA_VERSION__ ? __CADENCE_DATA_VERSION__ : "dev";

export function withDataVersion(url: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}dv=${encodeURIComponent(DATA_VERSION)}`;
}
