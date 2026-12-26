import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { expect, it } from "vitest";

it("pins the library bytes across script tags and requires a new version for changed content", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "esj-glyph-build-"));
    const pin = join(cwd, "src/storage/glyph-release.ts");
    const output = join(cwd, "action-output");
    const build = (...args: string[]) =>
        execFileSync(process.execPath, ["tools/glyph-library-build.js", ...args], {
            cwd,
            env: { ...process.env, GITHUB_OUTPUT: output },
            stdio: "pipe"
        });
    const setScript = (version: string) =>
        writeFileSync(join(cwd, "package.json"), JSON.stringify({ type: "module", version }));

    try {
        // 仅在临时目录生成发行信息和产物，输入使用微型索引与合成 Worker
        mkdirSync(join(cwd, "resources"));
        mkdirSync(join(cwd, "src/storage"), { recursive: true });
        symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "junction");
        for (const file of ["tools", "script-meta.js"]) {
            cpSync(file, join(cwd, file), { recursive: true });
        }
        const license = join(cwd, "LICENSE");
        writeFileSync(license, "Test license\n");
        const worker = join(cwd, "tools/glyph-worker.js");
        writeFileSync(worker, "self.postMessage(1)");
        const index = new JSZip().file("profiles.json", "[{}]");
        writeFileSync(join(cwd, "resources/glyph-index.zip"), await index.generateAsync({ type: "nodebuffer" }));
        writeFileSync(pin, 'export const GLYPH_RELEASE = { version: "1.0.0", sha256: "old" };');
        setScript("2.0.0-beta.1");
        build("--version", "1.0.1");

        const path = "dist/esj-glyph-library-1.0.1.zip";
        const archive = readFileSync(join(cwd, path));
        const zip = await JSZip.loadAsync(archive);
        expect(JSON.parse(await zip.file("manifest.json")!.async("string"))).toEqual({ format: 1, version: "1.0.1" });
        const beta = readFileSync(pin, "utf8");
        expect(beta).toContain("/v2.0.0-beta.1/esj-glyph-library-1.0.1.zip");
        expect(beta).toContain(createHash("sha256").update(archive).digest("hex"));

        setScript("2.0.0");
        writeFileSync(license, "Test license\r\n");
        expect(() => build("--check")).toThrow();
        expect(() => build("--version", "1.0.2")).toThrow();
        expect(readFileSync(pin, "utf8")).toBe(beta);
        build();
        writeFileSync(output, "");
        build("--check");
        expect(readFileSync(output, "utf8").trim()).toBe(`archive=${path}`);
        expect(readFileSync(pin, "utf8")).toBe(beta.replace("/v2.0.0-beta.1/", "/v2.0.0/"));
        expect(readFileSync(join(cwd, path))).toEqual(archive);

        writeFileSync(worker, "self.postMessage(2)");
        expect(() => build()).toThrow();
        expect(() => build("--version", "1.0.01")).toThrow();
        expect(() => build("--version", "1.0.0")).toThrow();
        expect(() => build("--version", "1.0.2", "--check")).toThrow();
        expect(readFileSync(join(cwd, path))).toEqual(archive);
        build("--version", "1.0.2");
        expect(readFileSync(pin, "utf8")).toContain("/v2.0.0/esj-glyph-library-1.0.2.zip");
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});
