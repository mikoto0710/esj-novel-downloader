import { createHash } from "node:crypto";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

    it("keeps the installed version when an update is corrupted and accepts a valid retry", async () => {
        const previous = await buildRelease("1.5.4");
        const current = await buildRelease("1.5.5");

        const initial = await useRelease(previous);
        serveRelease(previous.archive);
        await initial.installGlyphLibrary();
        expect(GM_xmlhttpRequest).toHaveBeenCalledWith(expect.objectContaining({ url: previous.metadata.url }));

        const library = await useRelease(current);
        try {
            const tampered = current.archive.slice(0);
            new Uint8Array(tampered)[0] = 0;
            serveRelease(tampered);
            await expect(library.installGlyphLibrary()).rejects.toThrow(/checksum/);
            const offline = await library.openGlyphLibrary();
            expect(offline?.version).toBe("1.5.4");

            serveRelease(current.archive);
            await library.installGlyphLibrary();
            expect(GM_xmlhttpRequest).toHaveBeenCalledWith(expect.objectContaining({ url: current.metadata.url }));
            expect((await library.getInstalledGlyphLibrary())?.version).toBe("1.5.5");
            expect(offline?.version).toBe("1.5.4");
            offline?.close();
        } finally {
            await library.removeGlyphLibrary();
        }
    });

    it("rejects a download of the wrong size or manifest version", async () => {
        const release = await buildRelease("1.5.4", "1.5.3");
        const library = await useRelease(release);

        serveRelease(release.archive.slice(1));
        await expect(library.installGlyphLibrary()).rejects.toThrow(/size/);

        serveRelease(release.archive);
        await expect(library.installGlyphLibrary()).rejects.toThrow(/manifest/);

        expect(await library.getInstalledGlyphLibrary()).toBeNull();
    });

    it("reuses an imported library offline when a new script tag only changes the download URL", async () => {
        const release = await buildRelease("1.5.4");
        const library = await useRelease(release);
        serveRelease(release.archive);
        const fetch = vi.fn();
        vi.stubGlobal("fetch", fetch);

        await library.importGlyphLibrary(new File([release.archive], "local.zip"));
        expect(await library.getInstalledGlyphLibrary()).toEqual({
            version: release.metadata.version,
            bytes: release.metadata.bytes
        });

        const updated = await useRelease({
            ...release,
            metadata: { ...release.metadata, url: "https://example.test/releases/v1.5.5/esj-glyph-library-1.5.4.zip" }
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
        const current = await buildRelease("1.5.5");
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

    it("can cancel an active library download and try again", async () => {
        const release = await buildRelease("1.5.4");
        const library = await useRelease(release);
        const started = Promise.withResolvers<void>();
        const abort = vi.fn();
        vi.stubGlobal(
            "GM_xmlhttpRequest",
            vi.fn(() => {
                started.resolve();
                return { abort };
            })
        );

        const controller = new AbortController();
        const install = library.installGlyphLibrary(controller.signal);
        await started.promise;
        controller.abort();
        await expect(install).rejects.toThrow();
        expect(abort).toHaveBeenCalledOnce();
        expect(await library.getInstalledGlyphLibrary()).toBeNull();

        try {
            serveRelease(release.archive);
            await library.installGlyphLibrary();
            expect((await library.getInstalledGlyphLibrary())?.version).toBe("1.5.4");
        } finally {
            await library.removeGlyphLibrary();
        }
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
        const library = await useRelease(release);
        await library.importGlyphLibrary(new Blob([release.archive]));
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
