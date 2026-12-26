import { createHash } from "node:crypto";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFakeClock } from "../support/async";
import { getUserscriptApiMocks } from "../support/gm";
import { useTemporaryIndexedDB } from "../support/resources";

async function buildRelease(version: string, manifestVersion = version) {
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify({ format: 1, version: manifestVersion }));
    zip.file("profiles.json", JSON.stringify([{ test: true }]));
    zip.file("worker.js", "self.onmessage = () => {}");
    const archive = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
    return {
        archive,
        metadata: {
            version,
            bytes: archive.byteLength,
            sha256: createHash("sha256").update(new Uint8Array(archive)).digest("hex"),
            url: `https://example.test/releases/v${version}.zip`
        }
    };
}

type Release = Awaited<ReturnType<typeof buildRelease>>;

async function useRelease(release: Release) {
    vi.resetModules();
    vi.doMock("../../src/storage/glyph-release", () => ({ GLYPH_RELEASE: release.metadata }));
    return import("../../src/storage/glyph-library");
}

function serveRelease(archive: ArrayBuffer, status = 200) {
    vi.stubGlobal(
        "GM_xmlhttpRequest",
        vi.fn((request: Tampermonkey.Request<unknown>) => {
            const response: Tampermonkey.Response<unknown> = {
                status,
                statusText: status === 200 ? "OK" : "Failed",
                response: new Blob([archive]),
                responseText: "",
                responseXML: null,
                responseHeaders: "",
                finalUrl: String(request.url),
                readyState: 4,
                context: undefined
            };
            request.onload?.call(response, response);
            return { abort() {} };
        })
    );
}

function reportBytes(request: Tampermonkey.Request<unknown>, loaded: number, total: number, lengthComputable = true) {
    const event = { loaded, total, lengthComputable } as Tampermonkey.ProgressResponse<unknown>;
    request.onprogress?.call(event, event);
}

