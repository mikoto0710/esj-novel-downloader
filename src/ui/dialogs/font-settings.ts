import type { LocaleKey, LocaleMessageParams } from "../../locale/catalog";
import {
    getInstalledGlyphLibrary,
    GLYPH_RELEASE,
    importGlyphLibrary,
    installGlyphLibrary,
    removeGlyphLibrary
} from "../../storage/glyph-library";
import { setMappingExportMode, type MappingExportMode } from "../../storage/settings";
import { el, registerElementCleanup, removeElement } from "../dom";
import { bindInterfaceText, t } from "../locale";
import { formatMappingFontBytes } from "../messages/mapping-font";
import { createCommonHeader } from "./common";
import { createGlyphDownloadCopy, createGlyphDownloadProgress, createGlyphFileInput } from "./glyph-library-actions";

function createGlyphLibrarySection(signal: AbortSignal): HTMLElement {
    let installed: Awaited<ReturnType<typeof getInstalledGlyphLibrary>> = null;
    let downloadFailed = false;
    const info = el("p", { className: "esj-settings-description" });
    const available = el("p", { className: "esj-settings-description", hidden: "" });
    const notice = el("p", { className: "esj-font-notice", role: "status", tabindex: "-1" });
    const actions = el("div", { className: "esj-font-actions esj-compact" });
    const addressContainer = el("div");
    const section = el("section", { className: "esj-font-library" }, [
        bindInterfaceText(el("h2"), "settings.font.library"),
        info,
        available,
        actions,
        notice,
        addressContainer
    ]);
    const isActive = () => !signal.aborted && section.isConnected && section.closest("dialog")?.open;

    function button(label: LocaleKey, onclick: () => void, className = ""): HTMLElement {
        return bindInterfaceText(el("button", { className, type: "button", onclick }), label);
    }

    function renderNotice(label: LocaleKey | undefined, buttons: HTMLElement[], params?: LocaleMessageParams): void {
        const restoreFocus = actions.contains(document.activeElement) || notice === document.activeElement;
        actions.replaceChildren(...buttons);
        addressContainer.replaceChildren();
        if (label) {
            bindInterfaceText(notice, label, params);
        } else {
            delete notice.dataset.esjI18nText;
            notice.textContent = "";
        }
        if (restoreFocus) {
            (buttons[0] ?? notice).focus();
        }
    }

    function showActions(status?: LocaleKey, params?: LocaleMessageParams): void {
        const canDownload = installed?.version !== GLYPH_RELEASE.version;
        const release = { version: GLYPH_RELEASE.version, bytes: formatMappingFontBytes(GLYPH_RELEASE.bytes, 2) };
        bindInterfaceText(
            info,
            installed ? "settings.font.libraryInstalled" : "settings.font.libraryAvailable",
            installed ? { version: installed.version, bytes: formatMappingFontBytes(installed.bytes, 2) } : release
        );
        available.hidden = !(installed && canDownload);
        if (!available.hidden) {
            bindInterfaceText(available, "settings.font.libraryCanInstall", release);
        }

        const buttons: HTMLElement[] = [];
        if (canDownload) {
            buttons.push(
                button(
                    downloadFailed ? "glyphLibrary.retryDownload" : "settings.font.download",
                    () => void changeLibrary("download"),
                    "esj-primary"
                )
            );
        }

        // 已安装指定字库时仍可重新选择 ZIP
        const fileInput = createGlyphFileInput((file) => void changeLibrary(file));
        buttons.push(
            button("glyphLibrary.import", () => fileInput.click()),
            fileInput
        );
        const copy = downloadFailed ? createGlyphDownloadCopy(notice) : null;
        if (copy) {
            buttons.push(copy.button);
        }
        if (installed) {
            buttons.push(
                button(
                    "settings.font.remove",
                    () =>
                        renderNotice("settings.font.removePrompt", [
                            button("common.cancel", () => showActions()),
                            button("settings.font.removeConfirm", () => void changeLibrary("remove"), "esj-danger")
                        ]),
                    "esj-danger-outline"
                )
            );
        }
        renderNotice(status, buttons, params);
        if (copy) {
            addressContainer.append(copy.address);
        }
    }

    // 设置中的操作保留原版本信息，只有存储操作成功后才更新
    async function changeLibrary(operation: "download" | "remove" | File): Promise<void> {
        if (!isActive()) {
            return;
        }
        try {
            let success: LocaleKey | undefined;
            if (operation === "remove") {
                renderNotice("settings.font.removing", []);
                await removeGlyphLibrary();
                installed = null;
                success = "settings.font.removed";
            } else {
                if (operation === "download") {
                    renderNotice(undefined, []);
                    const bar = el("progress", { className: "esj-full-width" });
                    actions.append(bar);
                    await installGlyphLibrary(signal, createGlyphDownloadProgress(notice, bar));
                } else {
                    renderNotice("glyphLibrary.importing", []);
                    await importGlyphLibrary(operation, signal);
                    success = "glyphLibrary.imported";
                }
                const { version, bytes } = GLYPH_RELEASE;
                installed = { version, bytes };
            }
            if (isActive()) {
                downloadFailed = false;
                showActions(success);
            }
        } catch (error) {
            if (!isActive()) {
                return;
            }
            console.error("字库操作失败", error);
            if (operation === "download") {
                downloadFailed = true;
                showActions("glyphLibrary.downloadFailed", { version: GLYPH_RELEASE.version });
            } else if (operation === "remove") {
                showActions("settings.font.removeFailed");
            } else {
                showActions("glyphLibrary.importFailed", { version: GLYPH_RELEASE.version });
            }
        }
    }

    async function readInstalledLibrary(): Promise<void> {
        renderNotice("settings.font.loading", []);
        try {
            installed = await getInstalledGlyphLibrary();
            if (isActive()) {
                showActions();
            }
        } catch (error) {
            if (!isActive()) {
                return;
            }
            console.error("字库状态读取失败", error);
            renderNotice("settings.font.readFailed", [
                button("settings.font.retry", () => void readInstalledLibrary())
            ]);
        }
    }

    void readInstalledLibrary();
    return section;
}

