import { withDataVersion } from "../data/dataVersion";
import type { OfflineMediaModule } from "./offlineMediaStore";

export interface OfflineCatalogItem {
  id: string;
  title: string;
  module: OfflineMediaModule;
  remoteUrl: string;
  contentId?: string;
  route?: string;
  progressKey?: string;
  artworkUri?: string;
  size?: number;
  groupId?: string;
  groupTitle?: string;
}
export interface OfflineCatalogGroup {
  id: string;
  title: string;
  module: OfflineMediaModule;
  items: OfflineCatalogItem[];
}
export interface OfflineCatalog { version: 1; groups: OfflineCatalogGroup[] }

let catalogPromise: Promise<OfflineCatalog> | undefined;
export function loadOfflineCatalog(): Promise<OfflineCatalog> {
  // Kept relative: the Android package already contains the catalog and texts.
  return catalogPromise ??= fetch(withDataVersion("/offline/catalog.json")).then(async (response) => {
    if (!response.ok) throw new Error("离线目录加载失败，请重试");
    const data = await response.json() as OfflineCatalog;
    if (data.version !== 1 || !Array.isArray(data.groups)) throw new Error("离线目录格式不正确");
    return data;
  }).catch((error: unknown) => { catalogPromise = undefined; throw error; });
}
