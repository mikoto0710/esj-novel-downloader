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
const { values } = parseArgs({ options: { check: { type: "boolean" }, version: { type: "string" } } });
const version = values.version ?? GLYPH_RELEASE.version;
if (values.check && values.version !== undefined) {
    throw new Error("校验时只传 --check，不能同时指定新字库版本");
}
if (!/^\d+\.\d+\.\d+$/.test(version) || /\b0\d/.test(version)) {
    throw new Error("字库版本应为 x.y.z，各段不能带多余的前导零");
}
if (version.localeCompare(GLYPH_RELEASE.version, "en", { numeric: true }) < 0) {
    throw new Error("字库版本不能低于当前版本");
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
if (version !== GLYPH_RELEASE.version) {
    if (bundle.sha256 === GLYPH_RELEASE.sha256) {
        throw new Error("字库内容未变，请沿用原字库版本");
    }
    bundle = await pack(version);
} else if (bundle.sha256 !== GLYPH_RELEASE.sha256) {
    throw new Error("字库摘要不符，请核对构建输入。若确需更新，用 npm run build:glyph -- --version x.y.z 指定新版本");
}

const { archive, sha256 } = bundle;
const fileName = `esj-glyph-library-${version}.zip`;
const url = `${namespace}/releases/download/v${scriptVersion}/${fileName}`;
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
    await appendFile(process.env.GITHUB_OUTPUT, `archive=dist/${fileName}\n`);
}
