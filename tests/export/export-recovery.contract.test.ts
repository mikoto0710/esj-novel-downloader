// @vitest-environment jsdom

import { IDBFactory } from "fake-indexeddb";
import type { GlyphMatcher } from "../../src/content/model";
import { createDownloadHarness } from "../support/download-harness";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCachedData, createChapter, createDeferred, createDownloadTask } from "../support";
import { createMappedContent } from "../support/mapped-font-fixture";
import { deleteTestDatabase } from "../support/resources";

const mocks = vi.hoisted(() => ({
    buildEpub: vi.fn(),
    buildBookHtml: vi.fn(),
    triggerDownload: vi.fn(),
    copyText: vi.fn(async (): Promise<void> => undefined),
    addDownloadHistory: vi.fn(async (): Promise<void> => undefined),
    log: vi.fn()
}));

vi.mock("../../src/export/epub", () => ({ buildEpub: mocks.buildEpub }));
vi.mock("../../src/export/html", () => ({ buildBookHtml: mocks.buildBookHtml }));
vi.mock("../../src/ui/log-view", () => ({ log: mocks.log }));
vi.mock("../../src/browser/files", () => ({ triggerDownload: mocks.triggerDownload, copyText: mocks.copyText }));
vi.mock("../../src/storage/history", () => ({ addDownloadHistory: mocks.addDownloadHistory }));

