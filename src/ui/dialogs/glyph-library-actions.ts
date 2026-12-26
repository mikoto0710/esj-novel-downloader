import { copyText } from "../../browser/files";
import { GLYPH_RELEASE, type ReportGlyphProgress } from "../../storage/glyph-library";
import { el } from "../dom";
import { bindInterfaceAttribute, bindInterfaceText } from "../locale";
import { formatMappingFontBytes } from "../messages/mapping-font";

/**
 * 设置和首次还原共用下载提示，总量未知及校验保存期间使用不定进度
 */
export function createGlyphDownloadProgress(label: HTMLElement, bar: HTMLProgressElement): ReportGlyphProgress {
    bindInterfaceAttribute(bar, "aria-label", "recovery.library");
    const format = (bytes: number) => (bytes < 1024 ? `${bytes} B` : formatMappingFontBytes(bytes, 2));
    const update: ReportGlyphProgress = (progress) => {
        if (progress === "verifying") {
            bar.removeAttribute("value");
            bindInterfaceText(label, "glyphLibrary.verifying");
            return;
        }

        const { loaded, total } = progress;
        let detail = format(loaded);
        if (total === null) {
            bar.removeAttribute("value");
        } else {
            bar.max = total;
            bar.value = loaded;
            detail += ` / ${format(total)} · ${Math.floor((loaded * 100) / total)}%`;
        }
        bindInterfaceText(label, "glyphLibrary.downloading", { progress: detail });
    };
    update({ loaded: 0, total: null });
    return update;
}

/**
 * 只在原对话框仍打开时接收所选文件，取消选择保留原界面
 */
export function createGlyphFileInput(onFile: (file: File) => void): HTMLInputElement {
    const input = el("input", { type: "file", accept: ".zip", hidden: "" });
    input.addEventListener("change", () => {
        const file = input.files?.[0];
        input.value = "";
        if (file && input.isConnected && input.closest("dialog")?.open) {
            onFile(file);
        }
    });
    return input;
}

/**
 * 将复制结果写入原提示，失败时显示可手动复制的地址
 */
export function createGlyphDownloadCopy(status: HTMLElement) {
    const address = el("input", {
        type: "text",
        value: GLYPH_RELEASE.url,
        readonly: "",
        hidden: "",
        className: "esj-full-width",
        onfocus: () => address.select()
    });
    bindInterfaceAttribute(address, "aria-label", "glyphLibrary.downloadUrl");

    const report = (copied: boolean) => {
        if (!button.isConnected || !button.closest("dialog")?.open) {
            return;
        }
        const label = copied ? "glyphLibrary.downloadUrlCopied" : "glyphLibrary.downloadUrlCopyFailed";
        bindInterfaceText(status, label);
        address.hidden = copied;
        if (!copied && document.activeElement === button) {
            address.focus();
        }
    };
    const button = el("button", {
        type: "button",
        onclick: () =>
            void copyText(GLYPH_RELEASE.url).then(
                () => report(true),
                () => report(false)
            )
    });
    bindInterfaceText(button, "glyphLibrary.copyDownloadUrl");
    return { button, address };
}
