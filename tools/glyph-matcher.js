import { create, registerFormat } from "fontkit/core";
import { TTFFont } from "fontkit/formats/TTFFont";
import { WOFF2Font } from "fontkit/formats/WOFF2Font";
import { WOFFFont } from "fontkit/formats/WOFFFont";

registerFormat(TTFFont);
registerFormat(WOFFFont);
registerFormat(WOFF2Font);

const encoder = new TextEncoder();
const commandCodes = { moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z" };
const equivalentPunctuation = ["。︒", "、︑､", "「﹁｢", "」﹂｣", "『﹃", "』﹄"];
const landmarkTolerance = 3;

async function digest(text) {
    const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(text));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function measureLandmarks(commands) {
    const points = commands.flatMap(({ args }) => args);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < points.length; i += 2) {
        minX = Math.min(minX, points[i]);
        minY = Math.min(minY, points[i + 1]);
        maxX = Math.max(maxX, points[i]);
        maxY = Math.max(maxY, points[i + 1]);
    }
    const measured = [minX, minY, maxX, maxY];
    const pairs = points.length / 2;
    const sampleCount = Math.min(16, pairs);
    for (let i = 0; i < sampleCount; i++) {
        const point = sampleCount === 1 ? 0 : Math.floor((i * (pairs - 1)) / (sampleCount - 1));
        measured.push(points[2 * point], points[2 * point + 1]);
    }
    return measured;
}

function chooseCandidate(candidates) {
    const [first, ...others] = candidates;
    if (!others.length) {
        return first ?? null;
    }
    for (const group of equivalentPunctuation) {
        if (candidates.has(group[0]) && group.includes(first) && others.every((char) => group.includes(char))) {
            return group[0];
        }
    }
    const canonical = first.normalize("NFKC");
    if (
        /^\p{Script=Han}$/u.test(canonical) &&
        candidates.has(canonical) &&
        others.every((char) => char.normalize("NFKC") === canonical)
    ) {
        return canonical;
    }
    return null;
}

async function matchOutline(profile, commands) {
    const { unitsPerEm, outlines, landmarks, normalized } = profile;
    const key = await digest(JSON.stringify([unitsPerEm, commands]));
    if (outlines[key]) {
        return normalized?.[key] ?? chooseCandidate(new Set(outlines[key]));
    }
    const signature = await digest(unitsPerEm + "|" + commands.map(({ command }) => commandCodes[command]).join(""));
    const references = landmarks[signature];
    if (!references) {
        return null;
    }
    const points = measureLandmarks(commands);
    const candidates = new Set();
    for (const [characters, reference] of references) {
        if (
            reference.length === points.length &&
            points.every((point, i) => Math.abs(point - reference[i]) <= landmarkTolerance)
        ) {
            for (const character of characters) {
                candidates.add(character);
            }
        }
    }
    return chooseCandidate(candidates);
}

/**
 * 根据本章字体还原实际使用的码点，单字疑字和整章不支持均用各自层级的 null 表示
 */
export async function matchGlyphs(fontBytes, characters, profiles, onFont) {
    try {
        const font = create(fontBytes);
        const name = font["CFF "]?.nameIndex?.[0] || font.postscriptName;
        const weight = font["OS/2"]?.usWeightClass;
        onFont?.({ name: name || null, weight: weight ?? null });
        const unitsPerEm = font.unitsPerEm;
        const profile = profiles.find(
            (reference) =>
                (reference.font === name || reference.aliases.includes(name)) &&
                reference.weight === weight &&
                reference.unitsPerEm === unitsPerEm
        );
        if (!profile) {
            return null;
        }
        let recognized = false;
        const entries = await Promise.all(
            Array.from(new Set(characters), async (character) => {
                const glyph = font.glyphForCodePoint(character.codePointAt(0));
                // cmap 缺少码点时，网页也会从后备字体显示原字符
                if (!glyph.id) {
                    return [character, character];
                }
                const commands = glyph.path.commands;
                if (!commands.length) {
                    return [character, /\s/u.test(character) ? character : null];
                }
                const match = await matchOutline(profile, commands);
                if (match !== null) {
                    recognized = true;
                }
                return [character, match];
            })
        );
        return recognized ? Object.fromEntries(entries) : null;
    } catch {
        return null;
    }
}
