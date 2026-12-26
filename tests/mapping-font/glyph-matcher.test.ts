import { describe, expect, it, vi } from "vitest";
import { matchGlyphs, type GlyphProfile } from "../../tools/glyph-matcher.js";

const punctuationOutline = "ce6448c313ef8605ba0191b9d84a7980f7ab09dbc35a905cce5dd8e8ff919e26";
const profile: GlyphProfile = {
    font: "Reference-Regular",
    aliases: ["Synthetic-Regular"],
    unitsPerEm: 1000,
    weight: 400,
    outlines: {
        "1649b50874a1aec4079abe2a4d64f79a4210509e6422fd4c98c558e77ae7507d": "８",
        "2975a3abebe7143cf8caa868d726c639228d904ce6a14d1e368d59adaebf5bf8": "EЕ",
        [punctuationOutline]: "…⋯"
    },
    normalized: { [punctuationOutline]: "…" },
    landmarks: {
        "9613a50e2c534d717a612445cfc88681e5dfb3302d0c03a2185efb41f53f6dfd": [
            ["（", [0, 0, 307, 40, 0, 0, 307, 0, 0, 40]],
            ["）", [0, 0, 313, 40, 0, 0, 313, 0, 0, 40]]
        ]
    }
};

describe("chapter glyph matching", () => {
    it("uses exact and nearby outlines while retaining fallback and uncertain characters", async () => {
        const result = await matchGlyphs(chapterFont(), "8xabcE%𝄞", [profile]);
        expect(result).toEqual({
            "8": "８",
            x: "…",
            a: "（",
            b: null,
            c: null,
            E: null,
            "%": null,
            "𝄞": "𝄞"
        });
    });

    it.each([
        { name: "face", overrides: { aliases: [] } },
        { name: "weight", overrides: { weight: 300 } },
        { name: "design units", overrides: { unitsPerEm: 2048 } }
    ])("rejects a font with the wrong $name even when the outlines match", async ({ overrides }) => {
        const onFont = vi.fn();
        await expect(matchGlyphs(chapterFont(), "8", [{ ...profile, ...overrides }], onFont)).resolves.toBeNull();
        expect(onFont).toHaveBeenCalledExactlyOnceWith({ name: "Synthetic-Regular", weight: 400 });
    });

    it("rejects a recognized face when none of its used outlines can be confirmed", async () => {
        await expect(matchGlyphs(chapterFont(), "%𝄞", [profile])).resolves.toBeNull();
    });
});

function words(...values: number[]): Buffer {
    const bytes = Buffer.alloc(values.length * 2);
    values.forEach((value, index) => bytes.writeUInt16BE(value & 0xffff, index * 2));
    return bytes;
}

function dwords(...values: number[]): Buffer {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => bytes.writeUInt32BE(value, index * 4));
    return bytes;
}

function chapterFont(): Uint8Array {
    const triangles = [
        ["%", 900, 20],
        ["8", 200, 250],
        ["E", 100, 150],
        // a 与唯一候选相差 3，b 与两个候选都相差 3，c 与最近候选相差 4
        ["a", 304, 40],
        ["b", 310, 40],
        ["c", 303, 40],
        ["x", 500, 100]
    ] as const;
    const glyphs = triangles.map(([, width, height]) =>
        Buffer.concat([
            words(1, 0, 0, width, height, 2, 0),
            Buffer.from([1, 1, 1]),
            words(0, width, -width, 0, 0, height),
            Buffer.alloc(1)
        ])
    );
    const offsets = [0, 0];
    glyphs.forEach((glyph) => offsets.push(offsets.at(-1)! + glyph.length));
    const groups = triangles.flatMap(([character], index) => [
        character.charCodeAt(0),
        character.charCodeAt(0),
        index + 1
    ]);
    const name = Buffer.from("Synthetic-Regular", "utf16le").swap16();
    const head = Buffer.alloc(54);
    head.writeUInt32BE(0x5f0f3cf5, 12);
    head.writeUInt16BE(1000, 18);
    head.writeUInt16BE(1, 50);
    const weight = Buffer.alloc(78);
    weight.writeUInt16BE(400, 4);
    const tables = {
        "OS/2": weight,
        cmap: Buffer.concat([
            words(0, 1, 3, 10),
            dwords(12, 12 << 16, 16 + groups.length * 4, 0, triangles.length, ...groups)
        ]),
        glyf: Buffer.concat(glyphs),
        head,
        loca: dwords(...offsets),
        maxp: Buffer.concat([dwords(0x00005000), words(glyphs.length + 1)]),
        name: Buffer.concat([words(0, 1, 18, 3, 1, 0x0409, 6, name.length, 0), name])
    };
    // 合成字体只包含供读取工具解析字形的 TrueType 表
    const entries = Object.entries(tables);
    const directory = Buffer.alloc(12 + entries.length * 16);
    directory.writeUInt32BE(0x00010000, 0);
    directory.writeUInt16BE(entries.length, 4);
    let tableOffset = directory.length;
    entries.forEach(([tag, bytes], index) => {
        const recordOffset = 12 + index * 16;
        directory.write(tag, recordOffset, 4, "ascii");
        directory.writeUInt32BE(tableOffset, recordOffset + 8);
        directory.writeUInt32BE(bytes.length, recordOffset + 12);
        tableOffset += bytes.length;
    });
    return Buffer.concat([directory, ...Object.values(tables)]);
}
