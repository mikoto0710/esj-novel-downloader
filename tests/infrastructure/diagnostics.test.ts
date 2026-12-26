import { describe, expect, it } from "vitest";
import {
    createDiagnosticSessionView,
    DiagnosticManager,
    DIAGNOSTIC_CLOSE_UNCONFIRMED_MS,
    DIAGNOSTIC_HISTORY_LIMIT,
    DIAGNOSTIC_RETENTION_MS,
    DIAGNOSTIC_SESSION_BYTES_LIMIT,
    DIAGNOSTIC_TOTAL_BYTES_LIMIT,
    sanitizeDiagnosticMessage,
    sanitizeDiagnosticUrl,
    type DiagnosticRepository,
    type DiagnosticSession,
    type RecordDiagnosticExportInput,
    type StartDiagnosticSessionInput
} from "../../src/diagnostics/manager";
import { createDiagnosticExport } from "../../src/diagnostics/export";
import { createInitialDownloadSnapshot } from "../../src/download/progress";

class MemoryDiagnosticRepository implements DiagnosticRepository {
    sessions: DiagnosticSession[] = [];
    saveCount = 0;

    async start(session: DiagnosticSession): Promise<void> {
        this.sessions.push(structuredClone(session));
        this.saveCount++;
    }

    async update(taskId: string, change: (session: DiagnosticSession) => DiagnosticSession | undefined): Promise<void> {
        const index = this.sessions.findIndex((session) => session.taskId === taskId);
        if (index >= 0) {
            const updated = change(structuredClone(this.sessions[index]));
            if (updated) {
                this.sessions[index] = updated;
                this.saveCount++;
            }
        }
    }

    async list(): Promise<DiagnosticSession[]> {
        return structuredClone(this.sessions);
    }

    async remove(sessionId: string): Promise<void> {
        this.sessions = this.sessions.filter(({ id }) => id !== sessionId);
    }

    async clear(): Promise<void> {
        this.sessions = [];
    }
}

class InterleavingDiagnosticRepository extends MemoryDiagnosticRepository {
    afterRead?: () => Promise<void>;

    override async list(): Promise<DiagnosticSession[]> {
        const snapshot = await super.list();
        await this.afterRead?.();
        return snapshot;
    }
}

function createInput(
    taskId: string,
    overrides: Partial<StartDiagnosticSessionInput> = {}
): StartDiagnosticSessionInput {
    return {
        taskId,
        bookId: `book-${taskId}`,
        bookTitle: `Book ${taskId}`,
        pageUrl: `https://www.esjzone.cc/detail/${taskId}.html?token=secret#chapter`,
        sourcePageType: "detail",
        totalChapters: 12,
        application: {
            version: "1.5.0-beta.2",
            browser: "Chrome 140",
            userscriptManager: "Tampermonkey 5"
        },
        settings: { concurrency: 5, imageEnabled: true, epubTagPageEnabled: false },
        ...overrides
    };
}

