import type { MappingFontSummary } from "../../download/contracts";
import type { RecoveredChapter } from "../../export/text-recovery";
import { el } from "../dom";
import { t } from "../locale";
import { formatMappingFontEmbedNotice } from "../messages/mapping-font";
import { askRecovery } from "./recovery-prompt";

export interface RecoveryDecision {
    action: "export" | "embed" | "partial";
    appendix: boolean;
}

function chapterList(entries: readonly RecoveredChapter[], withReason = false) {
    return el(
        "ol",
        { tabindex: 0 },
        entries.map(({ chapter, reason }) =>
            el("li", {}, [
                withReason
                    ? chapter.title + "　" + t(reason === "coverage" ? "recovery.lowCoverage" : "recovery.unknownFont")
                    : chapter.title
            ])
        )
    );
}

/**
 * 就本次实际输出取得同意，只有确认全部跳过章名后才返回部分 TXT 决定
 */
export async function confirmRecoveredExport(
    format: "txt" | "epub" | "html",
    entries: readonly RecoveredChapter[],
    single = false,
    owner?: Element,
    originalMapping?: MappingFontSummary
): Promise<RecoveryDecision | null> {
    const skipped = entries.filter((entry) => entry.status === "unsupported");
    const kept = entries.length - skipped.length;
    const doubtCount = entries.reduce((sum, entry) => sum + entry.doubts.length, 0);
    const appendix = el("input", { type: "checkbox" });
    const notes: Node[] = [];
    if (doubtCount) {
        notes.push(el("div", {}, [t("recovery.doubts", { count: doubtCount })]));
        if (format === "txt" && !single) {
            notes.push(el("label", {}, [appendix, " " + t("recovery.addAppendix")]));
        }
    }
    const embedded = {
        chapterCount: skipped.length,
        fontBytes: skipped.reduce((sum, entry) => sum + (entry.chapter.mappingFont?.blob.size ?? 0), 0)
    };
    if (format === "txt" && skipped.length) {
        const fallback = single ? "HTML" : "EPUB";
        const title = t(single ? "recovery.singleUnsupported" : "recovery.partialTitle");
        const body = [
            el("div", {}, [t("recovery.unsupported", { count: skipped.length, total: entries.length })]),
            chapterList(skipped, true),
            el("div", {}, [formatMappingFontEmbedNotice(fallback, originalMapping ?? embedded)])
        ];
        if (fallback === "EPUB") {
            body.push(el("div", {}, [t("mapping.export.epubReaderHint")]));
        }
        const choices = [];
        if (!single && kept) {
            choices.push({ text: t("recovery.partial", { count: kept }), value: "partial" });
        }
        choices.push({
            text: t(single ? "recovery.embedHtml" : "recovery.completeEpub"),
            value: "embed",
            primary: true
        });
        while (!owner || owner.isConnected) {
            const action = await askRecovery(title, body, choices, owner);
            if (action !== "partial") {
                return action === "embed" ? { action, appendix: false } : null;
            }
            const details = [
                el("div", {}, [t("recovery.counts", { total: entries.length, kept, skipped: skipped.length })]),
                el("div", {}, [t("recovery.skippedInFile")]),
                chapterList(skipped),
                ...notes
            ];
            if (
                await askRecovery(
                    t("recovery.confirmPartial"),
                    details,
                    [{ text: t("recovery.exportChapters", { count: kept }), value: true, primary: true }],
                    owner
                )
            ) {
                return { action: "partial", appendix: appendix.checked };
            }
        }
        return null;
    }
    if (skipped.length) {
        const notice = [el("div", {}, [formatMappingFontEmbedNotice(format.toUpperCase(), embedded)])];
        if (format === "epub") {
            notice.push(el("div", {}, [t("mapping.export.epubFallbackHint")]));
        }
        notes.unshift(...notice, chapterList(skipped, true));
    }
    if (notes.length) {
        const title =
            format === "txt" ? t("recovery.proof") : t("mapping.export.title", { format: format.toUpperCase() });
        const label =
            format === "txt" ? t("recovery.saveProof") : t("mapping.export.continue", { format: format.toUpperCase() });
        if (!(await askRecovery(title, notes, [{ text: label, value: true, primary: true }], owner))) {
            return null;
        }
    }
    return { action: "export", appendix: appendix.checked };
}
