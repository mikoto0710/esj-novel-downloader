import type { Chapter } from "../content/model";
import type { DiagnosticMappingExport } from "../diagnostics/manager";
import { recoverChapter, type RecoveredChapter, type RecoveryBatch } from "../export/text-recovery";
import { importGlyphLibrary, installGlyphLibrary, openGlyphLibrary } from "../storage/glyph-library";
import type { RecoveryDecision } from "../ui/dialogs/recovery-export";
import { askGlyphLibrary, showRecoveryProgress } from "../ui/dialogs/recovery-prompt";

// 章节对象属于原始结果，同一字库版本可跨格式复用；原结果释放时一起回收
const recovered = new WeakMap<Chapter, { version: string; entry: RecoveredChapter }>();

/**
 * 只统计确认后实际采用的映射章，改选完整文件时不计入已放弃的还原结果
 */
export function summarizeMappingExport(
    action: RecoveryDecision["action"],
    batch?: RecoveryBatch
): DiagnosticMappingExport {
    const summary: DiagnosticMappingExport = {
        mode: action === "embed" ? "embed" : "restore",
        libraryVersion: batch?.version ?? null,
        restoredChapters: 0,
        doubtCount: 0,
        fallbackChapters: 0,
        skippedChapters: 0,
        unmatchedFonts: []
    };
    for (const entry of batch?.entries ?? []) {
        if (entry.status === "ordinary") {
            continue;
        }
        if (entry.reason === "font") {
            summary.unmatchedFonts.push(entry.unmatchedFont ?? { name: null, weight: null });
        }
        if (action === "embed") {
            summary.fallbackChapters++;
        } else if (entry.status === "restored") {
            summary.restoredChapters++;
            summary.doubtCount += entry.doubts.length;
        } else if (action === "partial") {
            summary.skippedChapters++;
        } else {
            summary.fallbackChapters++;
        }
    }
    if (summary.fallbackChapters) {
        summary.mode = summary.restoredChapters ? "mixed" : "embed";
    }
    return summary;
}

async function obtainGlyphLibrary(owner?: Element) {
    const installed = await openGlyphLibrary();
    if (installed) {
        return installed;
    }

    // 下载失败后即使又选错文件，也保留复制字库下载地址的入口
    let failure: "download" | "import" | null = null;
    let downloadFailed = false;
    while (owner?.isConnected !== false) {
        const choice = await askGlyphLibrary(failure, downloadFailed, owner);
        if (!choice) {
            return null;
        }
        const operation = choice === "download" ? "download" : "import";
        const progress = showRecoveryProgress(operation, owner);
        try {
            if (progress.isCancelled()) {
                return null;
            }
            try {
                if (choice === "download") {
                    await installGlyphLibrary(progress.signal, progress.updateDownload);
                } else {
                    await importGlyphLibrary(choice, progress.signal);
                }
            } catch (error) {
                if (progress.isCancelled()) {
                    return null;
                }
                console.error("字库安装失败", error);
                failure = operation;
                downloadFailed ||= operation === "download";
                continue;
            }

            // 安装已提交，打开字库时的读取错误交给当前导出流程报告
            if (progress.isCancelled()) {
                return null;
            }
            const library = await openGlyphLibrary();
            if (progress.isCancelled()) {
                library?.close();
                return null;
            }
            return library;
        } finally {
            progress.close();
        }
    }
    return null;
}

/**
 * 取得经用户同意的字库，按本次选章还原并在取消时释放字体解码资源
 */
export async function prepareTextRecovery(
    chapters: readonly Chapter[],
    owner?: Element
): Promise<RecoveryBatch | null> {
    const library = await obtainGlyphLibrary(owner);
    if (!library) {
        return null;
    }
    const { version } = library;
    const total = chapters.filter((c) => c.mappingFont && recovered.get(c)?.version !== version).length;
    const progress = total ? showRecoveryProgress(total, owner) : null;
    const isCancelled = () => progress?.isCancelled() ?? owner?.isConnected === false;
    const stop = () => library.close();
    progress?.signal.addEventListener("abort", stop, { once: true });
    try {
        let done = 0;
        const entries: RecoveredChapter[] = [];
        for (const [index, chapter] of chapters.entries()) {
            if (isCancelled()) {
                return null;
            }
            const cached = recovered.get(chapter);
            if (cached?.version === version) {
                entries.push(cached.entry);
            } else if (chapter.mappingFont) {
                progress?.update(done, chapter.title);
                const entry = await recoverChapter(chapter, library.match, index);
                if (isCancelled()) {
                    return null;
                }
                recovered.set(chapter, { version, entry });
                entries.push(entry);
                progress?.update(++done, chapter.title);
            } else {
                entries.push({ chapter, status: "ordinary", doubts: [] });
            }
        }
        return { version, entries };
    } catch (error) {
        if (isCancelled()) {
            return null;
        }
        throw error;
    } finally {
        progress?.signal.removeEventListener("abort", stop);
        progress?.close();
        library.close();
    }
}
