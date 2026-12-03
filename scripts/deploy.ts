import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { deflateRawSync } from "node:zlib";

interface KodApiResponse<T = unknown> {
  code: boolean | number;
  data: T;
  info?: string;
}

interface KodEntry {
  name: string;
  path: string;
  type?: "folder" | "file";
  mtime?: number | string;
  size?: number;
}

interface KodPathListData {
  current?: { path?: string };
  folderList?: KodEntry[];
  fileList?: KodEntry[];
}

interface ZipEntryInput {
  archivePath: string;
  diskPath: string;
}

const KOD_STATIC_SALT = "2&$%@(*@(djfhj1923";
const SALT_CHARSET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

function loadEnvFiles(rootDir: string): void {
  for (const filename of [".env", ".env.local"]) {
    const filePath = path.join(rootDir, filename);
    if (!fs.existsSync(filePath)) continue;
    try {
      process.loadEnvFile(filePath);
    } catch {
      // 忽略格式异常的本地 env 文件，交由后续必填项校验提示
    }
  }
}

function md5Hex(input: string): string {
  return createHash("md5").update(input, "utf8").digest("hex");
}

function randomSalt(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += SALT_CHARSET[bytes[i]! % SALT_CHARSET.length];
  }
  return out;
}

// 与 KodExplorer 4.x 前端 util.js 的 authCrypt.encode 保持一致（Discuz authcode 变体）
function authCryptEncode(plainText: string, key: string): string {
  const ckeyLength = 4;
  const keyHash = md5Hex(key);
  const keya = md5Hex(keyHash.slice(0, 16));
  const keyb = md5Hex(keyHash.slice(16, 32));
  const keyc = md5Hex(`${Date.now()}${Math.random()}`).slice(-ckeyLength);
  const cryptKey = keya + md5Hex(keya + keyc);
  const keyLength = cryptKey.length;

  const payload = `0000000000${md5Hex(plainText + keyb).slice(0, 16)}${plainText}`;
  const payloadBytes = Buffer.from(payload, "utf8");

  const box = new Uint8Array(256);
  const rndKey = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    box[i] = i;
    rndKey[i] = cryptKey.charCodeAt(i % keyLength);
  }

  for (let j = 0, i = 0; i < 256; i++) {
    j = (j + box[i]! + rndKey[i]!) % 256;
    const tmp = box[i]!;
    box[i] = box[j]!;
    box[j] = tmp;
  }

  const out = Buffer.allocUnsafe(payloadBytes.length);
  for (let a = 0, j = 0, i = 0; i < payloadBytes.length; i++) {
    a = (a + 1) % 256;
    j = (j + box[a]!) % 256;
    const tmp = box[a]!;
    box[a] = box[j]!;
    box[j] = tmp;
    out[i] = payloadBytes[i]! ^ box[(box[a]! + box[j]!) % 256]!;
  }

  const encoded = out.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, ".");
  return keyc + encoded;
}

function encodeKodPassword(password: string): string {
  const prefix = randomSalt(5);
  return prefix + authCryptEncode(password, prefix + KOD_STATIC_SALT);
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// 纯 Node.js 零依赖生成标准 ZIP，避免 Windows/Linux 命令行工具差异
function createZipBuffer(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const raw = fs.readFileSync(entry.diskPath);
    const compressed = deflateRawSync(raw);
    const nameBuf = Buffer.from(entry.archivePath.replace(/\\/g, "/"), "utf8");
    const checksum = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 文件名标志
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralSize, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, endRecord]);
}

function collectFiles(
  rootDir: string,
  options: { excludeTopLevelDirs?: Set<string> } = {},
): ZipEntryInput[] {
  const results: ZipEntryInput[] = [];

  function walk(currentDir: string, relPrefix: string, isRoot: boolean): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (isRoot && entry.isDirectory() && options.excludeTopLevelDirs?.has(entry.name)) {
        continue;
      }
      const diskPath = path.join(currentDir, entry.name);
      const archivePath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(diskPath, archivePath, false);
      } else if (entry.isFile()) {
        results.push({ archivePath, diskPath });
      }
    }
  }

  walk(rootDir, "", true);
  return results;
}

