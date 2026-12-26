import type { LocaleKey } from "../../locale/catalog";
import { GLYPH_RELEASE } from "../../storage/glyph-library";
import { el, registerElementCleanup } from "../dom";
import { bindInterfaceText, t } from "../locale";
import { formatMappingFontBytes } from "../messages/mapping-font";
import { createCommonHeader, showDecisionDialog } from "./common";
import { createGlyphDownloadCopy, createGlyphDownloadProgress, createGlyphFileInput } from "./glyph-library-actions";

interface Choice<T> {
    text: string;
    value: T;
    primary?: boolean;
}

function dialog(title: string, body: (Node | string)[], buttons: HTMLElement[], dismiss: () => void) {
    return el("dialog", { id: "esj-recovery-prompt", className: "esj-recovery-dialog" }, [
        createCommonHeader(title, dismiss),
        el("div", { className: "esj-body esj-recovery-body" }, body),
        el("div", { className: "esj-footer" }, buttons)
    ]);
}

/**
 * 展示与本次导出绑定的确认，关闭或离开原窗口均按返回处理
 */
export function askRecovery<T>(
    title: string,
    body: (Node | string)[],
    choices: Choice<T>[],
    owner?: Element
): Promise<T | null> {
    return showDecisionDialog<T | null>({ dismissed: null, owner, focus: "[data-return]" }, (finish) => {
        const back = () => finish(null);
        const buttons = choices.map(({ text, value, primary }) =>
            el("button", { type: "button", className: primary ? "esj-primary" : "", onclick: () => finish(value) }, [
                text
            ])
        );
        buttons.unshift(el("button", { type: "button", "data-return": "", onclick: back }, [t("mapping.export.back")]));
        return dialog(title, body, buttons, back);
    });
}

/**
 * 在同一决策框内选择下载或导入字库，关闭或离开原窗口均按返回处理
 */
export function askGlyphLibrary(
    failure: "download" | "import" | null,
    downloadFailed: boolean,
    owner?: Element
): Promise<"download" | File | null> {
    return showDecisionDialog<"download" | File | null>(
        { dismissed: null, owner, focus: "[data-return]" },
        (finish) => {
            const back = () => finish(null);
            const { version, bytes } = GLYPH_RELEASE;
            let message: string;
            if (failure === "download") {
                message = t("glyphLibrary.downloadFailed", { version });
            } else if (failure === "import") {
                message = t("glyphLibrary.importFailed", { version });
            } else {
                message = t("recovery.installPrompt", { version, size: formatMappingFontBytes(bytes, 2) });
            }

            const fileInput = createGlyphFileInput(finish);
            const buttons = [
                el("button", { type: "button", "data-return": "", onclick: back }, [t("mapping.export.back")]),
                bindInterfaceText(
                    el("button", { type: "button", onclick: () => fileInput.click() }),
                    "glyphLibrary.import"
                ),
                fileInput
            ];
            const notice = el("div", { role: "status" }, [message]);
            const body: HTMLElement[] = [notice];
            if (downloadFailed) {
                const copy = createGlyphDownloadCopy(notice);
                buttons.push(copy.button);
                body.push(copy.address);
            }
            const download = () => finish("download");
            buttons.push(
                bindInterfaceText(
                    el("button", { type: "button", className: "esj-primary", onclick: download }),
                    downloadFailed ? "glyphLibrary.retryDownload" : "recovery.install"
                )
            );
            return dialog(t("recovery.library"), body, buttons, back);
        }
    );
}

/**
 * 进度窗口关闭时中止字库安装或字形处理，主动完成时只移除窗口
 */
export function showRecoveryProgress(operation: number | "download" | "import", owner?: Element) {
    const controller = new AbortController();
    const total = typeof operation === "number" ? operation : null;
    const progress = el("progress", total === null ? {} : { max: total, value: 0 });
    const label = el("div", { role: "status" });
    let title: LocaleKey = "recovery.progress";
    if (operation === "download") {
        title = "recovery.library";
    } else if (operation === "import") {
        title = "glyphLibrary.importing";
    }

    let popup: HTMLDialogElement | undefined;
    let complete = () => controller.abort();
    // 原生 close 事件晚于 open 状态变化，异步返回时直接核对窗口
    const isCancelled = () =>
        controller.signal.aborted || !popup?.open || !popup.isConnected || owner?.isConnected === false;
    void showDecisionDialog({ dismissed: null, owner, focus: "[data-return]" }, (finish) => {
        const cancel = () => finish(null);
        const button = el("button", { type: "button", className: "esj-caution", "data-return": "", onclick: cancel }, [
            t("common.cancel")
        ]);
        popup = dialog(t(title), [label, progress], [button], cancel);
        popup.addEventListener("cancel", cancel, { once: true });
        const releaseAbort = registerElementCleanup(popup, () => controller.abort());
        complete = () => {
            if (!isCancelled()) {
                releaseAbort();
            }
            finish(null);
        };
        return popup;
    });
    return {
        signal: controller.signal,
        isCancelled,
        updateDownload: operation === "download" ? createGlyphDownloadProgress(label, progress) : undefined,
        update(done: number, title: string) {
            progress.value = done;
            label.textContent = `${done} / ${total} · ${title}`;
        },
        close: () => complete()
    };
}