describe("full-book export recovery contracts", () => {
    beforeEach(async () => {
        vi.resetModules();
        vi.stubGlobal("indexedDB", new IDBFactory());
        vi.clearAllMocks();
        document.body.innerHTML = "";
        document.title = "ESJZone Test";
        const { setInterfaceLocalePreference } = await import("../../src/storage/settings");
        setInterfaceLocalePreference("zh-CN");
        mocks.buildEpub.mockResolvedValue(new Blob(["epub"], { type: "application/epub+zip" }));
        mocks.buildBookHtml.mockResolvedValue(new Blob(["html"], { type: "text/html" }));
        vi.spyOn(console, "error").mockImplementation(() => undefined);
    });

    afterEach(async () => {
        const { listBrowserDiagnosticSessions } = await import("../../src/diagnostics/runtime");
        await listBrowserDiagnosticSessions();
        await deleteTestDatabase("esj-novel-downloader-diagnostics");
    });

    it("retries EPUB generation without caching a failed result", async () => {
        const epubBlob = new Blob(["valid epub"], { type: "application/epub+zip" });
        mocks.buildEpub.mockRejectedValueOnce(new Error("zip generation failed")).mockResolvedValueOnce(epubBlob);
        const { state } = await prepareExportPopup();

        click("#esj-epub");
        await waitForMessage();

        expect(state.cachedData?.epubBlob).toBeNull();
        expect((document.querySelector("#esj-epub") as HTMLButtonElement).disabled).toBe(false);
        expect(document.title).toBe("ESJZone Test");
        closeMessage();

        click("#esj-epub");
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());

        expect(mocks.buildEpub).toHaveBeenCalledTimes(2);
        expect(state.cachedData?.epubBlob).toBe(epubBlob);
        expect(mocks.addDownloadHistory).toHaveBeenCalledWith(
            expect.objectContaining({
                format: "epub",
                chapterSummary: { totalCount: 1, missingCount: 0 }
            })
        );
    });

    it("reuses a valid EPUB blob when the browser download trigger fails", async () => {
        const epubBlob = new Blob(["valid epub"], { type: "application/epub+zip" });
        mocks.buildEpub.mockResolvedValue(epubBlob);
        mocks.triggerDownload.mockImplementationOnce(() => {
            throw new Error("object URL unavailable");
        });
        const source = createCachedData();
        source.exportContext.taskId = "export-retry";
        const { state } = await prepareExportPopup(source);
        const diagnostics = await import("../../src/diagnostics/runtime");
        diagnostics.startBrowserDiagnosticSession({
            taskId: "export-retry",
            bookId: "100",
            bookTitle: "Export retry",
            pageUrl: "https://www.esjzone.cc/detail/100.html",
            sourcePageType: "detail",
            imageEnabled: false
        });
        diagnostics.finishBrowserDiagnosticSession("export-retry", "success");

        click("#esj-epub");
        await waitForMessage();

        expect(state.cachedData?.epubBlob).toBe(epubBlob);
        expect(mocks.addDownloadHistory).not.toHaveBeenCalled();
        closeMessage();

        click("#esj-epub");
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledTimes(2));

        expect(mocks.buildEpub).toHaveBeenCalledOnce();
        expect(mocks.addDownloadHistory).toHaveBeenCalledOnce();
        const [session] = (await diagnostics.listBrowserDiagnosticSessions()).history;
        expect(session).toMatchObject({ result: "success", failures: [{ scope: "export", stage: "epub-download" }] });
        expect(session.exports).toEqual([
            expect.objectContaining({
                format: "epub",
                outcome: "failed",
                generated: true,
                downloadTriggered: false,
                failureStage: "download"
            }),
            expect.objectContaining({
                format: "epub",
                outcome: "success",
                generated: true,
                downloadTriggered: true
            })
        ]);
    });

    it("does not revive an invalidated EPUB when the setting returns to its original value", async () => {
        const { setEpubTagPageSetting } = await import("../../src/storage/settings");
        const { invalidateCachedEpub } = await import("../../src/app/export");
        setEpubTagPageSetting(false);
        const pending = createDeferred<Blob>();
        mocks.buildEpub.mockReturnValueOnce(pending.promise);
        const { state } = await prepareExportPopup();
        click("#esj-epub");
        await vi.waitFor(() => expect(mocks.buildEpub).toHaveBeenCalledOnce());
        setEpubTagPageSetting(true);
        invalidateCachedEpub(state.cachedData);
        setEpubTagPageSetting(false);
        invalidateCachedEpub(state.cachedData);
        pending.resolve(new Blob(["invalidated generation"]));
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());
        expect(state.cachedData?.epubBlob).toBeNull();
        click("#esj-epub");
        await vi.waitFor(() => expect(mocks.buildEpub).toHaveBeenCalledTimes(2));
    });

    it("does not attribute an export whose original session is absent to a later task", async () => {
        const diagnostics = await import("../../src/diagnostics/runtime");
        await prepareExportPopup();
        diagnostics.startBrowserDiagnosticSession({
            taskId: "unrelated-task",
            bookId: "200",
            bookTitle: "Later book",
            pageUrl: "https://example.test/later",
            sourcePageType: "detail",
            imageEnabled: false
        });
        diagnostics.finishBrowserDiagnosticSession("unrelated-task", "failed");
        click("#esj-txt");
        expect(mocks.triggerDownload).toHaveBeenCalledOnce();
        expect((await diagnostics.listBrowserDiagnosticSessions()).history[0].exports).toEqual([]);
    });

    it("rebuilds EPUB when another page changes the tag setting", async () => {
        const { setEpubTagPageSetting } = await import("../../src/storage/settings");
        setEpubTagPageSetting(false);
        const { state } = await prepareExportPopup();
        click("#esj-epub");
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());
        setEpubTagPageSetting(true);
        click("#esj-epub");
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledTimes(2));
        expect(mocks.buildEpub).toHaveBeenCalledTimes(2);
        expect(mocks.buildEpub).toHaveBeenLastCalledWith(state.cachedData?.chapters, state.cachedData?.metadata, true);
    });

    it("reports partial TXT, mixed rich text and complete EPUB against the same recovered selection", async () => {
        const { normalizeChapterMappingFont } = await import("../../src/content/mapping-font");
        const chapters = [createChapter(0)];
        for (let index = 1; index <= 3; index++) {
            const original = createChapter(index, { content: createMappedContent() });
            chapters.push((await normalizeChapterMappingFont(original)).chapter);
        }
        const source = createCachedData({ chapters });
        const match = vi
            .fn<GlyphMatcher>()
            .mockResolvedValueOnce({ 合: "还", 成: "原", 正: "正", 文: null })
            .mockImplementationOnce(async (_font, _characters, onUnmatched) => {
                onUnmatched?.({ name: "Fixture-Bold", weight: 700 });
                return null;
            })
            .mockResolvedValueOnce({ 合: "还" });
        vi.spyOn(await import("../../src/storage/glyph-library"), "openGlyphLibrary").mockResolvedValue({
            version: "1.4.0",
            match,
            close: vi.fn()
        });
        const diagnostics = await import("../../src/diagnostics/runtime");
        const { taskId, bookId, pageUrl } = source.exportContext;
        diagnostics.startBrowserDiagnosticSession({
            taskId,
            bookId,
            bookTitle: source.metadata.title,
            pageUrl,
            sourcePageType: "detail",
            imageEnabled: false
        });
        diagnostics.finishBrowserDiagnosticSession(taskId, "success");
        await prepareExportPopup(source);
        document.querySelector<HTMLSelectElement>("#esj-export-font-mode")!.value = "restore";

        async function confirm(text: string) {
            await vi.waitFor(() => expect(recoveryButton(text)).toBeDefined());
            recoveryButton(text)!.click();
        }

        click("#esj-txt");
        await confirm("仅导出其余 2 章 TXT");
        click('#esj-recovery-prompt input[type="checkbox"]');
        await confirm("确认导出 2 章 TXT");
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());
        expect(await mocks.triggerDownload.mock.calls[0][0].text()).toContain("还原正□");
        for (const format of ["html", "epub"]) {
            click("#esj-" + format);
            await confirm("继续生成 " + format.toUpperCase());
            await vi.waitFor(() => expect(mocks.triggerDownload.mock.lastCall?.[1]).toBe("测试小说." + format));
        }
        expect(mocks.buildEpub.mock.calls[0][0][1].mappingFont).toBeUndefined();
        expect(mocks.buildBookHtml.mock.calls[0][0][2].mappingFont).toBeDefined();
        click("#esj-txt");
        await confirm("导出完整 EPUB");
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledTimes(4));
        expect(mocks.buildEpub.mock.calls[1][0]).toBe(chapters);
        expect(match).toHaveBeenCalledTimes(3);

        const [session] = (await diagnostics.listBrowserDiagnosticSessions()).history;
        const shared = {
            libraryVersion: "1.4.0",
            restoredChapters: 1,
            doubtCount: 1,
            unmatchedFonts: [{ name: "Fixture-Bold", weight: 700 }]
        };
        const mixed = { ...shared, mode: "mixed", fallbackChapters: 2, skippedChapters: 0 };
        expect(session.exports.map(({ format, mapping }) => [format, mapping])).toEqual([
            ["txt", { ...shared, mode: "restore", fallbackChapters: 0, skippedChapters: 2 }],
            ["html", mixed],
            ["epub", mixed],
            [
                "epub",
                {
                    ...shared,
                    mode: "embed",
                    restoredChapters: 0,
                    doubtCount: 0,
                    fallbackChapters: 3,
                    skippedChapters: 0
                }
            ]
        ]);
        const { formatDiagnosticSummary } = await import("../../src/ui/messages/diagnostics");
        const summary = formatDiagnosticSummary(session);
        expect(summary).toContain("字库 v1.4.0，还原 1 章，疑字 1 处，回退 2 章，跳过 0 章");
        expect(summary).toContain("未匹配字体：Fixture-Bold（字重 700）");
        expect(summary + JSON.stringify(session.exports)).not.toMatch(/还原正□|合成正文|data:font|context|txtSegment/);
        const partial = session.exports[0];
        const ordinaryOnly = { ...partial, mapping: { ...partial.mapping!, restoredChapters: 0, doubtCount: 0 } };
        expect(formatDiagnosticSummary({ ...session, exports: [ordinaryOnly] })).toContain("仅导出普通章节");
        const { setInterfaceLocalePreference } = await import("../../src/storage/settings");
        setInterfaceLocalePreference("zh-TW");
        expect(formatDiagnosticSummary(session)).toContain("未找到相符的字型：Fixture-Bold（字重 700）");
    });

    it("uses the updated library's text when exporting the same EPUB again", async () => {
        const { normalizeChapterMappingFont } = await import("../../src/content/mapping-font");
        const { chapter } = await normalizeChapterMappingFont(createChapter(0, { content: createMappedContent() }));
        const library = vi.spyOn(await import("../../src/storage/glyph-library"), "openGlyphLibrary");
        await prepareExportPopup(createCachedData({ chapters: [chapter] }));
        document.querySelector<HTMLSelectElement>("#esj-export-font-mode")!.value = "restore";

        for (const [version, replacement] of [
            ["1", "甲"],
            ["2", "乙"]
        ]) {
            library.mockResolvedValue({
                version,
                match: async () => ({ 合: replacement, 成: "成", 正: "正", 文: "文" }),
                close: () => undefined
            });
            click("#esj-epub");
            await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledTimes(Number(version)));
            expect(mocks.buildEpub.mock.lastCall?.[0][0].content).toContain(replacement + "成正文");
        }
    });

    it("shows live byte counts in the first restore prompt and cancels before saving finishes", async () => {
        const glyphLibrary = await import("../../src/storage/glyph-library");
        const open = vi.spyOn(glyphLibrary, "openGlyphLibrary").mockResolvedValue(null);
        const pending = createDeferred<void>();
        const download = vi.spyOn(glyphLibrary, "installGlyphLibrary").mockReturnValue(pending.promise);
        await prepareExportPopup(createMappedBook());
        click("#esj-txt");
        await vi.waitFor(() => expect(recoveryButton("下载实验字库")).toBeDefined());
        recoveryButton("下载实验字库")!.click();
        await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
        const [signal, report] = download.mock.lastCall!;
        const progress = document.querySelector("#esj-recovery-prompt")!;
        const bar = progress.querySelector("progress")!;
        expect(progress.textContent).toContain("下载中 · 0 B");
        report!({ loaded: 1024 * 1024, total: null });
        expect(progress.textContent).toContain("下载中 · 1.00 MiB");
        expect(progress.textContent).not.toContain("%");
        expect(bar.position).toBe(-1);
        report!({ loaded: 2 * 1024 * 1024, total: 4 * 1024 * 1024 });
        expect(progress.textContent).toContain("下载中 · 2.00 MiB / 4.00 MiB · 50%");
        expect(bar.position).toBe(0.5);
        report!("verifying");
        expect(progress.textContent).toContain("校验中…");
        expect(progress.textContent).not.toContain("下载中");
        expect(bar.position).toBe(-1);

        click("#esj-recovery-prompt [data-return]");
        expect(signal?.aborted).toBe(true);
        pending.resolve();
        await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>("#esj-txt")?.disabled).toBe(false));
        expect(document.querySelector("#esj-recovery-prompt")).toBeNull();
        expect(open).toHaveBeenCalledOnce();
        expect(mocks.triggerDownload).not.toHaveBeenCalled();
    });

    it("resumes the original export after a local glyph import retries from the first restore prompt", async () => {
        const { normalizeChapterMappingFont } = await import("../../src/content/mapping-font");
        const { chapter } = await normalizeChapterMappingFont(createChapter(0, { content: createMappedContent() }));
        const glyphLibrary = await import("../../src/storage/glyph-library");
        const { url, version } = glyphLibrary.GLYPH_RELEASE;
        vi.spyOn(glyphLibrary, "openGlyphLibrary")
            .mockResolvedValueOnce(null)
            .mockResolvedValue({
                version,
                match: async () => ({ 合: "新", 成: "编", 正: "正", 文: "文" }),
                close: () => undefined
            });
        const download = vi.spyOn(glyphLibrary, "installGlyphLibrary").mockRejectedValue(new Error("offline"));
        const importFile = vi
            .spyOn(glyphLibrary, "importGlyphLibrary")
            .mockRejectedValueOnce(new Error("wrong archive"))
            .mockResolvedValue(undefined);
        const { state } = await prepareExportPopup(createCachedData({ chapters: [chapter], exportFilename: "原选集" }));

        click("#esj-txt");
        await vi.waitFor(() => expect(recoveryButton("从文件导入")).toBeDefined());
        recoveryButton("从文件导入")!.click();
        recoveryFilePicker().dispatchEvent(new Event("cancel"));
        await vi.waitFor(() => expect(recoveryButton("下载实验字库")).toBeDefined());
        expect(importFile).not.toHaveBeenCalled();
        expect(download).not.toHaveBeenCalled();
        expect(mocks.triggerDownload).not.toHaveBeenCalled();

        recoveryButton("下载实验字库")!.click();
        await vi.waitFor(() => expect(recoveryButton("重试下载")).toBeDefined());
        const prompt = document.querySelector("#esj-recovery-prompt")!;
        expect(prompt.textContent).toContain(`v${version}`);
        recoveryButton("复制字库下载地址")!.click();
        await vi.waitFor(() => expect(prompt.textContent).toContain("字库下载地址已复制"));
        expect(prompt.textContent).not.toContain("字库下载失败");
        expect(mocks.copyText).toHaveBeenCalledWith(url);

        recoveryButton("从文件导入")!.click();
        const wrongFile = new File(["wrong"], "wrong.zip");
        selectRecoveryFile(wrongFile);
        await vi.waitFor(() =>
            expect(document.querySelector("#esj-recovery-prompt")?.textContent).toContain("导入失败")
        );
        expect(document.querySelector("#esj-recovery-prompt")?.textContent).toContain(`v${version}`);
        expect(mocks.triggerDownload).not.toHaveBeenCalled();

        // 安装期间切换书籍，导出仍应使用最初确认的选章
        state.cachedData = createCachedData({ exportFilename: "后来选集" });
        recoveryButton("从文件导入")!.click();
        const acceptedFile = new File(["valid"], "glyph.zip");
        selectRecoveryFile(acceptedFile);
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledWith(expect.any(Blob), "原选集.txt"));
        expect(importFile).toHaveBeenNthCalledWith(1, wrongFile, expect.any(AbortSignal));
        expect(importFile).toHaveBeenNthCalledWith(2, acceptedFile, expect.any(AbortSignal));
        expect(download).toHaveBeenCalledOnce();
        expect(await mocks.triggerDownload.mock.lastCall?.[0].text()).toContain("新编正文");
    });

    it("reports a read failure after importing without asking for the ZIP again", async () => {
        const library = await import("../../src/storage/glyph-library");
        vi.spyOn(library, "openGlyphLibrary")
            .mockResolvedValueOnce(null)
            .mockRejectedValueOnce(new Error("Cannot read installed library"));
        vi.spyOn(library, "importGlyphLibrary").mockResolvedValue(undefined);
        await prepareExportPopup(createMappedBook());

        click("#esj-txt");
        await vi.waitFor(() => expect(recoveryButton("从文件导入")).toBeDefined());
        selectRecoveryFile(new File(["valid"], "glyph.zip"));
        await waitForMessage();
        expect(document.querySelector("#esj-message-details")?.textContent).toContain("Cannot read installed library");
        expect(document.querySelector("#esj-recovery-prompt")).toBeNull();
    });

    it("discards a late import result when the original export window closes", async () => {
        const glyphLibrary = await import("../../src/storage/glyph-library");
        vi.spyOn(glyphLibrary, "openGlyphLibrary").mockResolvedValue(null);
        const pending = createDeferred<void>();
        const importFile = vi.spyOn(glyphLibrary, "importGlyphLibrary").mockReturnValue(pending.promise);
        const source = createMappedBook();
        const { showFormatChoice } = await prepareExportPopup(source);
        const originalButton = document.querySelector<HTMLButtonElement>("#esj-txt")!;
        originalButton.click();
        await vi.waitFor(() => expect(recoveryButton("从文件导入")).toBeDefined());
        recoveryButton("从文件导入")!.click();
        selectRecoveryFile(new File(["local archive"], "glyph.zip"));
        await vi.waitFor(() => expect(importFile).toHaveBeenCalledOnce());
        const signal = importFile.mock.lastCall?.[1];

        click('#esj-format button[aria-label="关闭"]');
        await vi.waitFor(() => expect(signal?.aborted).toBe(true));
        showFormatChoice(source);
        click("#esj-txt");
        await vi.waitFor(() => expect(recoveryButton("从文件导入")).toBeDefined());
        const newPrompt = document.querySelector("#esj-recovery-prompt");

        pending.resolve();
        await vi.waitFor(() => expect(originalButton.disabled).toBe(false));
        expect(document.querySelector("#esj-recovery-prompt")).toBe(newPrompt);
        expect(mocks.triggerDownload).not.toHaveBeenCalled();

        click("#esj-recovery-prompt [data-return]");
        await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>("#esj-txt")?.disabled).toBe(false));
    });

    it("records a retained export against its source task after another task fails", async () => {
        const diagnostics = await import("../../src/diagnostics/runtime");
        const input = {
            bookId: "100",
            bookTitle: "Book",
            pageUrl: "https://example.test/book",
            sourcePageType: "detail" as const,
            imageEnabled: false
        };
        diagnostics.startBrowserDiagnosticSession({ ...input, taskId: "original-export" });
        diagnostics.finishBrowserDiagnosticSession("original-export", "success");
        const data = createCachedData();
        await prepareExportPopup({ ...data, exportContext: { ...data.exportContext, taskId: "original-export" } });
        diagnostics.startBrowserDiagnosticSession({ ...input, taskId: "later-failure" });
        diagnostics.finishBrowserDiagnosticSession("later-failure", "failed");
        click("#esj-txt");
        const sessions = (await diagnostics.listBrowserDiagnosticSessions()).history;
        expect(sessions.find((session) => session.taskId === "original-export")?.exports).toEqual([
            expect.objectContaining({ outcome: "success", format: "txt" })
        ]);
        expect(sessions.find((session) => session.taskId === "later-failure")?.exports).toEqual([]);
    });

    it("keeps the new task title when a closed format popup finishes EPUB generation", async () => {
        const pending = createDeferred<Blob>();
        mocks.buildEpub.mockReturnValueOnce(pending.promise);
        const { state } = await prepareExportPopup(createCachedData({ exportFilename: "原始选集" }));
        click("#esj-epub");
        await vi.waitFor(() => expect(mocks.buildEpub).toHaveBeenCalledOnce());
        click("#esj-format .esj-common-header button");
        const { activateDownload } = await import("../../src/app/page-session");
        activateDownload("200", "new-task", createDownloadHarness().dependencies.cancellation);
        state.cachedData = createCachedData({ exportFilename: "后来任务" });
        document.title = "[1/3] new task";
        pending.resolve(new Blob(["epub"]));
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());
        expect(mocks.triggerDownload).toHaveBeenCalledWith(expect.any(Blob), "原始选集.epub");
        expect(document.title).toBe("[1/3] new task");
    });

    it("preserves the later export title after both format windows close and restores the base title", async () => {
        const first = createDeferred<Blob>();
        const second = createDeferred<Blob>();
        mocks.buildEpub.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const baseTitle = document.title;
        const data = createCachedData();
        const { showFormatChoice } = await prepareExportPopup(data);
        const firstButton = document.querySelector("#esj-epub") as HTMLButtonElement;
        firstButton.click();
        await vi.waitFor(() => expect(mocks.buildEpub).toHaveBeenCalledTimes(1));
        click("#esj-format .esj-common-header button");

        showFormatChoice(data);
        const secondButton = document.querySelector("#esj-epub") as HTMLButtonElement;
        secondButton.click();
        await vi.waitFor(() => expect(mocks.buildEpub).toHaveBeenCalledTimes(2));
        const laterTitle = document.title;
        click("#esj-format .esj-common-header button");

        const firstBlob = new Blob(["first epub"]);
        first.resolve(firstBlob);
        await vi.waitFor(() => expect(firstButton.disabled).toBe(false));
        const titleAfterOlderCompletion = document.title;
        const secondBlob = new Blob(["second epub"]);
        second.resolve(secondBlob);
        await vi.waitFor(() => expect(secondButton.disabled).toBe(false));

        expect.soft(titleAfterOlderCompletion).toBe(laterTitle);
        expect.soft(document.title).toBe(baseTitle);
        expect(mocks.triggerDownload).toHaveBeenNthCalledWith(1, firstBlob, expect.any(String));
        expect(mocks.triggerDownload).toHaveBeenNthCalledWith(2, secondBlob, expect.any(String));
        expect(mocks.addDownloadHistory).toHaveBeenCalledTimes(2);
    });

    it("keeps HTML retryable after a generation failure", async () => {
        mocks.buildBookHtml.mockRejectedValueOnce(new Error("HTML generation failed"));
        await prepareExportPopup();

        click("#esj-html");
        await waitForMessage();
        expect((document.querySelector("#esj-html") as HTMLButtonElement).disabled).toBe(false);
        closeMessage();

        expect(mocks.triggerDownload).not.toHaveBeenCalled();

        click("#esj-html");
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());
        expect(mocks.addDownloadHistory).toHaveBeenCalledWith(expect.objectContaining({ format: "html" }));
    });

    it("prevents duplicate HTML builds while allowing another format to export", async () => {
        const htmlBuild = createDeferred<Blob>();
        const history = createDeferred<void>();
        mocks.addDownloadHistory.mockReturnValueOnce(history.promise).mockReturnValueOnce(history.promise);
        mocks.buildBookHtml.mockReturnValue(htmlBuild.promise);
        await prepareExportPopup();

        click("#esj-html");
        click("#esj-html");
        click("#esj-txt");

        expect(mocks.buildBookHtml).toHaveBeenCalledOnce();
        expect(mocks.triggerDownload).toHaveBeenCalledOnce();
        expect(mocks.addDownloadHistory).toHaveBeenCalledWith(expect.objectContaining({ format: "txt" }));

        htmlBuild.resolve(new Blob(["html"], { type: "text/html" }));
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledTimes(2));
        expect(mocks.addDownloadHistory).toHaveBeenCalledWith(expect.objectContaining({ format: "html" }));
        await vi.waitFor(() => expect((document.querySelector("#esj-html") as HTMLButtonElement).disabled).toBe(false));
        history.resolve();
    });

    it.each([
        ["", "", "", "book.txt", "未命名小说"],
        ["卷一：上- 下", "卷一:上/下", "書名: 卷一:上/下\n", "卷一：上- 下.txt", "卷一:上/下"]
    ])(
        "uses the original book title for the snapshot and history (%s)",
        async (bookName, rawBookName, introTxt, filename, historyName) => {
            const result = await createDownloadHarness().run({
                bookId: "100",
                taskId: "book-title-export",
                bookName,
                rawBookName,
                introTxt,
                description: "",
                tags: [],
                imageEnabled: false,
                tasks: [createDownloadTask()]
            });
            if (result.status !== "ready") throw new Error("expected a ready export snapshot");
            await prepareExportPopup({ ...result.data, epubBlob: null });
            click("#esj-txt");

            expect(result.data.metadata.title).toBe(rawBookName);
            expect(mocks.triggerDownload).toHaveBeenCalledWith(expect.any(Blob), filename);
            expect(mocks.addDownloadHistory).toHaveBeenCalledWith(expect.objectContaining({ bookName: historyName }));
        }
    );

    it("keeps the captured filename while preserving the original book and selection in history", async () => {
        const rangeData = createCachedData({
            exportFilename: "  我的/选集.epub  ",
            exportContext: {
                taskId: "task-range-export",
                bookId: "100",
                rawBookName: "测试小说",
                pageUrl: "https://www.esjzone.cc/detail/100.html",
                sourcePageType: "detail",
                chapterSummary: { totalCount: 20, missingCount: 1 },
                selection: {
                    version: 2,
                    mode: "selected",
                    sourceTotalChapters: 120,
                    selectedCount: 20,
                    ranges: [{ startChapter: 101, endChapter: 120 }]
                },
                imageEnabled: false
            }
        });
        const { state } = await prepareExportPopup(rangeData);

        state.cachedData = createCachedData({ metadata: { ...rangeData.metadata, title: "Another book" } });
        click("#esj-txt");

        expect(mocks.triggerDownload).toHaveBeenCalledWith(expect.any(Blob), "我的_选集.txt");
        expect(rangeData.metadata.title).toBe("测试小说");
        await vi.waitFor(() =>
            expect(mocks.addDownloadHistory).toHaveBeenCalledWith(
                expect.objectContaining({
                    bookName: "测试小说",
                    chapterSummary: { totalCount: 20, missingCount: 1 },
                    selection: {
                        version: 2,
                        mode: "selected",
                        sourceTotalChapters: 120,
                        selectedCount: 20,
                        ranges: [{ startChapter: 101, endChapter: 120 }]
                    }
                })
            )
        );
    });

    it("reports TXT download failures with bounded details and succeeds after closing the message", async () => {
        const longMessage = `object URL failed: ${"x".repeat(2_500)}`;
        mocks.triggerDownload.mockImplementationOnce(() => {
            throw new Error(longMessage);
        });
        await prepareExportPopup();

        click("#esj-txt");
        await waitForMessage();

        const details = document.querySelector("#esj-message-details")?.textContent || "";
        expect(details.length).toBeLessThan(longMessage.length);
        expect(mocks.addDownloadHistory).not.toHaveBeenCalled();
        closeMessage();

        click("#esj-txt");
        expect(mocks.triggerDownload).toHaveBeenCalledTimes(2);
        await vi.waitFor(() => expect(mocks.addDownloadHistory).toHaveBeenCalledOnce());
    });

    it("restores TXT export after Blob construction fails", async () => {
        const NativeBlob = globalThis.Blob;
        await prepareExportPopup();

        class ThrowingBlob {
            constructor() {
                throw new Error("blob allocation failed");
            }
        }

        vi.stubGlobal("Blob", ThrowingBlob);

        click("#esj-txt");
        await waitForMessage();
        expect(document.querySelector("#esj-message-details")?.textContent).toContain("blob allocation failed");
        expect(mocks.triggerDownload).not.toHaveBeenCalled();
        closeMessage();

        vi.stubGlobal("Blob", NativeBlob);
        click("#esj-txt");
        expect(mocks.triggerDownload).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(mocks.addDownloadHistory).toHaveBeenCalledOnce());
    });

    it("releases the replaced EPUB confirmation and exports the confirmed HTML", async () => {
        await prepareExportPopup(createMappedBook());

        click("#esj-epub");
        click("#esj-html");
        await vi.waitFor(() => expect((document.querySelector("#esj-epub") as HTMLButtonElement).disabled).toBe(false));
        click("#esj-mapping-export-continue");

        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());
        expect(mocks.triggerDownload).toHaveBeenCalledWith(expect.any(Blob), "测试小说.html");
        expect(mocks.buildEpub).not.toHaveBeenCalled();
    });

    it("restores mapped EPUB controls after confirmation is cancelled", async () => {
        const source = createMappedBook();
        source.exportContext.taskId = "mapped-cancel";
        await prepareExportPopup(source);
        const diagnostics = await import("../../src/diagnostics/runtime");
        diagnostics.startBrowserDiagnosticSession({
            taskId: "mapped-cancel",
            bookId: "101",
            bookTitle: "Mapped cancel",
            pageUrl: "https://www.esjzone.cc/detail/101.html",
            sourcePageType: "detail",
            imageEnabled: false
        });
        diagnostics.finishBrowserDiagnosticSession("mapped-cancel", "success");

        click("#esj-epub");
        await vi.waitFor(() => expect(document.querySelector("#esj-mapping-export-confirm")).not.toBeNull());
        click("#esj-mapping-export-confirm .esj-common-header button");
        await vi.waitFor(() => expect((document.querySelector("#esj-epub") as HTMLButtonElement).disabled).toBe(false));
        expect(mocks.buildEpub).not.toHaveBeenCalled();
        expect((await diagnostics.listBrowserDiagnosticSessions()).history[0].exports).toEqual([
            expect.objectContaining({ format: "epub", outcome: "cancelled", generated: false })
        ]);

        click("#esj-epub");
        await vi.waitFor(() => expect(document.querySelector("#esj-mapping-export-continue")).not.toBeNull());
        click("#esj-mapping-export-continue");
        await vi.waitFor(() => expect(mocks.triggerDownload).toHaveBeenCalledOnce());
        expect(mocks.buildEpub).toHaveBeenCalledOnce();
    });
});

