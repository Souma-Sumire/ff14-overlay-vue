import { useIndexedDB } from "@/composables/useIndexedDB";
import { API_CACHE_VERSION } from "@/resources/cacheVersion";
import { ROLE_ACTION_CATEGORY_BY_JOB } from "@/resources/generated/roleActionCategoryByJob";
import { markRoleActionId, resolveActionMinLevel } from "@/resources/logic/actionMetaResolver";
import { completeIcon } from "@/resources/logic/status";
import Util from "@/utils/util";

const SITE_HOST = {
  cafe: { host: "xivapi-v2.xivcdn.com", imgHost: "cafemaker.wakingsands.com" },
  xivapi: { host: "v2.xivapi.com", imgHost: "xivapi.com" },
} as const;

type SiteName = keyof typeof SITE_HOST;

interface IndexedDbCacheItem {
  key: string;
  value: any;
}

const CACHE_VERSION_STORAGE_KEY = "xivapi-cache-version";
const PRIMARY_SITE_STORAGE_KEY = "xivapi-primary-site";
const ACTION_META_CACHE_STORE = "xivapi-action-meta-cache";
const ACTION_SEARCH_CACHE_STORE = "xivapi-action-search-cache";
const ICON_CACHE_NAME = "xivapi-icon-cache-v1";
const HIGH_RES_SCALE_THRESHOLD = 2;
const HIGH_RES_SUFFIX = "_hr1";
const HTTPS_PROTOCOL = "https:";
const IMG_FAIL_SWITCH_THRESHOLD = 5;

const iconBlobUrlMap = new Map<string, string>();
const activeIconBlobUrls = new Set<string>();
const pendingIconCache = new Map<string, Promise<void>>();
const resolvedAssetUrlCache = new Map<string, string>();
const rerouteSrcCache = new Map<string, string>();
let consecutivePrimaryImgFailures = 0;
let iconCacheReadyPromise: Promise<void> | null = null;
let cachedScaleLocationKey = "";
let cachedScaleValue = 1;

function buildHttpsOrigin(host: string): string {
  return `${HTTPS_PROTOCOL}//${host}`;
}

function getScaleFromUrl(): number {
  if (typeof window === "undefined") return 1;
  const locationKey = `${window.location.hash}|${window.location.search}`;
  if (locationKey === cachedScaleLocationKey) {
    return cachedScaleValue;
  }
  const queries: string[] = [];
  const hash = window.location.hash || "";
  const hashQueryIndex = hash.indexOf("?");
  if (hashQueryIndex >= 0 && hashQueryIndex < hash.length - 1) {
    queries.push(hash.slice(hashQueryIndex + 1));
  }
  const search = window.location.search?.replace(/^\?/, "");
  if (search) queries.push(search);
  let resolvedScale = 1;
  for (const query of queries) {
    const params = new URLSearchParams(query);
    const scaleRaw = params.get("scale");
    if (scaleRaw === null) continue;
    const scaleValue = Number(scaleRaw);
    if (Number.isFinite(scaleValue)) {
      resolvedScale = scaleValue;
      break;
    }
  }
  cachedScaleLocationKey = locationKey;
  cachedScaleValue = resolvedScale;
  return resolvedScale;
}

function isHighResEnabled(): boolean {
  return getScaleFromUrl() >= HIGH_RES_SCALE_THRESHOLD;
}

function appendHighResSuffix(path: string): string {
  if (!isHighResEnabled()) return path;
  if (path.endsWith(`${HIGH_RES_SUFFIX}.png`)) return path;
  return path.replace(/\.png$/, `${HIGH_RES_SUFFIX}.png`);
}

function stripHighResSuffix(path: string): string {
  return path.replace(new RegExp(`${HIGH_RES_SUFFIX}\\.png$`), ".png");
}

function isSiteName(value: unknown): value is SiteName {
  return typeof value === "string" && value in SITE_HOST;
}

function getOtherSite(site: SiteName): SiteName {
  return site === "cafe" ? "xivapi" : "cafe";
}

function resolveSiteByHost(host: string): SiteName | null {
  const normalized = host.toLowerCase();
  for (const [siteName, cfg] of Object.entries(SITE_HOST) as [
    SiteName,
    (typeof SITE_HOST)[SiteName],
  ][]) {
    if (cfg.host === normalized || cfg.imgHost === normalized) return siteName;
  }
  return null;
}

function readStoredSite(): SiteName {
  const raw = localStorage
    .getItem(PRIMARY_SITE_STORAGE_KEY)
    ?.trim()
    .replace(/^"(.*)"$/, "$1");
  return isSiteName(raw) ? raw : "cafe";
}

