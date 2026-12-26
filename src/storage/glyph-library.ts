import { unzipSync } from "fflate";
import { createStore, del, get, set } from "idb-keyval";
import { startGlyphWorker } from "../browser/glyph-worker";
import type { GlyphMatcher } from "../content/model";
import { fetchWithTimeout, type DownloadProgress } from "../browser/request";
import { GLYPH_RELEASE } from "./glyph-release";

export { GLYPH_RELEASE };

export type ReportGlyphProgress = (progress: DownloadProgress | "verifying") => void;

interface InstalledGlyphLibrary {
    version: string;
    bytes: number;
}

interface StoredGlyphLibrary {
    archive: Blob;
    sha256: string;
}

const store = createStore("esj_glyph_library", "library");
const libraryKey = "installed";
const libraryLock = "esj-novel-downloader:glyph-library";
const downloadTimeout = 60_000;
let installing: Promise<void> | null = null;

function verificationKey(sha256: string): string {
    return `esj_glyph_library_verified_${sha256}`;
}

async function readInstalled() {
    const stored = await get<StoredGlyphLibrary>(libraryKey, store);
    if (!stored || !(stored.archive instanceof Blob) || !/^[a-f0-9]{64}$/.test(stored.sha256)) {
        return null;
    }

    const metadata = GM_getValue<InstalledGlyphLibrary | null>(verificationKey(stored.sha256), null);
    if (!metadata || metadata.bytes !== stored.archive.size) {
        return null;
    }

    return { ...stored, metadata };
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

function verifyManifest(bytes: Uint8Array, version: string): void {
    const entries = new Set<string>();
    const files = unzipSync(bytes, {
        filter: ({ name }) => {
            entries.add(name);
            return name === "manifest.json";
        }
    });
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"])) as {
        format?: number;
        version?: string;
    } | null;
    if (
        manifest?.format !== 1 ||
        manifest.version !== version ||
        !entries.has("worker.js") ||
        !entries.has("profiles.json")
    ) {
        throw new Error("Invalid glyph library manifest");
    }
}

/**
 * 读取已安装字库的版本与大小，不解压字库或启动 Worker
 */
export async function getInstalledGlyphLibrary(): Promise<InstalledGlyphLibrary | null> {
    return (await readInstalled())?.metadata ?? null;
}

async function verifyAndStoreArchive(archive: Blob, signal?: AbortSignal): Promise<void> {
    const { version, bytes, sha256: expectedHash } = GLYPH_RELEASE;
    signal?.throwIfAborted();
    if (archive.size !== bytes) {
        throw new Error("Glyph library size mismatch");
    }
    const content = new Uint8Array(await archive.arrayBuffer());
    if ((await sha256(content)) !== expectedHash) {
        throw new Error("Glyph library checksum mismatch");
    }
    verifyManifest(content, version);
    signal?.throwIfAborted();

    // IndexedDB 对页面可见，独立记录可信指纹，打开任何版本的 Worker 前必须重验
    await GM.setValue(verificationKey(expectedHash), { version, bytes });
    signal?.throwIfAborted();

    // 用已校验的字节构造 Blob，避免将本地文件名和修改时间写入字库
    const verified: StoredGlyphLibrary = { archive: new Blob([content]), sha256: expectedHash };
    await set(libraryKey, verified, store);
}

async function install(signal?: AbortSignal, onProgress?: ReportGlyphProgress): Promise<void> {
    await navigator.locks.request(libraryLock, signal ? { signal } : {}, async () => {
        const { url, sha256: expectedHash } = GLYPH_RELEASE;

        const installed = await readInstalled();
        if (installed?.sha256 === expectedHash) {
            const content = new Uint8Array(await installed.archive.arrayBuffer());
            if ((await sha256(content)) === expectedHash) {
                signal?.throwIfAborted();
                return;
            }
        }

        const response = await fetchWithTimeout(url, { credentials: "omit" }, downloadTimeout, signal, onProgress);
        signal?.throwIfAborted();
        onProgress?.("verifying");
        await verifyAndStoreArchive(await response.blob(), signal);
    });
}

/**
 * 下载并校验当前发行包，验证通过后以单个事务替换已安装的 ZIP
 */
export function installGlyphLibrary(signal?: AbortSignal, onProgress?: ReportGlyphProgress): Promise<void> {
    if (signal || onProgress) {
        return install(signal, onProgress);
    }
    installing ??= install().finally(() => {
        installing = null;
    });
    return installing;
}

/**
 * 校验用户选择的当前发行包，通过后替换已安装的 ZIP
 */
export async function importGlyphLibrary(archive: Blob, signal?: AbortSignal): Promise<void> {
    await navigator.locks.request(libraryLock, signal ? { signal } : {}, () => verifyAndStoreArchive(archive, signal));
}

/**
 * 等待当前安装操作结束并移除 ZIP，已打开的导出仍持有原快照
 */
export async function removeGlyphLibrary(): Promise<void> {
    await navigator.locks.request(libraryLock, () => del(libraryKey, store));
}

export interface GlyphLibrary {
    version: string;
    match: GlyphMatcher;
    close(): void;
}

/**
 * 固定本次导出的字库版本，第一次匹配时才校验本地 ZIP 和启动 Worker
 */
export async function openGlyphLibrary(): Promise<GlyphLibrary | null> {
    const installed = await readInstalled();
    if (!installed) {
        return null;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let worker: Promise<GlyphMatcher | null> | undefined;

    const load = async () => {
        const archive = await installed.archive.arrayBuffer();
        const content = new Uint8Array(archive);
        const digest = await sha256(content);
        if (signal.aborted) {
            return null;
        }
        if (digest !== installed.sha256) {
            throw new Error("Installed glyph library checksum mismatch");
        }
        const files = unzipSync(content, { filter: ({ name }) => name === "worker.js" });
        return startGlyphWorker(files["worker.js"], archive, signal);
    };

    return {
        version: installed.metadata.version,
        async match(font, characters, onUnmatched) {
            if (signal.aborted) {
                return null;
            }
            const match = await (worker ??= load());
            return match ? match(font, characters, onUnmatched) : null;
        },
        close() {
            controller.abort();
        }
    };
}
