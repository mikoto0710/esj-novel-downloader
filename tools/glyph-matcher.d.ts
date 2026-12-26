export interface GlyphProfile {
    font: string;
    aliases: readonly string[];
    unitsPerEm: number;
    weight: number;
    outlines: Readonly<Record<string, string>>;
    normalized?: Readonly<Record<string, string>>;
    landmarks: Readonly<Record<string, readonly (readonly [string, readonly number[]])[]>>;
}

export function matchGlyphs(
    fontBytes: Uint8Array,
    characters: string,
    profiles: readonly GlyphProfile[],
    onFont?: (font: { name: string | null; weight: number | null }) => void
): Promise<Record<string, string | null> | null>;