function createMappedBook() {
    const mappedChapter = createChapter(0, {
        mappingFont: {
            family: "1",
            blob: new Blob([new Uint8Array(64)], { type: "font/woff2" }),
            mediaType: "font/woff2",
            sha256: "a".repeat(64)
        }
    });
    return createCachedData({ chapters: [mappedChapter] });
}

async function prepareExportPopup(data = createCachedData()) {
    const [{ state }, { showFormatChoice }] = await Promise.all([
        import("../../src/app/page-session"),
        import("../../src/ui/popups")
    ]);
    state.cachedData = data;
    state.originalTitle = document.title;
    showFormatChoice(data);
    return { state, showFormatChoice };
}

function recoveryButton(text: string): HTMLButtonElement | undefined {
    return Array.from(document.querySelectorAll<HTMLButtonElement>("#esj-recovery-prompt button")).find(
        (button) => button.textContent === text
    );
}

function recoveryFilePicker(): HTMLInputElement {
    return document.querySelector<HTMLInputElement>('#esj-recovery-prompt input[type="file"][accept=".zip"]')!;
}

function selectRecoveryFile(file: File): void {
    const input = recoveryFilePicker();
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new Event("change"));
}

function click(selector: string): void {
    const element = document.querySelector(selector) as HTMLElement | null;
    if (!element) {
        throw new Error(`missing test element: ${selector}`);
    }
    element.click();
}

async function waitForMessage(): Promise<void> {
    await vi.waitFor(() => {
        expect(document.querySelector("#esj-message-popup")).not.toBeNull();
    });
}

function closeMessage(): void {
    click("#esj-message-close");
}