describe("glyph library installation", () => {
    let disposeDatabase: () => Promise<void>;
    beforeEach(() => {
        disposeDatabase = useTemporaryIndexedDB();
        vi.stubGlobal("navigator", {
            locks: {
                request: (
                    _name: string,
                    optionsOrAction: LockOptions | (() => Promise<unknown>),
                    action?: () => Promise<unknown>
                ) => {
                    if (typeof optionsOrAction === "function") {
                        return optionsOrAction();
                    }
                    optionsOrAction.signal?.throwIfAborted();
                    return action!();
                }
            }
        });
        const { setValue } = getUserscriptApiMocks();
        vi.stubGlobal("GM", { setValue });
    });
    afterEach(() => disposeDatabase());

    it("persists a verified release until removed", async () => {
        const release = await buildRelease("1.5.4");
        const library = await useRelease(release);
        expect(await library.getInstalledGlyphLibrary()).toBeNull();

        try {
            serveRelease(release.archive);
            await library.installGlyphLibrary();
            expect(await library.getInstalledGlyphLibrary()).toEqual({
                version: "1.5.4",
                bytes: release.archive.byteLength
            });
        } finally {
            await library.removeGlyphLibrary();
        }
        expect(await library.getInstalledGlyphLibrary()).toBeNull();
    });

    it("keeps the legacy library after a corrupt v1 download and accepts a valid retry", async () => {
        const previous = await buildRelease("1.5.4");
        const current = await buildRelease("1");

        const initial = await useRelease(previous);
        serveRelease(previous.archive);
        await initial.installGlyphLibrary();
        expect(GM_xmlhttpRequest).toHaveBeenCalledWith(expect.objectContaining({ url: previous.metadata.url }));

        const library = await useRelease(current);
        try {
            const tampered = current.archive.slice(0);
            new Uint8Array(tampered)[0] = 0;
            serveRelease(tampered);
            const progress = vi.fn();
            await expect(library.installGlyphLibrary(undefined, progress)).rejects.toThrow(/checksum/);
            expect(progress).toHaveBeenCalledExactlyOnceWith("verifying");
            const offline = await library.openGlyphLibrary();
            expect(offline?.version).toBe("1.5.4");

            serveRelease(current.archive);
            const writing = Promise.withResolvers<void>();
            const saved = Promise.withResolvers<void>();
            const { values, setValue } = getUserscriptApiMocks();
            setValue.mockImplementationOnce(async (key: string, value: unknown) => {
                writing.resolve();
                await saved.promise;
                values.set(key, value);
            });
            const retry = library.installGlyphLibrary(undefined, progress);
            await writing.promise;
            expect(GM_xmlhttpRequest).toHaveBeenCalledWith(expect.objectContaining({ url: current.metadata.url }));
            // 下载结束后迟到的进度不能覆盖校验状态，保存前仍只能读取旧版
            reportBytes(vi.mocked(GM_xmlhttpRequest).mock.calls[0][0], 100, 100);
            expect(progress).toHaveBeenLastCalledWith("verifying");
            expect((await library.getInstalledGlyphLibrary())?.version).toBe("1.5.4");
            saved.resolve();
            await retry;
            expect((await library.getInstalledGlyphLibrary())?.version).toBe("1");
            expect(offline?.version).toBe("1.5.4");
            offline?.close();
        } finally {
            await library.removeGlyphLibrary();
        }
    });

    it("rejects a download of the wrong size or manifest version", async () => {
        const release = await buildRelease("1", "1.5.4");
        const library = await useRelease(release);

        serveRelease(release.archive.slice(1));
        await expect(library.installGlyphLibrary()).rejects.toThrow(/size/);

        serveRelease(release.archive);
        await expect(library.installGlyphLibrary()).rejects.toThrow(/manifest/);

        expect(await library.getInstalledGlyphLibrary()).toBeNull();
    });

    it("reuses an imported v1 archive offline even if its download URL changes", async () => {
        const release = await buildRelease("1");
        const library = await useRelease(release);
        serveRelease(release.archive);
        const fetch = vi.fn();
        vi.stubGlobal("fetch", fetch);

        await library.importGlyphLibrary(new File([release.archive], "local.zip"));
        expect(await library.getInstalledGlyphLibrary()).toEqual({
            version: release.metadata.version,
            bytes: release.metadata.bytes
        });

        await library.installGlyphLibrary();
        const updated = await useRelease({
            ...release,
            metadata: { ...release.metadata, url: "https://example.test/releases/v1.5.5/esj-glyph-library-v1.zip" }
        });
        const offline = await updated.openGlyphLibrary();
        expect(offline?.version).toBe(release.metadata.version);
        offline?.close();
        await updated.installGlyphLibrary();
        expect(GM_xmlhttpRequest).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });

    it("checks the selected archive even when the pinned release is already installed", async () => {
        const release = await buildRelease("1.5.4");
        const library = await useRelease(release);
        serveRelease(release.archive);
        await library.installGlyphLibrary();

        await expect(library.importGlyphLibrary(new Blob(["not a library"]))).rejects.toThrow(/size/);
        const tampered = release.archive.slice(0);
        new Uint8Array(tampered)[0] = 0;
        await expect(library.importGlyphLibrary(new Blob([tampered]))).rejects.toThrow(/checksum/);
        expect(await library.getInstalledGlyphLibrary()).toEqual({
            version: release.metadata.version,
            bytes: release.metadata.bytes
        });
    });

    it("preserves a previous release when writing or cancelling a local import and accepts a valid retry", async () => {
        const previous = await buildRelease("1.5.4");
        const current = await buildRelease("1");
        const initial = await useRelease(previous);
        await initial.importGlyphLibrary(new Blob([previous.archive]));

        const library = await useRelease(current);
        const archive = new Blob([current.archive]);
        const put = IDBObjectStore.prototype.put;
        vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (this: IDBObjectStore, value, key) {
            const request = put.call(this, value, key);
            request.addEventListener("success", () => this.transaction.abort(), { once: true });
            return request;
        });
        await expect(library.importGlyphLibrary(archive)).rejects.toBeDefined();
        expect((await library.getInstalledGlyphLibrary())?.version).toBe(previous.metadata.version);

        const controller = new AbortController();
        getUserscriptApiMocks().setValue.mockImplementationOnce(() => controller.abort());
        await expect(library.importGlyphLibrary(archive, controller.signal)).rejects.toMatchObject({
            name: "AbortError"
        });
        expect((await library.getInstalledGlyphLibrary())?.version).toBe(previous.metadata.version);

        await library.importGlyphLibrary(archive);
        expect((await library.getInstalledGlyphLibrary())?.version).toBe(current.metadata.version);
        expect(GM_xmlhttpRequest).not.toHaveBeenCalled();
    });

    it.each(["cancel", "timeout", "missing timeout callback"])("can retry a slow download after %s", async (end) => {
        const release = await buildRelease("1.5.4");
        const library = await useRelease(release);
        const started = Promise.withResolvers<Tampermonkey.Request<unknown>>();
        const abort = vi.fn();
        vi.stubGlobal(
            "GM_xmlhttpRequest",
            vi.fn((request: Tampermonkey.Request<unknown>) => {
                started.resolve(request);
                return { abort };
            })
        );

        const controller = new AbortController();
        const progress = vi.fn();
        const clock = useFakeClock(0, { toFake: ["setTimeout", "clearTimeout"] });
        try {
            const install = library.installGlyphLibrary(controller.signal, progress);
            const failure = expect(install).rejects.toThrow(end === "cancel" ? "User Aborted" : "Timeout");
            const request = await started.promise;
            expect(request).toMatchObject({ anonymous: true, timeout: 60_000 });
            reportBytes(request, 5, 100, false);
            reportBytes(request, 10, 0);
            reportBytes(request, 20, 15);
            reportBytes(request, 25, 100);
            reportBytes(request, -1, 100);
            await clock.advanceBy(59_999);
            expect(progress.mock.calls.map(([value]) => value)).toEqual([
                { loaded: 5, total: null },
                { loaded: 10, total: null },
                { loaded: 20, total: null },
                { loaded: 25, total: 100 }
            ]);
            expect(abort).not.toHaveBeenCalled();
            if (end === "cancel") {
                controller.abort();
            } else if (end === "timeout") {
                request.ontimeout?.();
            } else {
                await clock.advanceBy(1);
            }
            await failure;
            expect(abort).toHaveBeenCalledTimes(end === "timeout" ? 0 : 1);
            expect(vi.getTimerCount()).toBe(0);
            reportBytes(request, 100, 100);
            expect(progress).toHaveBeenCalledTimes(4);
            expect(await library.getInstalledGlyphLibrary()).toBeNull();
        } finally {
            clock.restore();
        }

        serveRelease(release.archive);
        await library.installGlyphLibrary(undefined, progress);
        expect(progress).toHaveBeenLastCalledWith("verifying");
        expect((await library.getInstalledGlyphLibrary())?.version).toBe("1.5.4");
    });
    it("reports a browser Worker startup failure as an error instead of an unsupported font", async () => {
        const release = await buildRelease("1.5.4");
        const library = await useRelease(release);
        serveRelease(release.archive);
        await library.installGlyphLibrary();
        vi.stubGlobal(
            "Worker",
            class BlockedWorker {
                constructor() {
                    throw new DOMException("Worker blocked by content security policy", "SecurityError");
                }
            }
        );

        const snapshot = await library.openGlyphLibrary();
        try {
            await expect(snapshot?.match(new Blob(["font"]), "章")).rejects.toThrow(/Worker blocked/);
        } finally {
            snapshot?.close();
            await library.removeGlyphLibrary();
        }
    });

    it("associates unmatched fonts with out-of-order replies and accepts legacy replies", async () => {
        const release = await buildRelease("1.5.6");
        const initial = await useRelease(release);
        await initial.importGlyphLibrary(new Blob([release.archive]));
        const library = await useRelease(await buildRelease("1"));
        const pending = Promise.withResolvers<void>();
        const replies: ((response: object) => void)[] = [];
        vi.stubGlobal(
            "Worker",
            class DeferredWorker {
                onmessage?: (event: { data: unknown }) => void;

                postMessage({ id, archive }: { id: number; archive?: ArrayBuffer }) {
                    const reply = (response: object) => this.onmessage?.({ data: { id, ...response } });
                    if (archive) {
                        reply({ result: true });
                        return;
                    }
                    replies.push(reply);
                    if (replies.length === 4) {
                        pending.resolve();
                    }
                }

                terminate() {}
            }
        );

        const snapshot = (await library.openGlyphLibrary())!;
        expect(snapshot.version).toBe("1.5.6");
        const regular = { name: "Synthetic-Regular", weight: 400 };
        const bold = { name: "Synthetic-Bold", weight: 700 };
        const first = vi.fn();
        const second = vi.fn();
        const unexpected = vi.fn();
        try {
            const results = Promise.all([
                snapshot.match(new Blob(), "甲", first),
                snapshot.match(new Blob(), "乙", second),
                snapshot.match(new Blob(), "丙", unexpected),
                snapshot.match(new Blob(), "丁", unexpected)
            ]);
            await pending.promise;
            replies[1]({ result: null, unmatchedFont: bold });
            replies[0]({ result: null, unmatchedFont: regular });
            // 旧版回包没有字体信息，成功回包即使携带额外字段也不能记为未匹配
            replies[2]({ result: null });
            replies[3]({ result: { 丁: "字" }, unmatchedFont: bold });
            await expect(results).resolves.toEqual([null, null, null, { 丁: "字" }]);
            expect(first).toHaveBeenCalledExactlyOnceWith(regular);
            expect(second).toHaveBeenCalledExactlyOnceWith(bold);
            expect(unexpected).not.toHaveBeenCalled();
        } finally {
            snapshot?.close();
            await library.removeGlyphLibrary();
        }
    });

    it("reports a Worker crash to every pending match", async () => {
        const release = await buildRelease("1.5.4");
        const library = await useRelease(release);
        serveRelease(release.archive);
        await library.installGlyphLibrary();
        vi.stubGlobal(
            "Worker",
            class CrashingWorker {
                onmessage?: (event: { data: { id: number; result: true } }) => void;

                onerror?: (event: { error: Error }) => void;

                postMessage(message: { id: number; archive?: ArrayBuffer }) {
                    queueMicrotask(() => {
                        if (message.archive) {
                            this.onmessage?.({ data: { id: message.id, result: true } });
                        } else {
                            this.onerror?.({ error: new Error("Decoder crashed") });
                        }
                    });
                }

                terminate() {}
            }
        );

        const snapshot = await library.openGlyphLibrary();
        try {
            await Promise.all([
                expect(snapshot?.match(new Blob(["font A"]), "章")).rejects.toThrow(/Worker failed/),
                expect(snapshot?.match(new Blob(["font B"]), "節")).rejects.toThrow(/Worker failed/)
            ]);
        } finally {
            snapshot?.close();
            await library.removeGlyphLibrary();
        }
    });
});
