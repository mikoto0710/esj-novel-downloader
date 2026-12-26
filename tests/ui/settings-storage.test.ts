// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as locks from "../../src/storage/book-lock";
import * as glyphLibrary from "../../src/storage/glyph-library";
import * as files from "../../src/browser/files";
import { state } from "../../src/app/page-session";
import { createSettingsPanel } from "../../src/ui/dialogs/settings";
import { fullCleanup } from "../../src/ui/dom";
import { getMappingExportMode, setInterfaceLocalePreference } from "../../src/storage/settings";
import { createCachedData, createDeferred } from "../support";
import { getUserscriptApiMocks } from "../support/gm";

it("saves the selected default from font settings and reflects it after returning", async () => {
    setInterfaceLocalePreference("zh-CN");
    vi.spyOn(glyphLibrary, "getInstalledGlyphLibrary").mockResolvedValue(null);
    try {
        expect(getMappingExportMode()).toBe("embed");
        createSettingsPanel();
        document.querySelector<HTMLButtonElement>("#esj-font-settings-button")!.click();
        const dialog = document.querySelector<HTMLDialogElement>("#esj-font-settings")!;
        expect(dialog.open).toBe(true);
        await vi.waitFor(() => expect(dialog.textContent).toContain("未安装"));
        dialog.querySelector<HTMLInputElement>('input[value="restore"]')!.click();
        expect(getMappingExportMode()).toBe("restore");

        dialog.close();
        expect(document.querySelector("#esj-font-settings")).toBeNull();
        expect(document.querySelector("#esj-settings")?.textContent).toContain("还原为文字");

        fullCleanup();
        createSettingsPanel();
        expect(document.querySelector("#esj-settings")?.textContent).toContain("还原为文字");
    } finally {
        fullCleanup();
    }
});

it("reports download progress in font settings and only switches versions after saving a retry", async () => {
    setInterfaceLocalePreference("zh-TW");
    vi.spyOn(glyphLibrary, "getInstalledGlyphLibrary").mockResolvedValue({ version: "1.5.4", bytes: 1024 });
    const saved = createDeferred<void>();
    const download = vi
        .spyOn(glyphLibrary, "installGlyphLibrary")
        .mockRejectedValueOnce(new Error("Timeout"))
        .mockReturnValueOnce(saved.promise);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
        createSettingsPanel();
        document.querySelector<HTMLButtonElement>("#esj-font-settings-button")!.click();
        const section = document.querySelector<HTMLElement>("#esj-font-settings .esj-font-library")!;
        const primary = () => section.querySelector<HTMLButtonElement>(".esj-primary");
        await vi.waitFor(() => expect(primary()?.textContent).toBe("下載字庫"));
        primary()!.click();
        await vi.waitFor(() => expect(primary()?.textContent).toBe("重試下載"));
        expect(section.querySelector("progress")).toBeNull();

        primary()!.click();
        const report = download.mock.lastCall![1]!;
        const bar = section.querySelector("progress")!;
        const notice = section.querySelector('[role="status"]')!;
        expect(notice.textContent).toBe("下載中 · 0 B");
        expect(bar.position).toBe(-1);
        report({ loaded: 512, total: null });
        expect(notice.textContent).toBe("下載中 · 512 B");
        report({ loaded: 1024, total: 3072 });
        expect(notice.textContent).toBe("下載中 · 1.00 KiB / 3.00 KiB · 33%");
        expect(bar.position).toBeCloseTo(1 / 3);
        report({ loaded: 3072, total: 3072 });
        expect(section.textContent).toContain("已安裝 v1.5.4");
        report("verifying");
        expect(notice.textContent).toBe("驗證中…");
        expect(bar.position).toBe(-1);
        expect(section.textContent).toContain("已安裝 v1.5.4");
        expect(section.querySelector("button")).toBeNull();

        saved.resolve();
        await vi.waitFor(() => expect(section.textContent).toContain(`已安裝 v${glyphLibrary.GLYPH_RELEASE.version} `));
        expect(section.querySelector("progress")).toBeNull();
        expect(notice.textContent).toBe("");
    } finally {
        fullCleanup();
    }
});

