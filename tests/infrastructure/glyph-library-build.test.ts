import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { expect, it } from "vitest";

// 逐次启动 Node 和 Git 模拟多次发布，慢速环境下可能超过默认的 5 秒
it("reuses the glyph URL until the library content changes", { timeout: 15_000 }, async () => {
    const cwd = mkdtempSync(join(tmpdir(), "esj-glyph-build-"));
    const pin = join(cwd, "src/storage/glyph-release.ts");
    const output = join(cwd, "action-output");
    const env = { ...process.env, GIT_DIR: join(cwd, ".git"), GIT_WORK_TREE: cwd, GITHUB_OUTPUT: output };
    const git = (...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
    const build = (...args: string[]) =>
        execFileSync(process.execPath, ["tools/glyph-library-build.js", ...args], { cwd, env, stdio: "pipe" });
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
        const origin = "https://github.com/mikoto710/esj-novel-downloader/releases/download";
        const file = "esj-glyph-library-v1.zip";
        const url = `${origin}/v2.0.0-beta.1/${file}`;
        writeFileSync(pin, `export const GLYPH_RELEASE = { version: "1", url: "${url}" };`);
        git("init", "--quiet");
        setScript("2.0.0-beta.1");
        build("--draft");

        const path = `dist/${file}`;
        const archive = readFileSync(join(cwd, path));
        const zip = await JSZip.loadAsync(archive);
        expect(JSON.parse(await zip.file("manifest.json")!.async("string"))).toEqual({ format: 1, version: "1" });
        const beta = readFileSync(pin, "utf8");
        expect(beta).toContain(url);
        expect(beta).toContain(createHash("sha256").update(archive).digest("hex"));

        // 跳过未发布的候选时，只有显式更新草稿才调整首发地址
        setScript("2.0.0-rc.1");
        build("--check");
        expect(readFileSync(pin, "utf8")).toBe(beta);
        writeFileSync(worker, "self.postMessage(2)");
        expect(() => build("--version", "2")).toThrow();
        writeFileSync(worker, "self.postMessage(1)");
        build("--draft");
        const first = readFileSync(pin, "utf8");
        expect(first).toBe(beta.replace("v2.0.0-beta.1", "v2.0.0-rc.1"));
        expect(readFileSync(join(cwd, path))).toEqual(archive);

        // 用临时仓库内的标签模拟已经公开的字库
        git("update-ref", "refs/tags/v2.0.0-rc.1", git("hash-object", "-w", pin));
        setScript("2.0.0");
        writeFileSync(license, "Test license\r\n");
        expect(() => build("--draft")).toThrow();
        expect(() => build("--version", "2")).toThrow();
        build();
        writeFileSync(output, "");
        build("--check");
        expect(readFileSync(output, "utf8")).toBe(`archive=${path}\nurl=${origin}/v2.0.0-rc.1/${file}\n`);
        expect(readFileSync(pin, "utf8")).toBe(first);
        expect(readFileSync(join(cwd, path))).toEqual(archive);

        writeFileSync(pin, first.replace("github.com", "example.test"));
        expect(() => build("--check")).toThrow();
        writeFileSync(pin, first.replace(file, "esj-glyph-library-v2.zip"));
        expect(() => build("--check")).toThrow();
        writeFileSync(pin, first);
        writeFileSync(worker, "self.postMessage(2)");
        expect(() => build()).toThrow();
        expect(() => build("--check")).toThrow();
        for (const version of ["", "0", "1", "02", "1.0.2", "3"]) {
            expect(() => build("--version", version)).toThrow();
        }
        expect(() => build("--version", "2", "--check")).toThrow();
        setScript("2.0.0-rc.1");
        expect(() => build("--version", "2")).toThrow();
        expect(readFileSync(pin, "utf8")).toBe(first);
        expect(readFileSync(join(cwd, path))).toEqual(archive);
        setScript("2.0.0");
        build("--version", "2");
        expect(readFileSync(pin, "utf8")).toContain(`${origin}/v2.0.0/esj-glyph-library-v2.zip`);
        build("--check");
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});
