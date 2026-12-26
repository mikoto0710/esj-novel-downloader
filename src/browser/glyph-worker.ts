import type { GlyphFontIdentity, GlyphMatcher } from "../content/model";

type WorkerRequest = { archive: ArrayBuffer } | { font: Blob; characters: string };

interface WorkerReply {
    id: number;
    result: true | Awaited<ReturnType<GlyphMatcher>>;
    unmatchedFont?: GlyphFontIdentity;
}

const workerTimeout = 60_000;

/**
 * 启动已校验的离线 Worker，字库或运行环境故障时抛出错误
 */
export async function startGlyphWorker(
    source: Uint8Array,
    archive: ArrayBuffer,
    signal: AbortSignal
): Promise<GlyphMatcher | null> {
    const url = URL.createObjectURL(new Blob([new Uint8Array(source)], { type: "text/javascript" }));
    try {
        const worker = new Worker(url);
        const pending = new Map<number, (result: WorkerReply | null | Error) => void>();
        let sequence = 0;
        let stopped = false;
        let failure: Error | null = null;

        const stop = (error: Error | null) => {
            if (stopped) {
                return;
            }
            stopped = true;
            failure = error;
            signal.removeEventListener("abort", abort);
            worker.terminate();
            for (const resolve of pending.values()) {
                resolve(error);
            }
            pending.clear();
        };

        const abort = () => stop(null);

        worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
            pending.get(data.id)?.(data);
            pending.delete(data.id);
        };
        worker.onerror = (event) => stop(new Error("Glyph library Worker failed", { cause: event.error }));
        worker.onmessageerror = () => stop(new Error("Invalid response from glyph library Worker"));
        signal.addEventListener("abort", abort, { once: true });

        const request = (message: WorkerRequest): Promise<WorkerReply | null> => {
            if (stopped) {
                return failure ? Promise.reject(failure) : Promise.resolve(null);
            }
            return new Promise((resolve, reject) => {
                const id = ++sequence;
                const timer = setTimeout(() => stop(new Error("Glyph library Worker timed out")), workerTimeout);
                pending.set(id, (result) => {
                    clearTimeout(timer);
                    if (result instanceof Error) {
                        reject(result);
                    } else {
                        resolve(result);
                    }
                });
                try {
                    const transfer = "archive" in message ? [message.archive] : [];
                    worker.postMessage({ id, ...message }, transfer);
                } catch (error) {
                    stop(new Error("Could not send input to glyph library Worker", { cause: error }));
                }
            });
        };

        const ready = await request({ archive });
        if (signal.aborted) {
            return null;
        }
        if (ready?.result !== true) {
            const error = new Error("Glyph library Worker could not load the profiles");
            stop(error);
            throw error;
        }
        return async (font, characters, onUnmatched) => {
            const reply = await request({ font, characters });
            if (reply?.result === true) {
                throw new Error("Invalid match result from glyph library Worker");
            }
            if (reply?.result === null && reply.unmatchedFont) {
                onUnmatched?.(reply.unmatchedFont);
            }
            return reply?.result ?? null;
        };
    } finally {
        URL.revokeObjectURL(url);
    }
}
