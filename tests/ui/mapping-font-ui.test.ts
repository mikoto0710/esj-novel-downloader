// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { setInterfaceLocalePreference } from "../../src/storage/settings";
import { confirmRecoveredExport } from "../../src/ui/dialogs/recovery-export";
import {
    confirmIncompleteChapters,
    confirmMappingFontDownload,
    confirmMappingFontExport,
    showFormatChoice
} from "../../src/ui/popups";
import { createCachedData, createChapter, createDownloadTask } from "../support";

describe("mapping font confirmation cancellation", () => {
    it("closes as rejection when the task signal aborts", async () => {
        const controller = new AbortController();
        const confirmation = confirmMappingFontDownload(
            { task: createDownloadTask(), chapterCount: 1, fontBytes: 64, inFlightLimit: 1 },
            controller.signal
        );

        controller.abort();

        await expect(confirmation).resolves.toBe(false);
        expect(document.querySelector("#esj-mapping-confirm")).toBeNull();
    });
});

describe("incomplete chapter decision cancellation", () => {
    it("cancels the decision if its dialog is removed externally", async () => {
        const decision = confirmIncompleteChapters({ missingTasks: [createDownloadTask()], totalChapters: 1 });

        document.querySelector("#esj-incomplete-chapters")!.remove();

        await expect(decision).resolves.toBe("cancel");
    });

    it("closes as cancellation when the download signal aborts", async () => {
        const controller = new AbortController();
        const decision = confirmIncompleteChapters(
            { missingTasks: [createDownloadTask()], totalChapters: 1 },
            controller.signal
        );

        controller.abort();

        await expect(decision).resolves.toBe("cancel");
        expect(document.querySelector("#esj-incomplete-chapters")).toBeNull();
    });
});

describe("EPUB reader hint", () => {
    it("hides font options and warnings for ordinary chapters", () => {
        setInterfaceLocalePreference("zh-CN");
        showFormatChoice(createCachedData());
        const dialog = document.querySelector("#esj-format")!;
        expect(dialog.querySelector("#esj-export-font-mode, #esj-format-mapping-warning")).toBeNull();
        expect(dialog.textContent).not.toContain("若阅读器");
        dialog.querySelector<HTMLButtonElement>(".esj-common-header button")!.click();
    });

    it.each([
        ["zh-CN", "若阅读器显示乱码，可改用『还原为文字（实验）』"],
        ["zh-TW", "若閱讀器顯示亂碼，可改用『還原為文字（實驗）』"]
    ] as const)("only suggests text recovery for embedded EPUB fonts in %s", async (locale, hint) => {
        setInterfaceLocalePreference(locale);
        for (const format of ["EPUB", "HTML"] as const) {
            const decision = confirmMappingFontExport(format, { chapterCount: 1, fontBytes: 64 });
            const dialog = document.querySelector("#esj-mapping-export-confirm")!;
            expect(dialog.textContent?.includes(hint)).toBe(format === "EPUB");
            dialog.querySelector<HTMLButtonElement>("#esj-mapping-export-continue")!.click();
            await expect(decision).resolves.toBe(true);
        }
    });

    it("does not suggest recovery again for an EPUB with unsupported chapters", async () => {
        setInterfaceLocalePreference("zh-CN");
        const decision = confirmRecoveredExport("epub", [
            { chapter: createChapter(), status: "restored", doubts: [] },
            { chapter: createChapter(1), status: "unsupported", doubts: [] }
        ]);
        const dialog = document.querySelector("#esj-recovery-prompt")!;
        expect(dialog.textContent).toContain("EPUB 将嵌入 1 章");
        expect(dialog.textContent).toContain("请用支持内嵌字体的阅读器打开");
        expect(dialog.textContent).not.toContain("可改用");
        dialog.querySelector<HTMLButtonElement>("[data-return]")!.click();
        await expect(decision).resolves.toBeNull();
    });
});

describe("partial TXT consent", () => {
    it("lists every skipped chapter in order and only approves the remaining TXT after confirmation", async () => {
        setInterfaceLocalePreference("zh-CN");
        const decision = confirmRecoveredExport("txt", [
            { chapter: createChapter(), status: "ordinary", doubts: [] },
            ...["错章甲", "错章乙"].map((title) => ({
                chapter: createChapter(0, { title }),
                status: "unsupported" as const,
                doubts: []
            }))
        ]);
        const dialog = () => document.querySelector<HTMLDialogElement>("#esj-recovery-prompt")!;
        const choosePartial = () =>
            Array.from(dialog().querySelectorAll("button"))
                .find((button) => button.textContent?.includes("仅导出"))!
                .click();
        expect(dialog().textContent).toContain("导出完整 EPUB");
        expect(dialog().textContent).toContain("若阅读器显示乱码");
        choosePartial();
        await vi.waitFor(() => expect(dialog().textContent).toContain("将导出 1 章"));
        expect(dialog().textContent).not.toContain("若阅读器");
        expect(Array.from(dialog().querySelectorAll("li"), (li) => li.textContent)).toEqual(["错章甲", "错章乙"]);
        dialog().querySelector<HTMLButtonElement>("[data-return]")!.click();
        await vi.waitFor(() => expect(dialog().textContent).toContain("完整 EPUB"));
        choosePartial();
        await vi.waitFor(() => expect(dialog().textContent).toContain("将导出 1 章"));
        Array.from(dialog().querySelectorAll("button"))
            .find((b) => b.textContent === "确认导出 1 章 TXT")!
            .click();
        await expect(decision).resolves.toEqual({ action: "partial", appendix: false });
    });
});
