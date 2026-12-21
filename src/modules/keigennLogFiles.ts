import { KeigennLogEngine, type EngineOptions } from "./keigennLogEngine";

export const SMALL_LOG_BYTES = 16 * 1024 * 1024;
const PROBE_CACHE_STORAGE_KEY = "keigenn-record-2-log-probe-cache-v2";
const PROBE_CACHE_LIMIT = 1000;

export interface LocalLogFileEntry {
  key: string;
  name: string;
  size: number;
  lastModified: number;
  handle?: FileSystemFileHandle;
  file?: File;
}

export interface ScanLocalLogsResult {
  logs: LocalLogFileEntry[];
  filteredCount: number;
  unreadableCount: number;
}

export interface FileSystemDirectoryHandleCompat {
  queryPermission?: (options: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  values: () => AsyncIterableIterator<FileSystemHandle>;
}

export function isSupportedLogFileName(name: string): boolean {
  return /\.(log|txt)$/i.test(name);
}

export function getLogFileProbeKey(name: string, size: number, lastModified: number): string {
  return `${name}|${size}|${lastModified}`;
}

export function loadLogProbeCache(): Map<string, boolean> {
  const cache = new Map<string, boolean>();
  try {
    const raw = localStorage.getItem(PROBE_CACHE_STORAGE_KEY);
    if (!raw) return cache;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return cache;
    for (const item of parsed) {
      if (Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "boolean") {
        cache.set(item[0], item[1]);
      }
    }
  } catch {
    // 忽略缓存读取异常
  }
  return cache;
}

export function saveLogProbeCache(cache: Map<string, boolean>): void {
  while (cache.size > PROBE_CACHE_LIMIT) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  try {
    localStorage.setItem(PROBE_CACHE_STORAGE_KEY, JSON.stringify(Array.from(cache.entries())));
  } catch {
    // 忽略缓存写入异常
  }
}

export function hasActualCombatInText(text: string, options: EngineOptions): boolean {
  // KeigennLogEngine 仅在收到 260| 进战行后才会建立 activeCombat 并写入场次记录
  if (!text.includes("260|")) return false;
  let hasDamageRow = false;
  const probe = new KeigennLogEngine([], options, {
    onRowAppended(enc) {
      if (enc.builder.data.nonHealCount > 0) hasDamageRow = true;
    },
  });
  probe.processText(text, () => hasDamageRow);
  return (
    hasDamageRow ||
    probe.getActiveEncountersAsEncounters().some((e) => (e.columnar?.nonHealCount ?? 0) > 0)
  );
}

export async function collectDirectoryHandleEntries(
  dirHandle: FileSystemDirectoryHandle,
): Promise<{ entries: LocalLogFileEntry[]; unreadableCount: number }> {
  const compat = dirHandle as unknown as FileSystemDirectoryHandleCompat;
  const entries: LocalLogFileEntry[] = [];
  let unreadableCount = 0;

  for await (const entry of compat.values()) {
    if (entry.kind !== "file" || !isSupportedLogFileName(entry.name)) continue;
    try {
      const fileHandle = entry as FileSystemFileHandle;
      const file = await fileHandle.getFile();
      entries.push({
        key: entry.name,
        name: entry.name,
        size: file.size,
        lastModified: file.lastModified,
        handle: fileHandle,
      });
    } catch {
      unreadableCount++;
    }
  }

  return { entries, unreadableCount };
}

export function collectInputFolderEntries(files: FileList | File[]): {
  folderName: string;
  entries: LocalLogFileEntry[];
} {
  const list = Array.from(files);
  let folderName = "";
  const entries: LocalLogFileEntry[] = [];

  for (const file of list) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || "";
    if (!folderName && rel) {
      const slashIdx = rel.indexOf("/");
      if (slashIdx > 0) folderName = rel.slice(0, slashIdx);
    }
    if (rel && rel.split("/").length > 2) continue;
    if (!isSupportedLogFileName(file.name)) continue;
    entries.push({
      key: file.name,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      file,
    });
  }

  return { folderName, entries };
}

export async function scanLocalLogEntries(
  rawEntries: LocalLogFileEntry[],
  options: EngineOptions,
  probeCache?: Map<string, boolean>,
): Promise<ScanLocalLogsResult> {
  const logs: LocalLogFileEntry[] = [];
  let filteredCount = 0;
  let unreadableCount = 0;

  for (const entry of rawEntries) {
    if (!isSupportedLogFileName(entry.name)) continue;
    if (entry.size <= 0) {
      filteredCount++;
      continue;
    }

    const cacheKey = getLogFileProbeKey(entry.name, entry.size, entry.lastModified);
    if (probeCache?.has(cacheKey)) {
      if (probeCache.get(cacheKey)) {
        logs.push(entry);
      } else {
        filteredCount++;
      }
      continue;
    }

    // 仅对 <= 16MB 文件预检正文，超大文件在用户选中后交给 Worker 解析并回写缓存
    if (entry.size <= SMALL_LOG_BYTES) {
      try {
        const file = entry.file ?? (entry.handle ? await entry.handle.getFile() : undefined);
        if (!file) {
          unreadableCount++;
          continue;
        }
        const text = await file.text();
        const hasCombat = hasActualCombatInText(text, options);
        probeCache?.set(cacheKey, hasCombat);
        if (!hasCombat) {
          filteredCount++;
          continue;
        }
      } catch {
        unreadableCount++;
        continue;
      }
    }

    logs.push(entry);
  }

  logs.sort(
    (a, b) =>
      b.lastModified - a.lastModified || b.name.localeCompare(a.name, undefined, { numeric: true }),
  );

  return { logs, filteredCount, unreadableCount };
}

export function formatLogFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  const digits = unitIdx === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unitIdx]}`;
}
