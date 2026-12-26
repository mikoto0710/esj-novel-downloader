import { unzipSync } from "fflate";
import { matchGlyphs } from "./glyph-matcher.js";

let profiles;

self.onmessage = async ({ data }) => {
    const { id } = data;
    try {
        if (data.archive) {
            const files = unzipSync(new Uint8Array(data.archive), { filter: ({ name }) => name === "profiles.json" });
            profiles = JSON.parse(new TextDecoder().decode(files["profiles.json"]));
            self.postMessage({ id, result: Array.isArray(profiles) && profiles.length > 0 ? true : null });
            return;
        }
        // 保留旧版 result 契约，只有整章未匹配时才附带字体内部名称和字重
        const bytes = new Uint8Array(await data.font.arrayBuffer());
        let unmatchedFont;
        const result = await matchGlyphs(bytes, data.characters, profiles, (font) => {
            unmatchedFont = font;
        });
        self.postMessage(result || !unmatchedFont ? { id, result } : { id, result, unmatchedFont });
    } catch {
        self.postMessage({ id, result: null });
    }
};
