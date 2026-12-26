// @vitest-environment jsdom

import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    createCachedData,
    useFakeClock,
    createDeferred,
    createChapterFixture,
    createDetailPageFixture,
    createProtectedChapterFixture,
    installDocumentFixture
} from "../support";
import { deleteTestDatabase } from "../support/resources";
import { createMappedContent } from "../support/mapped-font-fixture";

function simulateInstalledGlyphLibrary(matches: Record<string, string | null> | null) {
    const open = vi.fn().mockResolvedValue({
        version: "fixture",
        match: vi.fn().mockResolvedValue(matches),
        close: vi.fn()
    });
    vi.doMock("../../src/storage/glyph-library", async (importOriginal) => ({
        ...(await importOriginal<typeof import("../../src/storage/glyph-library")>()),
        openGlyphLibrary: open
    }));
    return open;
}

describe("full-book and single-chapter export isolation", () => {
    const clickMock = vi.fn();
    const createObjectUrlMock = vi.fn((blob: Blob) => {
        void blob;
        return "blob:single-chapter";
    });

    beforeEach(() => {
        vi.resetModules();
        vi.doUnmock("../../src/site/images");
        vi.doUnmock("../../src/storage/history");
        vi.doUnmock("../../src/storage/glyph-library");
        vi.stubGlobal("indexedDB", new IDBFactory());
        vi.stubGlobal("BroadcastChannel", undefined);
        const fixture = new DOMParser().parseFromString(createChapterFixture({ title: "单章测试" }), "text/html");
        installDocumentFixture(fixture);
        const NativeURL = globalThis.URL;

        class TestURL extends NativeURL {
            static createObjectURL = createObjectUrlMock;
            static revokeObjectURL = vi.fn();
        }

        vi.stubGlobal("URL", TestURL);
        vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(clickMock);
    });

    afterEach(async () => {
        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        await listBrowserDiagnosticSessions();
        await deleteTestDatabase("esj-novel-downloader-diagnostics");
    });

    it("preserves full-book data when exporting single TXT", async () => {
        const openGlyphLibrary = simulateInstalledGlyphLibrary(null);
        const { state } = await import("../../src/app/page-session");
        const { downloadCurrentPage } = await import("../../src/app/single-download");
        const fullBookData = createCachedData();
        state.cachedData = fullBookData;

        await downloadCurrentPage("txt");

        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        const diagnostic = (await listBrowserDiagnosticSessions()).history[0];

        expect(state.cachedData).toBe(fullBookData);
        expect(state.cachedData?.metadata.title).toBe("测试小说");
        expect(clickMock).toHaveBeenCalledOnce();
        expect(openGlyphLibrary).not.toHaveBeenCalled();
        expect(diagnostic.exports[0]).not.toHaveProperty("mapping");
        expect(diagnostic).toMatchObject({
            result: "success",
            book: { sourcePageType: "single" },
            task: { phase: "export-ready", totalChapters: 1, completedChapters: 1 },
            exports: [
                expect.objectContaining({
                    scope: "single",
                    format: "txt",
                    outcome: "success",
                    generated: true,
                    downloadTriggered: true
                })
            ]
        });
    });

    it.each([
        ["<p>单章测试</p>\n<p>第一行<br>第二行</p>\n<div>最后一行</div>", "第一行\n第二行\n最后一行"],
        ["<p>单章测试的开头</p>\n<p>正文</p>", "单章测试的开头\n正文"]
    ])("exports complete TXT lines from %s", async (content, expected) => {
        document.querySelector(".forum-content")!.innerHTML = content;
        const { downloadCurrentPage } = await import("../../src/app/single-download");

        await downloadCurrentPage("txt");

        expect(await createObjectUrlMock.mock.calls[0][0].text()).toMatch(new RegExp(`\\n\\n${expected}$`));
    });

    it.each(["restored", "proof", "cancelled"] as const)(
        "exports restored single TXT metadata and lines only after any necessary consent (%s)",
        async (outcome) => {
            document.querySelector(".forum-content")!.innerHTML = createMappedContent().replace(
                "<p>合成正文</p>",
                "<p>甲乙丙丁戊<br>己庚辛壬癸</p>"
            );
            simulateInstalledGlyphLibrary({
                甲: "春",
                乙: outcome === "restored" ? "夏" : null,
                丙: "秋",
                丁: "冬",
                戊: "雪",
                己: "朝",
                庚: "午",
                辛: "夕",
                壬: "夜",
                癸: "雨"
            });
            const { downloadCurrentPage } = await import("../../src/app/single-download");
            const exporting = downloadCurrentPage("txt");

            if (outcome !== "restored") {
                try {
                    await vi.waitFor(() =>
                        expect(document.querySelector("#esj-recovery-prompt")?.textContent).toContain("□")
                    );
                    expect(clickMock).not.toHaveBeenCalled();
                    document
                        .querySelector<HTMLButtonElement>(
                            outcome === "cancelled"
                                ? "#esj-recovery-prompt [data-return]"
                                : "#esj-recovery-prompt .esj-primary"
                        )!
                        .click();
                } finally {
                    document.querySelector("#esj-recovery-prompt")?.remove();
                    await exporting;
                }
            } else {
                await exporting;
            }

            const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
            const [record] = (await listBrowserDiagnosticSessions()).history[0].exports;
            if (outcome === "cancelled") {
                expect(createObjectUrlMock).not.toHaveBeenCalled();
                expect(record.outcome).toBe("cancelled");
                expect(record).not.toHaveProperty("mapping");
                return;
            }
            expect(record.mapping).toEqual({
                mode: "restore",
                libraryVersion: "fixture",
                restoredChapters: 1,
                doubtCount: outcome === "restored" ? 0 : 1,
                fallbackChapters: 0,
                skippedChapters: 0,
                unmatchedFonts: []
            });
            expect((clickMock.mock.contexts[0] as HTMLAnchorElement).download).toBe("单章测试.txt");
            const line = outcome === "restored" ? "春夏秋冬雪" : "春□秋冬雪";
            expect(await createObjectUrlMock.mock.calls[0][0].text()).toBe(
                `单章测试\n章节作者\n本章URL: ${location.href}\n\n${line}\n朝午夕夜雨`
            );
        }
    );

    it("downloads and records original-font HTML after confirming unsupported single TXT", async () => {
        document.querySelector(".forum-content")!.innerHTML = createMappedContent();
        simulateInstalledGlyphLibrary(null);
        const addDownloadHistory = vi.fn().mockResolvedValue(undefined);
        vi.doMock("../../src/storage/history", () => ({ addDownloadHistory }));
        const { downloadCurrentPage } = await import("../../src/app/single-download");
        const exporting = downloadCurrentPage("txt");

        try {
            await vi.waitFor(() =>
                expect(document.querySelector("#esj-recovery-prompt .esj-primary")?.textContent).toContain("HTML")
            );
            expect(document.querySelector("#esj-recovery-prompt")?.textContent).toContain("单章测试");
            expect(clickMock).not.toHaveBeenCalled();
            document.querySelector<HTMLButtonElement>("#esj-recovery-prompt .esj-primary")!.click();
        } finally {
            document.querySelector("#esj-recovery-prompt")?.remove();
            await exporting;
        }

        expect((clickMock.mock.contexts[0] as HTMLAnchorElement).download).toBe("单章测试.html");
        const html = await createObjectUrlMock.mock.calls[0][0].text();
        expect(html).toContain("data:font/woff2;base64,");
        expect(html).toContain("合成正文");
        expect(addDownloadHistory).toHaveBeenCalledWith(expect.objectContaining({ format: "html" }));
        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        expect((await listBrowserDiagnosticSessions()).history[0].exports).toMatchObject([
            {
                format: "html",
                outcome: "success",
                downloadTriggered: true,
                mapping: {
                    mode: "embed",
                    libraryVersion: "fixture",
                    restoredChapters: 0,
                    doubtCount: 0,
                    fallbackChapters: 1,
                    skippedChapters: 0,
                    unmatchedFonts: [{ name: null, weight: null }]
                }
            }
        ]);
    });

    it("combines the single HTML mode choice and confirmation without changing the default", async () => {
        document.querySelector(".forum-content")!.innerHTML = createMappedContent();
        const open = simulateInstalledGlyphLibrary(null);
        const { setMappingExportMode, getMappingExportMode } = await import("../../src/storage/settings");
        setMappingExportMode("restore");
        const { downloadCurrentPage } = await import("../../src/app/single-download");
        const exporting = downloadCurrentPage("html");

        try {
            await vi.waitFor(() => expect(document.querySelector("#esj-single-html-mode")).not.toBeNull());
            const mode = document.querySelector<HTMLSelectElement>("#esj-single-html-mode")!;
            expect(mode.value).toBe("restore");
            mode.value = "embed";
            mode.dispatchEvent(new Event("change"));
            expect(document.getElementById(mode.getAttribute("aria-describedby")!)?.textContent).toContain("KiB");
            expect(clickMock).not.toHaveBeenCalled();
            document.querySelector<HTMLButtonElement>("#esj-mapping-export-continue")!.click();
        } finally {
            document.querySelector("#esj-mapping-export-confirm")?.remove();
            await exporting;
        }

        expect(open).not.toHaveBeenCalled();
        expect((clickMock.mock.contexts[0] as HTMLAnchorElement).download).toBe("单章测试.html");
        expect(getMappingExportMode()).toBe("restore");
        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        expect((await listBrowserDiagnosticSessions()).history[0].exports[0].mapping).toMatchObject({
            mode: "embed",
            libraryVersion: null,
            fallbackChapters: 0
        });
    });

    it("reports only the restored single HTML output when the original font is removed", async () => {
        document.querySelector(".forum-content")!.innerHTML = createMappedContent();
        simulateInstalledGlyphLibrary({ 合: "还", 成: "原", 正: "正", 文: "文" });
        const { setMappingExportMode } = await import("../../src/storage/settings");
        setMappingExportMode("restore");
        const { downloadCurrentPage } = await import("../../src/app/single-download");
        const exporting = downloadCurrentPage("html");
        await vi.waitFor(() => expect(document.querySelector("#esj-single-html-mode")).not.toBeNull());
        document.querySelector<HTMLButtonElement>("#esj-mapping-export-continue")!.click();
        await exporting;

        const html = await createObjectUrlMock.mock.calls[0][0].text();
        expect(html).toContain("还原正文");
        expect(html).not.toContain("data:font/");
        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        expect((await listBrowserDiagnosticSessions()).history[0].exports[0]).toMatchObject({
            format: "html",
            mapping: { mode: "restore", libraryVersion: "fixture", restoredChapters: 1, fallbackChapters: 0 }
        });
    });

    it("records an inline image failure without failing a single-chapter export", async () => {
        GM_setValue("enable_image_download", true);
        vi.doMock("../../src/site/images", () => ({
            processHtmlImages: vi.fn().mockResolvedValue({
                processedHtml: '<p>正文保留</p><img src="https://example.test/image.jpg">',
                images: [],
                failCount: 1,
                failures: [
                    {
                        stage: "request",
                        code: "image-request-failed",
                        message: "图片请求在重试后仍失败",
                        count: 1
                    }
                ]
            })
        }));

        const { downloadCurrentPage } = await import("../../src/app/single-download");
        await downloadCurrentPage("html");

        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        const diagnostic = (await listBrowserDiagnosticSessions()).history[0];

        expect(clickMock).toHaveBeenCalledOnce();
        expect(diagnostic).toMatchObject({ result: "success", book: { sourcePageType: "single" } });
        expect(diagnostic.failures).toEqual([
            expect.objectContaining({
                scope: "image",
                imageFailureCount: 1,
                chapter: expect.objectContaining({ index: 1 })
            })
        ]);
    });

    it("keeps the original book name in single-chapter history", async () => {
        document.body.insertAdjacentHTML(
            "beforeend",
            '<nav class="entry-navigation"><a class="view-all" href="/detail/432.html">详情</a></nav>'
        );
        const detail = createDetailPageFixture({ bookName: "原书: 一/二" });
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(detail.documentElement.outerHTML)));
        const addDownloadHistory = vi.fn().mockResolvedValue(undefined);
        vi.doMock("../../src/storage/history", () => ({ addDownloadHistory }));
        const { downloadCurrentPage } = await import("../../src/app/single-download");

        await downloadCurrentPage("html");

        expect((clickMock.mock.contexts[0] as HTMLAnchorElement).download).toBe("[原书： 一- 二] 单章测试.html");
        expect(addDownloadHistory).toHaveBeenCalledWith(
            expect.objectContaining({ bookId: "432", bookName: "原书: 一/二" })
        );
    });

    it("records a failed single-chapter export in diagnostics", async () => {
        createObjectUrlMock.mockImplementationOnce(() => {
            throw new Error("object URL failed");
        });

        const { downloadCurrentPage } = await import("../../src/app/single-download");
        await downloadCurrentPage("txt");
        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        const diagnostic = (await listBrowserDiagnosticSessions()).history[0];

        expect(diagnostic).toMatchObject({
            result: "failed",
            book: { sourcePageType: "single" },
            task: { phase: "failed", failedChapters: 1 }
        });
        expect(diagnostic.failures).toEqual([
            expect.objectContaining({ scope: "export", stage: "single-txt", message: "object URL failed" })
        ]);
        expect(diagnostic.exports).toEqual([
            expect.objectContaining({
                scope: "single",
                format: "txt",
                outcome: "failed",
                generated: true,
                downloadTriggered: false,
                failureStage: "download"
            })
        ]);
        await vi.waitFor(() => expect(document.querySelector("#esj-message-diagnostic")).not.toBeNull());
    });

    it("awaits single history failure after immediate URL cleanup but retains triggered success", async () => {
        const history = createDeferred<void>();
        const addHistory = vi.fn(() => history.promise);
        vi.doMock("../../src/storage/history", () => ({ addDownloadHistory: addHistory }));
        const { downloadCurrentPage } = await import("../../src/app/single-download");
        let settled = false;
        const running = downloadCurrentPage("txt").then(() => {
            settled = true;
        });
        await vi.waitFor(() => expect(addHistory).toHaveBeenCalledOnce());
        expect(settled).toBe(false);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:single-chapter");
        expect(document.querySelector("a[download]")).toBeNull();
        history.reject(new Error("history unavailable"));
        await running;
        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        expect((await listBrowserDiagnosticSessions()).history[0]).toMatchObject({
            result: "failed",
            exports: [{ outcome: "success", generated: true, downloadTriggered: true, failureStage: null }]
        });
        expect(document.querySelector("#esj-message-popup")).not.toBeNull();
    });

    it("cleans a failed book click while retaining the 60-second URL lifetime", async () => {
        const { triggerDownload } = await import("../../src/browser/files");
        const clock = useFakeClock();
        const triggered = vi.fn();
        clickMock.mockImplementationOnce(() => {
            throw new Error("click failed");
        });
        try {
            expect(() => triggerDownload(new Blob(["book"]), "book.txt", { onTriggered: triggered })).toThrow(
                "click failed"
            );
            expect(triggered).not.toHaveBeenCalled();
            expect(document.querySelector("a[download]")).toBeNull();
            expect(URL.revokeObjectURL).not.toHaveBeenCalled();
            await clock.advanceBy(59_999);
            expect(URL.revokeObjectURL).not.toHaveBeenCalled();
            await clock.advanceBy(1);
            expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:single-chapter");
        } finally {
            clock.restore();
        }
    });

    it("retains the click marker and immediately revokes when single anchor removal fails", async () => {
        const removeChild = document.body.removeChild.bind(document.body);
        vi.spyOn(document.body, "removeChild").mockImplementation((node) => {
            removeChild(node);
            throw new Error("removal failed after detach");
        });
        const { downloadCurrentPage } = await import("../../src/app/single-download");
        await downloadCurrentPage("txt");
        expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:single-chapter");
        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        expect((await listBrowserDiagnosticSessions()).history[0]).toMatchObject({
            result: "failed",
            exports: [{ outcome: "success", generated: true, downloadTriggered: true }]
        });
    });

    it("prompts for native unlock without exporting a protected single chapter", async () => {
        const fixture = new DOMParser().parseFromString(
            createProtectedChapterFixture({ title: "Protected chapter" }),
            "text/html"
        );
        installDocumentFixture(fixture);

        const [{ downloadCurrentPage }, { setInterfaceLocalePreference }] = await Promise.all([
            import("../../src/app/single-download"),
            import("../../src/storage/settings")
        ]);
        setInterfaceLocalePreference("zh-CN");
        await downloadCurrentPage("txt");

        expect(document.querySelector("#esj-protected-chapter")).toBeNull();
        expect(document.querySelector("#esj-message-popup")).not.toBeNull();
        expect(clickMock).not.toHaveBeenCalled();
    });
});