describe("diagnostic session retention", () => {
    it("does not persist every restored or processed chapter when a large cache is resumed", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        await manager.start(createInput("large-cache", { totalChapters: 3_000 }));
        const savesAfterStart = repository.saveCount;

        for (let index = 0; index < 1_224; index++) {
            const task = {
                index,
                title: `Chapter ${index + 1}`,
                url: `https://www.esjzone.cc/forum/book/${index}.html`
            };
            await manager.recordDownloadEvent("large-cache", { type: "chapter-restored", task });
            await manager.recordDownloadEvent("large-cache", { type: "chapter-processed", task, retry: false });
        }

        expect(repository.saveCount).toBe(savesAfterStart);

        const snapshot = {
            ...createInitialDownloadSnapshot(3_000, 0),
            phase: "restoring-cache" as const,
            restoredCount: 1_224,
            completedCount: 1_224,
            readyChapterCount: 1_224,
            protectedDetectedCount: 4,
            protectedPendingCount: 1,
            protectedResolvedCount: 2,
            protectedSkippedCount: 1
        };
        await manager.recordDownloadEvent("large-cache", { type: "snapshot-updated", snapshot });

        expect(repository.saveCount).toBe(savesAfterStart + 1);
        expect((await manager.list()).active[0].task).toMatchObject({
            restoredChapters: 1_224,
            completedChapters: 1_224,
            readyChapters: 1_224,
            protectedDetectedChapters: 4,
            protectedPendingChapters: 1,
            protectedResolvedChapters: 2,
            protectedSkippedChapters: 1
        });
    });

    it("does not overwrite another page's terminal result while listing a stale snapshot", async () => {
        const repository = new InterleavingDiagnosticRepository();
        const writer = new DiagnosticManager(repository, () => 1_000);
        const reader = new DiagnosticManager(repository, () => 1_000);
        await writer.start(createInput("concurrent"));

        repository.afterRead = () => writer.finish("concurrent", "success");

        expect((await reader.list()).active).toEqual([expect.objectContaining({ taskId: "concurrent" })]);
        expect(repository.sessions).toEqual([expect.objectContaining({ taskId: "concurrent", result: "success" })]);
        expect((await reader.list()).history).toEqual([
            expect.objectContaining({ taskId: "concurrent", result: "success" })
        ]);
    });

    it("keeps a page-close observation nonterminal when a real outcome arrives", async () => {
        const repository = new MemoryDiagnosticRepository();
        let now = 1_000;
        const manager = new DiagnosticManager(repository, () => now);
        await manager.start(createInput("closed"));

        now = 2_000;
        await manager.markCloseObserved("closed");
        await manager.finish("closed", "success");

        expect((await manager.list()).history).toEqual([
            expect.objectContaining({ taskId: "closed", result: "success", closeObservedAt: 2_000 })
        ]);
    });

    it("derives replacement and interruption views without rewriting the active record", async () => {
        const repository = new MemoryDiagnosticRepository();
        let now = 1_000;
        const manager = new DiagnosticManager(repository, () => now);
        await manager.start(createInput("closed", { bookId: "book-1" }));

        now = 2_000;
        await manager.markCloseObserved("closed");
        now = 3_000;
        await manager.start(createInput("replacement", { bookId: "book-1" }));
        const preparing = { ...createInitialDownloadSnapshot(12, 0), phase: "preparing" as const };
        await manager.recordDownloadEvent("replacement", {
            type: "phase-changed",
            previous: "idle",
            current: "preparing",
            snapshot: preparing
        });

        expect(createDiagnosticSessionView(await manager.list(), now).unconfirmed).toEqual([
            expect.objectContaining({
                session: expect.objectContaining({ taskId: "closed", result: "running" }),
                presentation: "superseded"
            })
        ]);

        now = 2_000 + DIAGNOSTIC_CLOSE_UNCONFIRMED_MS;
        const view = createDiagnosticSessionView(await manager.list(), now);
        expect(view.unconfirmed).toEqual([]);
        expect(view.history).toContainEqual(
            expect.objectContaining({
                session: expect.objectContaining({ taskId: "closed", result: "running" }),
                presentation: "interrupted"
            })
        );
        expect(repository.sessions).toContainEqual(
            expect.objectContaining({ taskId: "closed", result: "running", closeObservedAt: 2_000 })
        );
    });

    it("keeps the thirty most recent completed sessions regardless of result", async () => {
        const repository = new MemoryDiagnosticRepository();
        let now = 1_000;
        const manager = new DiagnosticManager(repository, () => now);

        for (let index = 0; index < DIAGNOSTIC_HISTORY_LIMIT; index++) {
            const taskId = `older-${index}`;
            const result = index % 2 === 0 ? "failed" : "cancelled";
            await manager.start(createInput(taskId));
            await manager.finish(taskId, result);
            now++;
        }
        await manager.start(createInput("latest-success"));
        await manager.finish("latest-success", "success");

        const history = (await manager.list()).history;
        expect(history).toHaveLength(DIAGNOSTIC_HISTORY_LIMIT);
        expect(history[0]).toEqual(expect.objectContaining({ taskId: "latest-success", result: "success" }));
        expect(history.map((session) => session.taskId)).not.toContain("older-0");
        expect(history.at(-1)?.taskId).toBe("older-1");
    });

    it("expires old history and converts stale active sessions to interrupted records", async () => {
        const repository = new MemoryDiagnosticRepository();
        let now = 1_000;
        const manager = new DiagnosticManager(repository, () => now);

        await manager.start(createInput("finished"));
        await manager.finish("finished", "success");
        now++;
        await manager.start(createInput("stale"));
        now += 2 * 24 * 60 * 60 * 1000;

        const interrupted = await manager.list();
        expect(interrupted.active).toEqual([]);
        expect(interrupted.history.map((session) => [session.taskId, session.result])).toEqual([
            ["stale", "interrupted"],
            ["finished", "success"]
        ]);

        now += DIAGNOSTIC_RETENTION_MS;
        expect((await manager.list()).history).toEqual([]);
    });

    it("bounds one session while retaining structured failures", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        await manager.start(createInput("large"));
        await manager.recordFailure("large", {
            scope: "chapter",
            stage: "fetch",
            code: "network-error",
            message: "failure",
            chapter: { index: 4, title: "Chapter", url: "https://www.esjzone.cc/forum/1/5.html" }
        });
        for (let index = 0; index < 160; index++) {
            await manager.recordLog("large", `${index}-${"x".repeat(2_000)}`);
        }

        const session = (await manager.list()).active[0];
        expect(new TextEncoder().encode(JSON.stringify(session)).byteLength).toBeLessThanOrEqual(
            DIAGNOSTIC_SESSION_BYTES_LIMIT
        );
        expect(session.failures).toHaveLength(1);
        expect(session.failures[0].chapter).toEqual({
            index: 5,
            title: "Chapter",
            url: "https://www.esjzone.cc/forum/1/5.html"
        });
    });

    it("bounds sparse selection details without losing diagnostic events or logs", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        const selection = {
            version: 2 as const,
            mode: "selected" as const,
            sourceTotalChapters: 16_000,
            selectedCount: 8_000,
            ranges: Array.from({ length: 8_000 }, (_, index) => ({
                startChapter: index * 2 + 1,
                endChapter: index * 2 + 1
            }))
        };
        await manager.start(createInput("sparse", { totalChapters: 8_000, selection }));
        await manager.recordLog("sparse", {
            level: "warning",
            code: "cache-write-failed",
            params: { detail: "retry" }
        });

        const session = (await manager.list()).active[0];
        expect(new TextEncoder().encode(JSON.stringify(session)).byteLength).toBeLessThanOrEqual(
            DIAGNOSTIC_SESSION_BYTES_LIMIT
        );
        expect(session.events).toContainEqual({ at: 0, type: "session-started" });
        expect(session.logs).toEqual([
            { at: 0, level: "warning", code: "cache-write-failed", params: { detail: "retry" } }
        ]);
        expect(session).toMatchObject({
            selectionOverview: {
                mode: "selected",
                sourceTotalChapters: 16_000,
                selectedCount: 8_000,
                rangeCount: 8_000
            }
        });
        expect(session.selection).toBeUndefined();
        expect(selection.ranges).toHaveLength(8_000);
        expect(selection.ranges.at(-1)).toEqual({ startChapter: 15_999, endChapter: 15_999 });
    });

    it("evicts the oldest history first when the total capacity is exceeded", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        await manager.start(createInput("large-template"));
        repository.sessions[0].logs = Array.from({ length: 80 }, (_, index) => ({
            at: index,
            level: "info" as const,
            message: `${index}-${"诊断".repeat(1_000)}`
        }));
        await manager.finish("large-template", "success");

        const template = repository.sessions[0];
        repository.sessions = Array.from({ length: DIAGNOSTIC_HISTORY_LIMIT }, (_, index) => ({
            ...structuredClone(template),
            id: `session-${index}`,
            taskId: `task-${index}`,
            startedAt: index,
            updatedAt: index,
            endedAt: index
        }));

        const store = await manager.list();
        expect(new TextEncoder().encode(JSON.stringify(store)).byteLength).toBeLessThanOrEqual(
            DIAGNOSTIC_TOTAL_BYTES_LIMIT
        );
        expect(store.history.length).toBeLessThan(DIAGNOSTIC_HISTORY_LIMIT);
        expect(store.history.map((session) => session.taskId)).toEqual(
            Array.from({ length: store.history.length }, (_, index) => `task-${DIAGNOSTIC_HISTORY_LIMIT - 1 - index}`)
        );
    });

    it("persists explicit log levels without inferring severity from localized words", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        await manager.start(createInput("structured-logs"));

        await manager.recordLog("structured-logs", "失败后重试");
        await manager.recordLog("structured-logs", {
            level: "warning",
            code: "chapter-fetch-failed",
            params: { chapter: "Chapter 1", retry: 2 }
        });

        expect((await manager.list()).active[0].logs).toEqual([
            { at: 0, level: "info", message: "失败后重试" },
            {
                at: 0,
                level: "warning",
                code: "chapter-fetch-failed",
                params: { chapter: "Chapter 1", retry: 2 }
            }
        ]);
    });

    it("records a rejected protected password as a retryable event instead of a failure", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        await manager.start(createInput("protected-rejected"));

        await manager.recordDownloadEvent("protected-rejected", {
            type: "protected-chapter-password-rejected",
            task: {
                index: 4,
                title: "Protected Chapter",
                url: "https://www.esjzone.cc/forum/1/5.html?token=secret"
            }
        });

        const session = (await manager.list()).active[0];
        expect(session.failures).toEqual([]);
        expect(session.events.at(-1)).toEqual({
            at: 0,
            type: "protected-chapter-password-rejected",
            details: {
                chapterIndex: 5,
                chapterTitle: "Protected Chapter",
                result: "password-rejected"
            }
        });
        expect(JSON.stringify(session)).not.toContain("token=secret");
    });

    it("removes query strings, fragments and non-http protocols from exported URLs", () => {
        expect(sanitizeDiagnosticUrl("https://www.esjzone.cc/forum/1/2.html?token=secret#content")).toBe(
            "https://www.esjzone.cc/forum/1/2.html"
        );
        expect(sanitizeDiagnosticUrl("data:text/html,secret")).toBe("");
        expect(
            sanitizeDiagnosticMessage(
                "request https://www.esjzone.cc/forum/1/2.html?token=secret Cookie=session\nAuthorization=BearerSecret\ndata:text/plain;base64,secret"
            )
        ).toBe(
            "request https://www.esjzone.cc/forum/1/2.html Cookie=[已移除]\nAuthorization=[已移除]\n[data URI 已移除]"
        );
    });

    it("redacts complete credentials in recorded and legacy text and structured data", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        await manager.start(createInput("headers"));
        await manager.recordLog("headers", {
            level: "warning",
            message: "Authorization: Bearer recorded-auth\nCookie: first=recorded-cookie; second=recorded-value",
            params: { AUTHORIZATION: "recorded-param", Cookie: "recorded-cookie-param", detail: "safe detail" }
        });

        expect(JSON.stringify(repository.sessions[0])).not.toMatch(/recorded-/);
        expect(repository.sessions[0].logs[0].params?.detail).toBe("safe detail");

        await manager.finish("headers", "success");
        const legacy = repository.sessions[0];
        legacy.book.title = "Example Authorization: Basic legacy-title";
        legacy.logs.push({ at: 1, level: "warning", params: { Authorization: "legacy-param" } });
        legacy.events.push({
            at: 2,
            type: "legacy",
            details: { COOKIE: " legacy-details=1; next=2", context: "usable info" }
        });
        legacy.failures.push({
            at: 3,
            scope: "chapter",
            stage: "fetch",
            code: "network-error",
            message: "Cookie: legacy-message; other=legacy-more\n  continuation=legacy-fold"
        });

        const visible = (await manager.list()).history[0];
        expect(JSON.stringify(visible)).not.toMatch(/legacy-/);
        expect(visible.events.at(-1)?.details?.context).toBe("usable info");
        const exported = createDiagnosticExport(legacy, {
            bookTitle: legacy.book.title,
            formatLog: (entry) => String(entry.params?.Authorization ?? "Authorization: Bearer legacy-formatted")
        });
        expect(exported.json).not.toMatch(/legacy-/);
        expect(exported.filename).not.toContain("legacy-title");
    });

    it("keeps only bounded font identities and mapping counts in storage and exported JSON", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        await manager.start(createInput("fonts"));
        const font = { name: "Fixture", weight: 400, blob: "private-bytes" };
        const mapping = {
            mode: "mixed" as const,
            libraryVersion: "1.5.5",
            restoredChapters: 1,
            doubtCount: 1,
            fallbackChapters: 15,
            skippedChapters: 0,
            entries: [{ context: "private-context" }],
            unmatchedFonts: [
                font,
                font,
                { ...font, weight: 700 },
                { name: "data:font/woff2;base64,private-font", weight: 0 },
                { name: "Font\nCookie: private-cookie", weight: 400 },
                ...Array.from({ length: 10 }, (_, i) => ({ name: i + "字".repeat(150), weight: 500 }))
            ]
        };
        const input: RecordDiagnosticExportInput = {
            scope: "full",
            format: "epub",
            outcome: "success",
            generated: true,
            downloadTriggered: true,
            failureStage: null,
            mapping
        };
        await manager.recordExport("fonts", input);
        const [session] = repository.sessions;
        expect(JSON.stringify(session)).not.toMatch(/private-|entries|context|blob/);
        const fonts = session.exports[0].mapping!.unmatchedFonts;
        expect(fonts).toHaveLength(8);
        expect(fonts.slice(0, 3)).toEqual([
            { name: "Fixture", weight: 400 },
            { name: "Fixture", weight: 700 },
            { name: "[data URI 已移除]", weight: null }
        ]);
        expect(fonts.every(({ name }) => name && name.length <= 64 && !name.includes("\n"))).toBe(true);

        // 导出存量记录也须重建字段，不能依赖当初写入时已经脱敏
        const raw = { ...input, at: 0, chapter: "private-text" };
        const exports = [null, raw, { ...raw, at: { context: "private-time" } }] as DiagnosticSession["exports"];
        const { json } = createDiagnosticExport(
            { ...session, exports },
            {
                bookTitle: "Fixture",
                formatLog: () => ""
            }
        );
        expect(JSON.parse(json).session.exports).toEqual(session.exports);
        expect(json).not.toContain("private-");
        repository.sessions[0] = { ...session, exports };
        expect((await manager.list()).active[0].exports).toEqual(session.exports);
    });

    it("repairs legacy failed records that reached export-ready without failures", async () => {
        const repository = new MemoryDiagnosticRepository();
        const manager = new DiagnosticManager(repository, () => 1_000);
        await manager.start(createInput("legacy-success"));
        await manager.finish("legacy-success", "success");
        repository.sessions[0].result = "failed";
        repository.sessions[0].task.phase = "export-ready";
        repository.sessions[0].task.completedChapters = 12;
        delete (repository.sessions[0] as Partial<DiagnosticSession>).exports;

        const session = (await manager.list()).history[0];
        expect(session.result).toBe("success");
        expect(session.failures).toEqual([]);
        expect(session.exports).toEqual([]);
    });
});
