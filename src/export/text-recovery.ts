import { getFirstFontFamily, openChapterMapping } from "../content/mapping-font";
import type { Chapter, GlyphFontIdentity, GlyphMatcher } from "../content/model";
import { isReadingElement, readChapterText } from "../content/reading-markup";

export interface RecoveredChapter {
    chapter: Chapter;
    status: "ordinary" | "restored" | "unsupported";
    contentText?: string;
    doubts: { position: number; context: string }[];
    reason?: "font" | "coverage";
    unmatchedFont?: GlyphFontIdentity;
}

export interface RecoveryBatch {
    version: string;
    entries: RecoveredChapter[];
}

// HTML 解析会丢弃或替换 NUL，可在临时文本节点中用它区分疑字与原有的 □
const UNKNOWN = "\0";

function collectFontRuns(section: HTMLElement, family: string) {
    const nodes: Text[] = [];

    function visit(node: Node, inheritsFont: boolean) {
        if (node.nodeType === Node.TEXT_NODE && inheritsFont) {
            nodes.push(node as Text);
        } else if (isReadingElement(node) && !node.hidden) {
            const ownFamily = getFirstFontFamily(node.style.fontFamily || node.getAttribute("face") || "");
            const usesFont = ownFamily === family || (inheritsFont && ["", "inherit", "unset"].includes(ownFamily));
            if (ownFamily === family) {
                node.style.removeProperty("font-family");
                if (node.tagName === "FONT") {
                    node.removeAttribute("face");
                }
            }
            node.childNodes.forEach((child) => visit(child, usesFont));
        }
    }

    visit(section, false);
    return nodes;
}

/**
 * 仅将映射字体作用的文本换为 Unicode，返回供三种格式共用的副本
 */
export async function recoverChapter(chapter: Chapter, match: GlyphMatcher, index = 0): Promise<RecoveredChapter> {
    if (!chapter.mappingFont) {
        return { chapter, status: "ordinary", doubts: [] };
    }
    const { template, section, font } = openChapterMapping(chapter, index)!;
    const originalText = readChapterText(template.content, chapter.title);
    const nodes = collectFontRuns(section, font.family);
    const characters = new Set(nodes.flatMap((node) => Array.from(node.data).filter((char) => !/\s/u.test(char))));
    let unmatchedFont: GlyphFontIdentity | undefined;
    const replacements = characters.size
        ? await match(font.blob, Array.from(characters).join(""), (identity) => {
              unmatchedFont = identity;
          })
        : {};
    if (!replacements) {
        return { chapter, status: "unsupported", reason: "font", doubts: [], ...(unmatchedFont && { unmatchedFont }) };
    }

    let unknown = 0;
    let count = 0;
    for (const node of nodes) {
        node.data = Array.from(node.data, (character) => {
            if (/\s/u.test(character)) {
                return character;
            }
            count++;
            const replacement = replacements[character];
            if (replacement) {
                return replacement;
            }
            unknown++;
            return UNKNOWN;
        }).join("");
    }
    // 按正文出现次数计数；仅容许零散疑字，避免用大段方框替换可读的原字体
    if (unknown && (unknown === count || (unknown > 1 && unknown / count > 0.1))) {
        return { chapter, status: "unsupported", reason: "coverage", doubts: [] };
    }

    const text = readChapterText(template.content, chapter.title);
    const points = Array.from(text);
    const doubts: RecoveredChapter["doubts"] = [];
    points.forEach((character, i) => {
        if (character === UNKNOWN) {
            const context = points
                .slice(Math.max(0, i - 10), i + 11)
                .join("")
                .replaceAll(UNKNOWN, "□");
            doubts.push({ position: i + 1, context: context.replace(/\s+/g, " ").trim() });
        }
    });
    const contentText = text.replaceAll(UNKNOWN, "□");
    for (const node of nodes) {
        if (node.data.includes(UNKNOWN)) {
            node.data = node.data.replaceAll(UNKNOWN, "□");
        }
    }
    // 原片段包含章名与作者；仅替换与解析正文对应的尾段
    const oldBody = originalText + "\n\n";
    const header = chapter.txtSegment.endsWith(oldBody)
        ? chapter.txtSegment.slice(0, -oldBody.length)
        : chapter.title + "\n\n";
    const restored = { ...chapter, content: template.innerHTML, txtSegment: header + contentText + "\n\n" };
    delete restored.mappingFont;
    return { chapter: restored, status: "restored", contentText, doubts };
}