it("keeps the installed glyph library through download failure and picker cancellation until a file is imported", async () => {
    const { version, url } = glyphLibrary.GLYPH_RELEASE;
    setInterfaceLocalePreference("zh-CN");
    vi.spyOn(glyphLibrary, "getInstalledGlyphLibrary").mockResolvedValue({ version: "1.5.4", bytes: 1024 });
    const download = vi.spyOn(glyphLibrary, "installGlyphLibrary").mockRejectedValue(new Error("offline"));
    const importFile = vi.spyOn(glyphLibrary, "importGlyphLibrary").mockResolvedValue(undefined);
    const copy = vi.spyOn(files, "copyText").mockRejectedValue(new Error("clipboard unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
        createSettingsPanel();
        document.querySelector<HTMLButtonElement>("#esj-font-settings-button")!.click();
        const dialog = document.querySelector<HTMLDialogElement>("#esj-font-settings")!;
        const button = (text: string) =>
            Array.from(dialog.querySelectorAll("button")).find((item) => item.textContent === text);
        const picker = () => dialog.querySelector<HTMLInputElement>('input[type="file"][accept=".zip"]')!;

        await vi.waitFor(() => expect(button("下载字库")).toBeDefined());
        expect(dialog.textContent).toContain(`可安装字库 v${version} `);
        button("下载字库")!.click();
        await vi.waitFor(() => expect(button("重试下载")).toBeDefined());
        expect(dialog.textContent).toContain("已安装 v1.5.4");
        const failure = Array.from(dialog.querySelectorAll('[role="status"]')).find((status) =>
            status.textContent.includes("字库下载失败")
        );
        expect(failure?.textContent).toContain(`v${version} `);
        button("复制字库下载地址")!.click();
        const fallback = () => dialog.querySelector<HTMLInputElement>("input[readonly]:not([hidden])");
        await vi.waitFor(() => expect(fallback()?.value).toBe(url));
        expect(dialog.textContent).toContain("复制失败，请手动复制下方地址");
        expect(dialog.textContent).not.toContain("字库下载失败");
        expect(copy).toHaveBeenCalledWith(url);

        button("从文件导入")!.click();
        picker().dispatchEvent(new Event("cancel"));
        expect(importFile).not.toHaveBeenCalled();
        expect(dialog.textContent).toContain("已安装 v1.5.4");

        button("从文件导入")!.click();
        const file = new File(["local archive"], "glyph.zip", { type: "application/zip" });
        Object.defineProperty(picker(), "files", { value: [file] });
        picker().dispatchEvent(new Event("change"));
        await vi.waitFor(() => expect(dialog.textContent).toContain(`已安装 v${version} `));
        expect(dialog.textContent).toContain("字库已导入");
        expect(button("下载字库")).toBeUndefined();
        expect(button("从文件导入")).toBeDefined();
        expect(importFile).toHaveBeenCalledWith(file, expect.any(AbortSignal));
        expect(download).toHaveBeenCalledOnce();
    } finally {
        fullCleanup();
    }
});

describe("settings storage failures", () => {
    beforeEach(() => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(locks, "listActiveBookDownloadLocks").mockResolvedValue([]);
        state.cachedData = createCachedData({ epubBlob: new Blob(["previous export"]) });
    });

    afterEach(() => {
        fullCleanup();
        state.cachedData = null;
    });

    it.each([
        { id: "esj-interface-language", key: "interface_locale_preference", previous: "auto", next: "zh-TW" },
        { id: "esj-settings-chapter-request-mode", key: "chapter_request_mode", previous: "gm", next: true },
        { id: "esj-settings-concurrency", key: "concurrency", previous: 5, next: 3 },
        { id: "esj-settings-images", key: "enable_image_download", previous: false, next: true },
        { id: "esj-settings-epub-tag-page", key: "enable_epub_tag_page", previous: false, next: true }
    ])("restores $id when its preference cannot be saved", async ({ id, key, previous, next }) => {
        const gm = getUserscriptApiMocks();
        gm.values.set(key, previous);
        createSettingsPanel();
        const previousExport = state.cachedData?.epubBlob;
        gm.setValue.mockImplementation((storedKey: string, value: unknown) => {
            if (storedKey === key) throw new Error("GM write unavailable");
            gm.values.set(storedKey, value);
        });
        const control = document.getElementById(id) as HTMLInputElement | HTMLSelectElement;
        const previousChecked = control instanceof HTMLInputElement && control.checked;
        if (typeof next === "boolean" && control instanceof HTMLInputElement) control.checked = next;
        else control.value = String(next);
        control.dispatchEvent(new Event(id === "esj-settings-concurrency" ? "input" : "change", { bubbles: true }));

        await vi.waitFor(() => {
            if (typeof next === "boolean" && control instanceof HTMLInputElement) {
                expect(control.checked).toBe(previousChecked);
            } else {
                expect(control.value).toBe(String(previous));
            }
            expect(control.disabled).toBe(false);
            expect(document.querySelector("#esj-message-popup")).not.toBeNull();
        });
        expect(gm.values.get(key)).toBe(previous);
        expect(state.cachedData?.epubBlob).toBe(previousExport);
    });

    it.each(["preference-read", "lock-read"] as const)(
        "restores the image preference after %s failure before saving",
        async (stage) => {
            const gm = getUserscriptApiMocks();
            gm.values.set("enable_image_download", true);
            createSettingsPanel();
            if (stage === "preference-read") {
                gm.getValue.mockImplementation((key: string, fallback?: unknown) => {
                    if (key === "enable_image_download") throw new Error("GM read unavailable");
                    return gm.values.has(key) ? gm.values.get(key) : fallback;
                });
            } else {
                vi.mocked(locks.listActiveBookDownloadLocks).mockRejectedValue(new Error("lock read unavailable"));
            }
            const input = document.querySelector<HTMLInputElement>("#esj-settings-images")!;
            input.checked = false;
            input.dispatchEvent(new Event("change", { bubbles: true }));

            await vi.waitFor(() => {
                expect(input.checked).toBe(true);
                expect(input.disabled).toBe(false);
            });
            expect(gm.values.get("enable_image_download")).toBe(true);
        }
    );
});
