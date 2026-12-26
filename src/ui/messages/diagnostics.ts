import { formatSelectionSummary, isPartialSelectionSummary } from "./selection";
import {
    normalizeDiagnosticLogRecord,
    normalizeDiagnosticExports,
    sanitizeDiagnosticMessage,
    type DiagnosticLogRecord,
    type DiagnosticMappingExport,
    type DiagnosticSession,
    type DiagnosticSessionPresentation
} from "../../diagnostics/manager";
import type { DownloadLogCode } from "../../download/contracts";
import { formatDownloadLog } from "./download-log";
import { t } from "../locale";

/**
 * 将结构化诊断日志按当前界面语言格式化；旧版字符串日志保持原文可读
 */
export function formatDiagnosticLog(entry: DiagnosticLogRecord): string {
    const { code, params, message } = normalizeDiagnosticLogRecord(entry);
    return code
        ? sanitizeDiagnosticMessage(
              formatDownloadLog({ code: code as DownloadLogCode, ...(params === undefined ? {} : { params }) })
          )
        : message || "";
}

export function formatDiagnosticBookTitle(session: DiagnosticSession): string {
    return sanitizeDiagnosticMessage(session.book.title) || t("diagnostics.summary.unknownBook");
}

function formatDiagnosticBrowser(session: DiagnosticSession): string {
    return session.application.browserVersionUnknown
        ? t("diagnostics.summary.browserVersionUnknown", { browser: session.application.browser })
        : session.application.browser;
}

function formatDiagnosticSelection(session: DiagnosticSession): string {
    const overview = session.selectionOverview;
    if (overview) {
        return overview.mode === "unknown"
            ? t("selection.unknown")
            : t("diagnostics.summary.selectionOverview", {
                  count: overview.selectedCount,
                  total: overview.sourceTotalChapters,
                  ranges: overview.rangeCount
              });
    }
    return isPartialSelectionSummary(session.selection) ? formatSelectionSummary(session.selection) : "";
}

function formatPresentation(presentation: DiagnosticSessionPresentation): string {
    if (presentation === "closed-unconfirmed") {
        return t("diagnostics.summary.closed");
    }
    if (presentation === "superseded") {
        return t("diagnostics.summary.superseded");
    }
    if (presentation === "interrupted") {
        return t("diagnostics.summary.interrupted");
    }
    return presentation;
}

function formatDiagnosticFailureMessage(
    failure: DiagnosticSession["failures"][number],
    sourcePageType: string
): string {
    const keys: Partial<Record<string, Parameters<typeof t>[0]>> = {
        "chapter-login-page": "diagnostics.failure.chapterLoginPage",
        "chapter-content-missing":
            sourcePageType === "single" ? "single.bodyMissing.message" : "diagnostics.failure.chapterContentMissing",
        "detail-chapter-list-missing": "page.structureChanged",
        "book-detail-chapters-missing": "page.chaptersMissing.message",
        "chapter-list-missing": "page.chaptersMissing.message",
        "ownership-lost": "page.lockLost",
        "invalid-image-url": "diagnostics.failure.invalidImageUrl",
        "image-format-unrecognized": "diagnostics.failure.imageFormatUnrecognized",
        "image-processing-failed": "diagnostics.failure.imageProcessingFailed",
        "image-request-failed": "diagnostics.failure.imageRequestFailed"
    };
    const key = keys[failure.code];
    return key ? t(key) : failure.message;
}

function formatMappingSummary(mapping: DiagnosticMappingExport): string {
    let mode = mapping.mode === "mixed" ? t("diagnostics.summary.mixed") : t(`mapping.mode.${mapping.mode}`);
    if (mapping.skippedChapters && !mapping.restoredChapters) {
        mode = t("diagnostics.summary.ordinaryOnly");
    }
    if (!mapping.libraryVersion) {
        return mode;
    }
    const summary = t("diagnostics.summary.mapping", {
        mode,
        version: mapping.libraryVersion,
        restored: mapping.restoredChapters,
        doubts: mapping.doubtCount,
        fallback: mapping.fallbackChapters,
        skipped: mapping.skippedChapters
    });
    if (!mapping.unmatchedFonts.length) {
        return summary;
    }
    const unknown = t("diagnostics.summary.unknown");
    const fonts = mapping.unmatchedFonts
        .map(({ name, weight }) => t("diagnostics.summary.font", { name: name ?? unknown, weight: weight ?? unknown }))
        .join("、");
    return summary + "\n  " + t("diagnostics.summary.unmatchedFonts", { fonts });
}