let primarySite: SiteName = readStoredSite();

function setPrimarySite(site: SiteName): void {
  if (primarySite === site) return;
  primarySite = site;
  resolvedAssetUrlCache.clear();
  rerouteSrcCache.clear();
  localStorage.setItem(PRIMARY_SITE_STORAGE_KEY, site);
}

const actionMetaCacheDb = useIndexedDB<IndexedDbCacheItem>(ACTION_META_CACHE_STORE);
const actionSearchCacheDb = useIndexedDB<IndexedDbCacheItem>(ACTION_SEARCH_CACHE_STORE);
const pendingNetworkRequests = new Map<string, Promise<any>>();

(function ensureCacheVersion() {
  const stored = localStorage
    .getItem(CACHE_VERSION_STORAGE_KEY)
    ?.trim()
    .replace(/^"(.*)"$/, "$1");
  if (stored === API_CACHE_VERSION) return;
  localStorage.setItem(CACHE_VERSION_STORAGE_KEY, API_CACHE_VERSION);
  primarySite = "cafe";
  localStorage.setItem(PRIMARY_SITE_STORAGE_KEY, "cafe");
  void actionMetaCacheDb.clear();
  void actionSearchCacheDb.clear();
})();

export const EMPTY_IMAGE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";

function buildAssetUrl(site: SiteName, iconSubPath: string): string {
  const texPath = iconSubPath
    .replace(/^\/?i\//, "")
    .replace(/^ui\/icon\//, "")
    .replace(/\.png$/i, ".tex");
  return `${buildHttpsOrigin(SITE_HOST[site].host)}/api/asset?path=${encodeURIComponent(`ui/icon/${texPath}`)}&format=png`;
}

function extractIconSubPath(url: URL): string | null {
  if (url.pathname === "/api/asset") {
    const assetPath = url.searchParams.get("path");
    if (assetPath && assetPath.startsWith("ui/icon/")) {
      return assetPath.slice("ui/icon/".length).replace(/\.tex$/i, ".png");
    }
    return null;
  }
  if (url.pathname.startsWith("/i/")) {
    return url.pathname.slice(3);
  }
  return null;
}

function getIconCacheRequestUrl(iconSubPath: string): string {
  return `https://xivapi-icon.local/i/${iconSubPath}`;
}

async function hydrateIconCache(): Promise<void> {
  if (typeof window === "undefined" || !("caches" in window)) return;
  try {
    const cache = await window.caches.open(ICON_CACHE_NAME);
    const keys = await cache.keys();
    await Promise.all(
      keys.map(async (req) => {
        try {
          const url = new URL(req.url);
          if (!url.pathname.startsWith("/i/")) return;
          const subPath = url.pathname.slice(3);
          if (iconBlobUrlMap.has(subPath)) return;
          const resp = await cache.match(req);
          if (!resp || !resp.ok) return;
          const blob = await resp.blob();
          if (blob.size > 0) {
            const blobUrl = URL.createObjectURL(blob);
            activeIconBlobUrls.add(blobUrl);
            iconBlobUrlMap.set(subPath, blobUrl);
          }
        } catch {
          // 忽略单条缓存读取异常
        }
      }),
    );
  } catch {
    // 忽略不支持 Cache API 的环境
  }
}

export function ensureIconCacheReady(): Promise<void> {
  if (!iconCacheReadyPromise) {
    iconCacheReadyPromise = hydrateIconCache();
  }
  return iconCacheReadyPromise;
}

export function isActiveBlobUrl(src: string): boolean {
  return activeIconBlobUrls.has(src);
}

function cacheIconInBackground(iconSubPath: string, assetUrl: string): void {
  if (typeof window === "undefined" || !("caches" in window)) return;
  if (iconBlobUrlMap.has(iconSubPath) || pendingIconCache.has(iconSubPath)) return;

  const task = (async () => {
    try {
      const cache = await window.caches.open(ICON_CACHE_NAME);
      const cacheKey = getIconCacheRequestUrl(iconSubPath);
      const existing = await cache.match(cacheKey);
      if (existing?.ok) {
        const blob = await existing.blob();
        if (blob.size > 0) {
          const blobUrl = URL.createObjectURL(blob);
          activeIconBlobUrls.add(blobUrl);
          iconBlobUrlMap.set(iconSubPath, blobUrl);
          return;
        }
      }
      const resp = await fetch(assetUrl, { mode: "cors", cache: "force-cache" });
      if (!resp.ok) return;
      const cloned = resp.clone();
      const blob = await resp.blob();
      if (blob.size === 0) return;
      const blobUrl = URL.createObjectURL(blob);
      activeIconBlobUrls.add(blobUrl);
      iconBlobUrlMap.set(iconSubPath, blobUrl);
      await cache.put(cacheKey, cloned);
    } catch {
      // 忽略网络或存储异常
    } finally {
      pendingIconCache.delete(iconSubPath);
    }
  })();

  pendingIconCache.set(iconSubPath, task);
}

function resolveIconUrl(iconSubPath: string): string {
  const highRes = isHighResEnabled();
  const stripped = iconSubPath.startsWith("/i/")
    ? iconSubPath.slice(3)
    : iconSubPath.startsWith("i/")
      ? iconSubPath.slice(2)
      : iconSubPath;
  const normalized = highRes ? appendHighResSuffix(stripped) : stripped;
  const cachedBlob = iconBlobUrlMap.get(normalized);
  if (cachedBlob) return cachedBlob;
  let assetUrl = resolvedAssetUrlCache.get(normalized);
  if (!assetUrl) {
    assetUrl = buildAssetUrl(primarySite, normalized);
    resolvedAssetUrlCache.set(normalized, assetUrl);
  }
  cacheIconInBackground(normalized, assetUrl);
  return assetUrl;
}

void ensureIconCacheReady();

function rerouteFailedImage(img: HTMLImageElement, failedUrl: URL): void {
  const failedSite = resolveSiteByHost(failedUrl.hostname);
  if (!failedSite) {
    img.src = EMPTY_IMAGE;
    return;
  }

  const nextSite = getOtherSite(failedSite);
  const subPath = extractIconSubPath(failedUrl);
  if (failedSite === primarySite) {
    consecutivePrimaryImgFailures++;
  }
  img.dataset.tried = "1";
  const nextUrl = subPath
    ? buildAssetUrl(nextSite, subPath)
    : `${buildHttpsOrigin(SITE_HOST[nextSite].imgHost)}${failedUrl.pathname}`;
  img.src = nextUrl;
  img.addEventListener(
    "load",
    () => {
      if (consecutivePrimaryImgFailures >= IMG_FAIL_SWITCH_THRESHOLD) {
        consecutivePrimaryImgFailures = 0;
        setPrimarySite(nextSite);
      }
      if (subPath) {
        cacheIconInBackground(subPath, nextUrl);
      }
    },
    { once: true },
  );
}

export function getIconSrcById(iconId: number): string {
  if (!Number.isFinite(iconId) || iconId <= 0) return EMPTY_IMAGE;
  const full = completeIcon(Math.trunc(iconId));
  return resolveIconUrl(`${full}.png`);
}

export function getIconSrcByFullIcon(fullIcon: string): string {
  if (!fullIcon) return EMPTY_IMAGE;
  return resolveIconUrl(`${fullIcon}.png`);
}

export function getIconSrcByPath(iconPath: string, itemIsHQ = false): string {
  if (!iconPath) return EMPTY_IMAGE;
  if (/^https?:\/\//.test(iconPath)) return iconPath;
  const normalized = iconPath
    .replace(/^\/?i\//, "")
    .replace(/(\d{6})\.png$/, (_m, p1) => `${itemIsHQ ? "hq/" : ""}${p1}.png`);
  return resolveIconUrl(normalized);
}

export function rerouteImgSrc(src: string): string {
  if (!src || src === EMPTY_IMAGE || src.startsWith("blob:") || src.startsWith("data:")) {
    return src;
  }
  const highRes = isHighResEnabled();
  const cacheKey = highRes ? `1:${src}` : `0:${src}`;
  const cached = rerouteSrcCache.get(cacheKey);
  if (cached !== undefined) return cached;
  try {
    const url = new URL(src, window.location.href);
    const site = resolveSiteByHost(url.hostname);
    const subPath = site ? extractIconSubPath(url) : null;
    if (subPath) {
      const resolved = resolveIconUrl(subPath);
      if (!resolved.startsWith("blob:")) rerouteSrcCache.set(cacheKey, resolved);
      return resolved;
    }
    let nextPath = url.pathname;
    if (highRes && nextPath.endsWith(".png")) {
      nextPath = appendHighResSuffix(nextPath);
    }
    if (site && site !== primarySite) {
      const resolved = `${buildHttpsOrigin(SITE_HOST[primarySite].imgHost)}${nextPath}`;
      rerouteSrcCache.set(cacheKey, resolved);
      return resolved;
    }
    if (nextPath !== url.pathname) {
      url.pathname = nextPath;
      const resolved = url.toString();
      rerouteSrcCache.set(cacheKey, resolved);
      return resolved;
    }
  } catch {}
  rerouteSrcCache.set(cacheKey, src);
  return src;
}

export async function getActionIconSrc(id: number): Promise<string> {
  const res = await parseAction("action", id, ["Icon"]);
  return getIconSrcByPath(res.Icon);
}

export interface XivApiActionSearchItem {
  ID: number;
  Name: string;
  Icon: string;
  ClassJobLevel: number;
  IsRoleAction?: number;
  IsPvP?: number;
  Recast100ms?: number;
  Recast1000ms?: number;
}

async function requestWithFallback(path: string): Promise<any> {
  const dedupKey = `req:${path}`;
  if (pendingNetworkRequests.has(dedupKey)) return pendingNetworkRequests.get(dedupKey);

  const task = (async () => {
    const sites: SiteName[] = [primarySite, getOtherSite(primarySite)];
    for (const siteName of sites) {
      // 构建完整 URL
      const baseUrl = `${buildHttpsOrigin(SITE_HOST[siteName].host)}/api`;
      const urlObj = new URL(
        `${baseUrl}${path.startsWith("/") ? "" : "/"}${path}`,
        window.location.href,
      );

      // V2 参数翻译
      const urlParams = urlObj.searchParams;

      if (urlParams.has("columns")) {
        // 仅保留 ID -> row_id 映射
        let fields = urlParams.get("columns")!;
        fields = fields.replace(/\bID\b/g, "row_id");
        urlParams.set("fields", fields);
        urlParams.delete("columns");
      }

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const fetchUrl = urlObj.toString();
        const resp = await fetch(fetchUrl, { signal: controller.signal, cache: "force-cache" });
        clearTimeout(timer);
        if (!resp.ok) {
          console.error(`[xivapi] Request failed: ${fetchUrl} (${resp.status} ${resp.statusText})`);
          continue;
        }

        let json = await resp.json();

        const norm = (i: any) => {
          if (!i) return i;
          const f = i.fields || i || {};
          const res: any = { ...f, ID: i.row_id || i.ID };
          // 递归拆包 V2 的对象结构 (Boilmaster 专有)
          for (const key in res) {
            const val = res[key];
            if (val && typeof val === "object" && !Array.isArray(val)) {
              if (key === "ClassJobCategory" && val.fields) {
                res._ClassJobCategoryJobs = Object.entries(val.fields)
                  .filter(([_, value]) => value === true)
                  .map(([k]) => Util.jobToJobEnum(k as any))
                  .filter((v) => typeof v === "number" && v > 0);
              }

              if (val.path !== undefined)
                res[key] = `/${val.path.replace(/^ui\/icon\//, "i/").replace(/\.tex$/, ".png")}`;
              else if (val.row_id !== undefined) res[key] = val.row_id;
              else if (val.value !== undefined) res[key] = val.value;
            }
          }
          // 保持调用方需要的字段稳定
          return {
            ...res,
            IsPvP: res.IsPvP ? 1 : 0,
            IsRoleAction: res.IsRoleAction ? 1 : 0,
            Recast100ms: Number(res.Recast100ms) || 0,
            ClassJobLevel: Number(res.ClassJobLevel) || 0,
            _ClassJobCategoryJobs: res._ClassJobCategoryJobs,
          };
        };
        if (json.results) {
          json = {
            Pagination: { PageTotal: json.total_pages },
            Results: json.results.map(norm),
          };
        } else if (json.row_id !== undefined || json.ID !== undefined) {
          json = norm(json);
        }
        // 备用站点请求成功 → 切换默认站点
        setPrimarySite(siteName);
        return json;
      } catch (e) {
        console.warn(`[xivapi] ${siteName} failed:`, e);
      }
    }
    throw new Error(`All sites failed: ${path}`);
  })();

  pendingNetworkRequests.set(dedupKey, task);
  return task.finally(() => pendingNetworkRequests.delete(dedupKey));
}

export async function parseAction(
  type: string,
  id: number,
  columns: string[] = ["ID", "Icon"],
): Promise<any> {
  const key = `${type}:${id}`;
  const reqCols = [...new Set([...columns, "ID", "Icon", "ClassJobLevel", "IsRoleAction"])];
  const sheetName = type.charAt(0).toUpperCase() + type.slice(1);

  const cache = await actionMetaCacheDb.get(key);
  if (cache?.value && reqCols.every((c) => Object.hasOwn(cache.value, c))) {
    return cache.value;
  }

  const res = await requestWithFallback(`/sheet/${sheetName}/${id}?columns=${reqCols.join(",")}`);
  const final = { id, ...res };
  if (type === "action") {
    markRoleActionId(id, !!final.IsRoleAction);
    final.ClassJobLevel = resolveActionMinLevel(final.ClassJobLevel, {
      actionId: id,
      isRoleAction: !!final.IsRoleAction,
    });
  }
  void actionMetaCacheDb.set({ key, value: final });
  return final;
}

export async function searchActionsByClassJobs(
  jobIds: number[],
  limit = 500,
): Promise<XivApiActionSearchItem[]> {
  const normalized = jobIds
    .map(Number)
    .filter((id) => id > 0 && Util.isCombatJob(Util.jobEnumToJob(id)));
  const cacheKey = `search:${normalized.join(",")}:${limit}`;
  const cached = await actionSearchCacheDb.get(cacheKey);
  if (cached?.value) return cached.value;

  const merged = new Map<number, any>();

  const fetchPage = async (id: number) => {
    // V2 搜索逻辑增强：同时匹配 (职业专属技能) OR (职能技能)
    const jobCats = ROLE_ACTION_CATEGORY_BY_JOB[id] || [];
    const catQuery =
      jobCats.length > 0 ? ` +(${jobCats.map((cat) => `ClassJobCategory=${cat}`).join(" ")})` : "";
    // 逻辑：IsPvP=false AND (ClassJob=id OR (IsRoleAction=true AND catQuery))
    // 注意：V2 (Boilmaster) 对 URL 编码极其敏感，必须将 '+' 编码为 '%2B'，否则会被解析为空格导致 400。
    const qRaw = `+IsPvP=false +(ClassJob=${id} (+IsRoleAction=true${catQuery}))`;
    const q = `query=${qRaw.replace(/\+/g, "%2B").replace(/ /g, "%20")}`;

    // V2 实测：可以直接获取点路径对象 Icon.path 和布尔值 IsRoleAction
    const v2Cols = "row_id,Name,Icon.path,ClassJobLevel,Recast100ms,IsRoleAction";
    const res = await requestWithFallback(`/search?sheets=Action&${q}&limit=100&fields=${v2Cols}`);
    const rows = res.Results || [];
    rows.forEach((r: any) => {
      const rid = Number(r.ID) || 0;
      if (rid > 0 && !merged.has(rid)) {
        const row = {
          ...r,
          ID: rid,
          IsRoleAction: r.IsRoleAction ? 1 : 0,
          ClassJobLevel: resolveActionMinLevel(r.ClassJobLevel, {
            actionId: rid,
            isRoleAction: !!r.IsRoleAction,
          }),
        };
        merged.set(rid, row);
      }
    });
  };

  const tasks = normalized.map((id) => fetchPage(id));
  await Promise.all(tasks);

  const list = Array.from(merged.values())
    .sort((a, b) => a.ClassJobLevel - b.ClassJobLevel || a.ID - b.ID)
    .slice(0, limit);
  void actionSearchCacheDb.set({ key: cacheKey, value: list });
  return list;
}

export function handleImgError(event: Event): void {
  const target = event.target as HTMLImageElement;
  let isLocalFallback = false;
  try {
    const errorUrl = new URL(target.src, window.location.href);
    isLocalFallback = errorUrl.origin === window.location.origin;
    const subPath = extractIconSubPath(errorUrl);
    if (subPath?.endsWith(`${HIGH_RES_SUFFIX}.png`) && !target.dataset.hrFallback) {
      target.dataset.hrFallback = "1";
      target.src = buildAssetUrl(
        resolveSiteByHost(errorUrl.hostname) ?? primarySite,
        stripHighResSuffix(subPath),
      );
      return;
    }
    if (errorUrl.pathname.endsWith(`${HIGH_RES_SUFFIX}.png`) && !target.dataset.hrFallback) {
      target.dataset.hrFallback = "1";
      const normalUrl = new URL(errorUrl.toString());
      normalUrl.pathname = stripHighResSuffix(errorUrl.pathname);
      target.src = normalUrl.toString();
      return;
    }
  } catch {
    //
  }

  if (!target.src || target.dataset.tried || isLocalFallback || target.src.startsWith("data:")) {
    target.src = EMPTY_IMAGE;
    return;
  }

  if (target.src.includes("pictomancer.png")) {
    target.src = "https://souma.diemoe.net/resources/img/pictomancer.png";
    return;
  }
  if (target.src.includes("viper.png")) {
    target.src = "https://souma.diemoe.net/resources/img/viper.png";
    return;
  }

  const url = new URL(target.src, window.location.href);
  rerouteFailedImage(target, url);
}