class KodClient {
  private readonly baseUrl: string;
  private readonly cookies = new Map<string, string>();

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private captureCookies(res: Response): void {
    const headersWithCookies = res.headers as Headers & { getSetCookie?: () => string[] };
    const setCookies = headersWithCookies.getSetCookie?.() ?? [];
    for (const raw of setCookies) {
      const pair = raw.split(";")[0]?.trim();
      if (!pair) continue;
      const eqIdx = pair.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = pair.slice(0, eqIdx).trim();
      const value = pair.slice(eqIdx + 1).trim();
      if (value) {
        this.cookies.set(name, value);
      }
    }
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...extra };
    if (this.cookies.size > 0) {
      headers["Cookie"] = Array.from(this.cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    }
    const csrfToken = this.cookies.get("X-CSRF-TOKEN");
    if (csrfToken) {
      headers["X-CSRF-TOKEN"] = csrfToken;
    }
    return headers;
  }

  private async requestJson<T>(route: string, init: RequestInit = {}): Promise<KodApiResponse<T>> {
    const url = `${this.baseUrl}/index.php?${route}`;
    const res = await fetch(url, {
      ...init,
      headers: this.buildHeaders(init.headers as Record<string, string> | undefined),
    });
    this.captureCookies(res);

    const text = await res.text();
    let parsed: KodApiResponse<T>;
    try {
      parsed = JSON.parse(text) as KodApiResponse<T>;
    } catch {
      throw new Error(`接口 ${route} 返回非 JSON 内容 (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    if (!parsed.code) {
      const detail =
        typeof parsed.data === "string"
          ? parsed.data
          : parsed.info || JSON.stringify(parsed.data ?? parsed);
      throw new Error(`接口 ${route} 调用失败: ${detail}`);
    }
    return parsed;
  }

  async login(username: string, password: string): Promise<void> {
    const initRes = await fetch(`${this.baseUrl}/index.php?user/login`, {
      headers: this.buildHeaders(),
    });
    this.captureCookies(initRes);

    const encrypted = encodeKodPassword(password);
    const params = new URLSearchParams({
      name: username,
      salt: "1",
      checkCode: "",
      password: encrypted,
      rememberPassword: "1",
      isAjax: "1",
    });

    await this.requestJson(`user/loginSubmit&${params.toString()}`);
  }

  async pathList(dirPath: string): Promise<KodPathListData> {
    const params = new URLSearchParams({ path: dirPath });
    const res = await this.requestJson<KodPathListData>(`explorer/pathList&${params.toString()}`);
    return res.data;
  }

  async mkdir(dirPath: string): Promise<void> {
    const params = new URLSearchParams({ path: dirPath });
    await this.requestJson(`explorer/mkdir&${params.toString()}`);
  }

  async uploadFile(remoteDir: string, filename: string, fileBuffer: Buffer): Promise<string> {
    const form = new FormData();
    form.append("upload_to", remoteDir);
    form.append("name", filename);
    form.append("file", new Blob([new Uint8Array(fileBuffer)]), filename);

    const params = new URLSearchParams({ upload_to: remoteDir });
    const res = await this.requestJson<unknown>(`explorer/fileUpload&${params.toString()}`, {
      method: "POST",
      body: form,
    });
    if (typeof res.info === "string" && res.info.endsWith(filename)) {
      return res.info;
    }
    return joinRemotePath(remoteDir, filename);
  }

  async unzip(remoteZipPath: string, pathToDir: string): Promise<void> {
    const params = new URLSearchParams({
      path: remoteZipPath,
      pathTo: pathToDir,
      to_this: "1",
    });
    await this.requestJson(`explorer/unzip&${params.toString()}`);
  }

  async deleteItems(items: Array<{ path: string; type: "file" | "folder" }>): Promise<void> {
    if (items.length === 0) return;
    const body = new URLSearchParams({ dataArr: JSON.stringify(items) });
    await this.requestJson("explorer/pathDelete", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      body: body.toString(),
    });
  }
}

function normalizeRemoteDir(dir: string): string {
  return dir.endsWith("/") ? dir : `${dir}/`;
}

function joinRemotePath(baseDir: string, segment: string): string {
  const normalizedBase = normalizeRemoteDir(baseDir);
  const cleanSegment = segment.replace(/^\/+|\/+$/g, "");
  return `${normalizedBase}${cleanSegment}`;
}

async function ensureRemoteDir(
  client: KodClient,
  parentDir: string,
  folderName: string,
): Promise<string> {
  const listing = await client.pathList(parentDir);
  const existing = listing.folderList?.find((f) => f.name === folderName);
  if (existing?.path) {
    return normalizeRemoteDir(existing.path);
  }
  const basePath = listing.current?.path
    ? normalizeRemoteDir(listing.current.path)
    : normalizeRemoteDir(parentDir);
  const targetPath = joinRemotePath(basePath, folderName);
  await client.mkdir(targetPath);
  return normalizeRemoteDir(targetPath);
}

async function cleanupDeployArtifacts(client: KodClient, remoteDir: string): Promise<void> {
  const listing = await client.pathList(remoteDir);
  const artifacts: Array<{ path: string; type: "file" | "folder" }> = [];
  for (const file of listing.fileList ?? []) {
    if (file.name.startsWith("__deploy_")) {
      artifacts.push({ path: file.path, type: "file" });
    }
  }
  for (const folder of listing.folderList ?? []) {
    if (folder.name.startsWith("__deploy_")) {
      artifacts.push({ path: folder.path, type: "folder" });
    }
  }
  if (artifacts.length > 0) {
    await client.deleteItems(artifacts);
  }
}

async function uploadDirectEntries(
  client: KodClient,
  baseRemoteDir: string,
  entries: ZipEntryInput[],
): Promise<void> {
  const entriesByDir = new Map<string, ZipEntryInput[]>();
  for (const entry of entries) {
    const normalized = entry.archivePath.replace(/\\/g, "/");
    const relDir = path.posix.dirname(normalized);
    const list = entriesByDir.get(relDir) ?? [];
    list.push(entry);
    entriesByDir.set(relDir, list);
  }

  for (const [relDir, dirEntries] of entriesByDir.entries()) {
    let targetDir = baseRemoteDir;
    if (relDir !== "." && relDir !== "") {
      for (const segment of relDir.split("/")) {
        targetDir = await ensureRemoteDir(client, targetDir, segment);
      }
    }

    for (const entry of dirEntries) {
      const name = path.posix.basename(entry.archivePath.replace(/\\/g, "/"));
      const buf = fs.readFileSync(entry.diskPath);
      await client.uploadFile(targetDir, name, buf);
    }
  }
}

function parseMtimeSeconds(mtime: number | string | undefined): number | null {
  if (mtime === undefined || mtime === null) return null;
  if (typeof mtime === "number" && Number.isFinite(mtime)) {
    return mtime > 1e12 ? Math.floor(mtime / 1000) : mtime;
  }
  if (typeof mtime === "string") {
    const asNum = Number(mtime);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum > 1e12 ? Math.floor(asNum / 1000) : asNum;
    }
    const parsed = Date.parse(mtime);
    if (!Number.isNaN(parsed)) {
      return Math.floor(parsed / 1000);
    }
  }
  return null;
}

// 双重保护：保留最近 keepBuilds 个上传批次，且保留 cleanupDays 天内的所有旧文件
function selectExpiredAssets(
  remoteFiles: KodEntry[],
  currentAssetNames: Set<string>,
  options: { cleanupDays: number; keepBuilds: number; batchGapSec: number },
): KodEntry[] {
  const nowSec = Math.floor(Date.now() / 1000);
  const cutoffSec = nowSec - options.cleanupDays * 86400;

  const withTime = remoteFiles
    .map((entry) => ({ entry, mtime: parseMtimeSeconds(entry.mtime) }))
    .filter((item): item is { entry: KodEntry; mtime: number } => item.mtime !== null)
    .sort((a, b) => b.mtime - a.mtime);

  const protectedBatchPaths = new Set<string>();
  let batchCount = 0;
  let lastBatchMtime: number | null = null;

  for (const item of withTime) {
    if (lastBatchMtime === null || lastBatchMtime - item.mtime > options.batchGapSec) {
      batchCount += 1;
      lastBatchMtime = item.mtime;
    }
    if (batchCount <= options.keepBuilds) {
      protectedBatchPaths.add(item.entry.path);
    }
  }

  return withTime
    .filter(({ entry, mtime }) => {
      if (currentAssetNames.has(entry.name)) return false;
      if (protectedBatchPaths.has(entry.path)) return false;
      return mtime < cutoffSec;
    })
    .map(({ entry }) => entry);
}

function parseArgs(argv: string[]) {
  const flags = new Set(argv);
  const distIdx = argv.indexOf("--dist-dir");
  const distDir = distIdx >= 0 && argv[distIdx + 1] ? argv[distIdx + 1]! : "dist";
  const targetIdx = argv.indexOf("--target-dir");
  const targetDir = targetIdx >= 0 && argv[targetIdx + 1] ? argv[targetIdx + 1]! : undefined;
  return {
    dryRun: flags.has("--dry-run"),
    skipCleanup: flags.has("--skip-cleanup"),
    distDir,
    targetDir,
  };
}

async function main(): Promise<void> {
  const rootDir = process.cwd();
  loadEnvFiles(rootDir);

  const { dryRun, skipCleanup, distDir, targetDir } = parseArgs(process.argv.slice(2));
  const absDistDir = path.resolve(rootDir, distDir);
  const absAssetsDir = path.join(absDistDir, "assets");

  if (!fs.existsSync(absDistDir)) {
    throw new Error(`未找到构建目录: ${absDistDir}，请先执行构建。`);
  }
  if (!fs.existsSync(absAssetsDir)) {
    throw new Error(`未找到资源目录: ${absAssetsDir}，请先执行构建。`);
  }

  const kodUrl = process.env.KOD_URL?.trim();
  const username = process.env.KOD_USERNAME?.trim();
  const password = process.env.KOD_PASSWORD;
  const targetDirName = (
    targetDir?.trim() ||
    process.env.KOD_TARGET_DIR?.trim() ||
    "ff14-overlay-vue"
  ).replace(/^\/+|\/+$/g, "");
  const cleanupDays = Number(process.env.KOD_CLEANUP_DAYS ?? "15");
  const keepBuilds = Number(process.env.KOD_KEEP_BUILDS ?? "2");
  const batchGapSec = Number(process.env.KOD_BATCH_GAP_SEC ?? "600");

  if (!kodUrl || !username || !password) {
    throw new Error(
      "缺少 KOD_URL、KOD_USERNAME 或 KOD_PASSWORD。请在项目根目录创建 .env（参考 .env.example）或通过环境变量传入。",
    );
  }

  const assetEntries = collectFiles(absAssetsDir);
  const rootEntries = collectFiles(absDistDir, { excludeTopLevelDirs: new Set(["assets"]) });

  if (assetEntries.length === 0) {
    throw new Error(`目录 ${absAssetsDir} 为空，中止部署。`);
  }
  if (rootEntries.length === 0) {
    throw new Error(`目录 ${absDistDir} 下缺少入口文件（如 index.html），中止部署。`);
  }

  console.log(`[deploy] 目标站点: ${kodUrl}`);
  console.log(`[deploy] 目标目录: ${targetDirName}`);
  console.log(`[deploy] 待上传 assets 文件: ${assetEntries.length} 个`);
  console.log(`[deploy] 待上传根目录其余文件: ${rootEntries.length} 个`);

  if (dryRun) {
    console.log("[deploy] --dry-run 模式：仅演练登录与旧文件扫描，不执行上传或删除。");
  }

  const client = new KodClient(kodUrl);
  console.log("[deploy] 正在登录可道云...");
  await client.login(username, password);
  console.log("[deploy] 登录成功。");

  const rootListing = await client.pathList("");
  const rootPath = rootListing.current?.path ? normalizeRemoteDir(rootListing.current.path) : "/";
  const remoteTargetDir = await ensureRemoteDir(client, rootPath, targetDirName);
  const remoteAssetsDir = await ensureRemoteDir(client, remoteTargetDir, "assets");
  console.log(`[deploy] 远端路径已就绪: ${remoteTargetDir}`);

  if (!dryRun) {
    const assetsZipName = `__deploy_assets_${Date.now()}.zip`;
    console.log("[deploy] 阶段 1/3: 打包并上传 assets...");
    const assetsZip = createZipBuffer(assetEntries);
    const remoteAssetsZipPath = await client.uploadFile(remoteAssetsDir, assetsZipName, assetsZip);
    await client.unzip(remoteAssetsZipPath, remoteAssetsDir);

    const sampleAssetName = path.posix.basename(assetEntries[0]!.archivePath.replace(/\\/g, "/"));
    const verifyListing = await client.pathList(remoteAssetsDir);
    const sampleExists = (verifyListing.fileList ?? []).some((f) => f.name === sampleAssetName);
    await cleanupDeployArtifacts(client, remoteAssetsDir);
    if (!sampleExists) {
      throw new Error(
        `assets 解压校验失败：未在 ${remoteAssetsDir} 中找到 ${sampleAssetName}，已中止更新入口文件。`,
      );
    }
    console.log("[deploy] 阶段 1/3 完成：assets 已解压就绪。");

    console.log("[deploy] 阶段 2/3: 上传 index.html 及根目录其余文件...");
    await cleanupDeployArtifacts(client, remoteTargetDir);
    await uploadDirectEntries(client, remoteTargetDir, rootEntries);
    console.log("[deploy] 阶段 2/3 完成：入口文件已更新。");
  }

  if (!skipCleanup) {
    console.log(
      `[deploy] 阶段 3/3: 检查旧版 assets（保留最近 ${keepBuilds} 次构建批次及 ${cleanupDays} 天内文件）...`,
    );
    const assetsListing = await client.pathList(remoteAssetsDir);
    const remoteFiles = assetsListing.fileList ?? [];
    const currentAssetNames = new Set(assetEntries.map((e) => path.posix.basename(e.archivePath)));
    const expired = selectExpiredAssets(remoteFiles, currentAssetNames, {
      cleanupDays,
      keepBuilds,
      batchGapSec,
    });

    if (expired.length === 0) {
      console.log("[deploy] 没有需要清理的过期旧文件。");
    } else if (dryRun) {
      console.log(`[deploy] --dry-run 命中 ${expired.length} 个可清理旧文件：`);
      for (const item of expired.slice(0, 20)) {
        console.log(`  - ${item.name}`);
      }
      if (expired.length > 20) {
        console.log(`  ... 另有 ${expired.length - 20} 个文件`);
      }
    } else {
      const BATCH_SIZE = 50;
      for (let i = 0; i < expired.length; i += BATCH_SIZE) {
        const chunk = expired.slice(i, i + BATCH_SIZE);
        await client.deleteItems(chunk.map((item) => ({ path: item.path, type: "file" })));
      }
      console.log(`[deploy] 已清理 ${expired.length} 个过期旧文件。`);
    }
  }

  console.log("[deploy] 部署流程全部完成。");
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[deploy] 部署失败: ${message}`);
  process.exit(1);
});