/**
 * 生成用户可见的诊断摘要，最多保留最近 10 条失败，并包含密码章节统计和导出结果
 */
export function formatDiagnosticSummary(
    session: DiagnosticSession,
    presentation: DiagnosticSessionPresentation = session.result
): string {
    const applicationVersion = session.application.version || t("diagnostics.summary.versionUnknown");
    const bookTitle = formatDiagnosticBookTitle(session);
    const selectionLine = formatDiagnosticSelection(session);
    const failureLines = session.failures.slice(-10).map((failure) => {
        const chapter = failure.chapter
            ? t("diagnostics.summary.chapterFailure", {
                  index: failure.chapter.index,
                  title: failure.chapter.title,
                  url: failure.chapter.url
              })
            : "";
        const imageCount =
            failure.imageFailureCount === undefined
                ? ""
                : t("diagnostics.summary.imageFailure", { count: failure.imageFailureCount });
        return `- [${failure.code}] ${formatDiagnosticFailureMessage(failure, session.book.sourcePageType)}${imageCount}${chapter}`;
    });
    const logLines = session.logs.slice(-20).map((entry) => `- [${entry.level}] ${formatDiagnosticLog(entry)}`);
    const exportLines = normalizeDiagnosticExports(session.exports).map((item) => {
        const format = `${item.scope === "single" ? t("diagnostics.summary.singlePrefix") : ""}${item.format.toUpperCase()}`;
        if (item.outcome === "cancelled") {
            return t("diagnostics.summary.exportCancelled", { format });
        }
        const result =
            item.outcome === "success"
                ? t("diagnostics.summary.exportSuccess", { format })
                : t(
                      item.failureStage === "generate"
                          ? "diagnostics.summary.generateFailed"
                          : "diagnostics.summary.downloadFailed",
                      { format }
                  );
        return item.mapping ? result + "\n  " + formatMappingSummary(item.mapping) : result;
    });
    const presentationLine =
        presentation === session.result
            ? null
            : t("diagnostics.summary.presentation", {
                  presentation: formatPresentation(presentation),
                  result: session.result
              });
    return sanitizeDiagnosticMessage(
        [
            `ESJ Novel Downloader ${applicationVersion}`,
            `${formatDiagnosticBrowser(session)} / ${session.application.userscriptManager}`,
            t("diagnostics.summary.book", { title: bookTitle, bookId: session.book.bookId }),
            t("diagnostics.summary.link", { url: session.book.url }),
            ...(selectionLine ? [selectionLine] : []),
            ...(presentationLine ? [presentationLine] : []),
            t("diagnostics.summary.result", { result: session.result, phase: session.task.phase }),
            t("diagnostics.summary.chapters", {
                completed: session.task.completedChapters,
                total: session.task.totalChapters,
                restored: session.task.restoredChapters,
                failed: session.task.failedChapters
            }),
            t("diagnostics.summary.protected", {
                detected: session.task.protectedDetectedChapters,
                pending: session.task.protectedPendingChapters,
                resolved: session.task.protectedResolvedChapters,
                skipped: session.task.protectedSkippedChapters
            }),
            t("diagnostics.summary.images", {
                enabled: t(
                    session.settings.imageEnabled ? "diagnostics.summary.enabled" : "diagnostics.summary.disabled"
                ),
                concurrency: session.settings.concurrency
            }),
            t("diagnostics.summary.exports", {
                records: exportLines.length > 0 ? `\n${exportLines.join("\n")}` : t("diagnostics.summary.none")
            }),
            t("diagnostics.summary.logs", {
                records: logLines.length > 0 ? `\n${logLines.join("\n")}` : t("diagnostics.summary.none")
            }),
            t("diagnostics.summary.failures", {
                records: failureLines.length > 0 ? `\n${failureLines.join("\n")}` : t("diagnostics.summary.none")
            })
        ].join("\n")
    );
}
