import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import JSZip from "jszip";
import getMeta from "../script-meta.js";
import { GLYPH_RELEASE } from "../src/storage/glyph-release.ts";

const profilesArchive = "resources/glyph-index.zip";
const releaseModule = "src/storage/glyph-release.ts";
const archiveDate = new Date("2000-01-01T00:00:00Z");

const licenses = {
    "ESJ-Novel-Downloader.txt": "LICENSE",
    "fontkit.txt": "node_modules/fontkit/LICENSE",
    "fflate.txt": "node_modules/fflate/LICENSE",
    "restructure.txt": "node_modules/restructure/LICENSE",
    "unicode-properties.txt": "node_modules/unicode-properties/LICENSE",
    "unicode-trie.txt": "node_modules/unicode-trie/LICENSE",
    "Unicode.txt": "tools/glyph-licenses/Unicode.txt",
    "Brotli.txt": "tools/glyph-licenses/Brotli.txt",
    "Apache-2.0.txt": "tools/glyph-licenses/Apache-2.0.txt"
};

const { version: scriptVersion, namespace } = getMeta();
const { values } = parseArgs({
    options: { check: { type: "boolean" }, draft: { type: "boolean" }, version: { type: "string" } }
});
if (Object.keys(values).length > 1) {
    throw new Error("--check、--draft 和 --version 不能同时使用");
}

const increment = values.version !== undefined;
const version = values.version ?? GLYPH_RELEASE.version;
const previousTag = GLYPH_RELEASE.url.split("/").at(-2);
if (GLYPH_RELEASE.url !== archiveUrl(previousTag, GLYPH_RELEASE.version)) {
    throw new Error("字库下载地址须指向本仓库脚本标签下的对应字库");
}
if (increment && version !== String(BigInt(GLYPH_RELEASE.version) + 1n)) {
    throw new Error("新字库编号必须在原编号上加一");
}

// 只升级脚本时，仍从首次提供该字库的标签下载
let url = GLYPH_RELEASE.url;
if (values.draft || increment) {
    const tag = `v${scriptVersion}`;
    url = archiveUrl(tag, version);
    const tags = execFileSync("git", ["tag", "--list", previousTag, tag], { encoding: "utf8" }).split(/\s+/);
    if (tags.includes(tag)) {
        throw new Error("请先将脚本版本设为尚未使用的版本");
    }
    if (values.draft && tags.includes(previousTag)) {
        throw new Error("字库所属标签已存在，不能按草稿重建");
    }
    if (increment && !tags.includes(previousTag)) {
        throw new Error("未找到原字库标签，请同步标签。若字库尚未发布，用 --draft 保留当前编号");
    }
}

function archiveUrl(tag, version) {
    if (!/^v\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)(?:\.\d+)?)?$/.test(tag)) {
        throw new Error("字库下载地址中的脚本标签无效");
    }
    // 清单和已安装记录都使用字符串，v 前缀只用于显示和文件名
    if (typeof version !== "string" || !/^[1-9]\d*$/.test(version)) {
        throw new Error("字库编号应为不带前导零的正整数");
    }
    return `${namespace}/releases/download/${tag}/esj-glyph-library-v${version}.zip`;
}

const worker = await build({
    entryPoints: ["tools/glyph-worker.js"],
    platform: "browser",
    format: "iife",
    target: "es2020",
    bundle: true,
    minify: true,
    write: false
});

const reference = await JSZip.loadAsync(await readFile(profilesArchive));
const profiles = reference.file("profiles.json");
if (!profiles) {
    throw new Error("Glyph index is missing profiles.json");
}

async function pack(version) {
    const zip = new JSZip();
    const entry = { date: archiveDate, createFolders: false };
    zip.file("manifest.json", JSON.stringify({ format: 1, version }), entry);
    zip.file("profiles.json", await profiles.async("uint8array"), entry);
    zip.file("worker.js", worker.outputFiles[0].contents, entry);
    for (const [name, source] of Object.entries(licenses)) {
        // Git 在不同系统上检出的换行符不应改变字库摘要
        const text = (await readFile(source, "utf8")).replaceAll("\r\n", "\n");
        zip.file(`LICENSES/${name}`, text, entry);
    }
    const archive = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    const sha256 = createHash("sha256").update(archive).digest("hex");
    return { archive, sha256 };
}

// 先用原版本比较包体，防止同版覆盖或仅因脚本升级而重发新字库
let bundle = await pack(GLYPH_RELEASE.version);
if (increment) {
    if (bundle.sha256 === GLYPH_RELEASE.sha256) {
        throw new Error("字库内容未变，请沿用原字库版本");
    }
    bundle = await pack(version);
} else if (!values.draft && bundle.sha256 !== GLYPH_RELEASE.sha256) {
    throw new Error("字库摘要不符，请核对构建输入。未发布的草稿用 --draft，已发布的字库用 --version 指定下一个编号");
}

const { archive, sha256 } = bundle;
const fileName = url.split("/").at(-1);
const source = `// 由 npm run build:glyph 生成
export const GLYPH_RELEASE = {
    version: ${JSON.stringify(version)},
    bytes: ${archive.byteLength},
    sha256: "${sha256}",
    url: ${JSON.stringify(url)}
};
`;

if (values.check && (await readFile(releaseModule, "utf8")).replaceAll("\r\n", "\n") !== source) {
    throw new Error("字库发行信息与 ZIP 不符，请运行 npm run build:glyph 并提交更新");
}

await mkdir("dist", { recursive: true });
await writeFile(`dist/${fileName}`, archive);
if (!values.check) {
    await writeFile(releaseModule, source);
}
if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `archive=dist/${fileName}\nurl=${url}\n`);
}