/**
 * 在设置主窗上打开字体默认方式与字库管理子窗
 */
export function showFontSettings(
    owner: HTMLElement,
    initialMode: MappingExportMode,
    onModeChange: (mode: MappingExportMode) => void
): void {
    let mode = initialMode;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const modeStatus = el("p", { className: "esj-font-notice", role: "status" });
    const options = el("fieldset", { className: "esj-font-modes" }, [
        bindInterfaceText(el("legend"), "settings.font.defaultMode")
    ]);
    const radios = (["embed", "restore"] as const).map((value) => {
        const input = el("input", {
            name: "esj-mapping-export-mode",
            type: "radio",
            value,
            checked: value === mode,
            ...(value === mode ? { autofocus: "" } : {})
        });
        input.addEventListener("change", () => {
            if (!input.checked) {
                return;
            }
            try {
                setMappingExportMode(value);
            } catch (error) {
                console.error("设置保存失败", error);
                radios.find((radio) => radio.value === mode)!.checked = true;
                bindInterfaceText(modeStatus, "settings.storageFailed");
                return;
            }
            mode = value;
            onModeChange(value);
            delete modeStatus.dataset.esjI18nText;
            modeStatus.textContent = "";
        });
        options.append(el("label", {}, [input, bindInterfaceText(el("span"), `mapping.mode.${value}`)]));
        return input;
    });

    // 原生对话框处理 Esc 和焦点返回，主窗仍在原处保持滚动状态
    const header = createCommonHeader(t("settings.font.title"), () => {
        abort();
        dialog.close();
    });
    const heading = bindInterfaceText(el("h1", { id: "esj-font-settings-title" }), "settings.font.title");
    header.firstElementChild?.replaceWith(heading);
    const dialog = el(
        "dialog",
        {
            id: "esj-font-settings",
            className: "esj-window",
            "aria-labelledby": heading.id
        },
        [
            header,
            el("div", { className: "esj-body" }, [
                options,
                bindInterfaceText(el("p", { className: "esj-settings-description" }), "settings.font.note"),
                modeStatus,
                createGlyphLibrarySection(controller.signal)
            ]),
            el("form", { method: "dialog", className: "esj-footer", onsubmit: abort }, [
                bindInterfaceText(el("button", { type: "submit" }), "settings.font.back")
            ])
        ]
    );
    const releaseOwner = registerElementCleanup(owner, abort);
    registerElementCleanup(dialog, () => {
        abort();
        releaseOwner();
    });
    dialog.addEventListener("cancel", abort, { once: true });
    dialog.addEventListener("close", () => removeElement(dialog), { once: true });
    owner.append(dialog);
    dialog.showModal();
}
