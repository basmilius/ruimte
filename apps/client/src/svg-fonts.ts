import { absoluteUrls, dataUrlOf, familyName, firstSource, fontDescriptors, normalWeight } from '@/font-faces';

/*
 * An SVG names its fonts and nothing more, so outside this page, and in an `<img>` of it, its text falls back to another
 * face. Here a finished picture takes along the faces of the page its text is set in. The painters stay as they are: the
 * daemon writes the same SVG for an agent to read, where a font would only be length.
 */

/* Everything reached outside the picture, so a test hands in its own. */
export interface SvgFontDeps {
    fetchBlob: (url: string) => Promise<Blob>;
    styleSheets: () => Iterable<CSSStyleSheet>;
    baseUrl: string;
}

/* The text of a picture set in one face: which characters of it are asked for. */
interface FontUse {
    family: string;
    weight: number;
    italic: boolean;
    characters: Set<number>;
}

interface PageFace {
    descriptors: [string, string][];
    family: string;
    weights: [number, number];
    italic: boolean;
    ranges: [number, number][];
    source: { url: string; format: string };
}

const WHOLE_RANGE: [number, number][] = [[0, 0x10ffff]];

/*
 * The picture with the faces its text uses inside it, each once and only the subsets that hold its characters. A system
 * font is on the machine or it is not, and a face that cannot be fetched stays a name, as every font was before.
 */
export async function embedSvgFonts(svg: string, deps: Partial<SvgFontDeps> = {}): Promise<string> {
    const uses = fontUses(svg);

    if (uses.length === 0) {
        return svg;
    }

    const used: SvgFontDeps = { ...defaultDeps(), ...deps };
    const faces = pageFaces(used);
    const needed = new Set(uses.flatMap((use) => facesFor(use, faces)));
    const rules = await Promise.all(faces.filter((face) => needed.has(face)).map((face) => embeddedRule(face, used)));
    const css = rules.filter((rule) => rule !== null).join('\n');

    if (css === '') {
        return svg;
    }

    const style = `<defs><style>${css.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</style></defs>`;

    return svg.replace(/<svg\b[^>]*>/, (root) => `${root}${style}`);
}

function defaultDeps(): SvgFontDeps {
    return {
        fetchBlob: async (url) => {
            const response = await fetch(url);

            if (!response.ok) {
                throw new Error(`${response.status} ${response.statusText}`);
            }

            return await response.blob();
        },
        styleSheets: () => [...document.styleSheets, ...(document.adoptedStyleSheets ?? [])],
        baseUrl: document.baseURI
    };
}

/* The nearest value of an attribute a text inherits, itself included. */
function inherited(text: Element, name: string): string {
    return text.closest(`[${name}]`)?.getAttribute(name) ?? '';
}

function fontUses(svg: string): FontUse[] {
    if (!svg.includes('<text')) {
        return [];
    }

    const uses = new Map<string, FontUse>();

    for (const text of new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('text')) {
        // Only the first of a stack: when that is a system font, the text is set in it and a later name is never reached.
        const family = familyName(inherited(text, 'font-family').split(',')[0]!);
        const weight = Number(normalWeight(inherited(text, 'font-weight')));
        const italic = inherited(text, 'font-style') === 'italic';
        const key = `${family}|${weight}|${italic}`;
        const use = uses.get(key) ?? { family, weight, italic, characters: new Set<number>() };

        for (const character of text.textContent ?? '') {
            use.characters.add(character.codePointAt(0)!);
        }

        uses.set(key, use);
    }

    return [...uses.values()];
}

function pageFaces(deps: SvgFontDeps): PageFace[] {
    return [...deps.styleSheets()].flatMap((sheet) => facesOf(sheet, deps.baseUrl));
}

function facesOf(sheet: CSSStyleSheet, fallbackBase: string): PageFace[] {
    let rules: CSSRuleList;

    try {
        rules = sheet.cssRules;
    } catch {
        // A sheet from another origin keeps its rules to itself.
        return [];
    }

    const base = sheet.href ?? fallbackBase;

    return [...rules].flatMap((rule) => {
        const imported = (rule as Partial<CSSImportRule>).styleSheet;

        if (imported !== undefined && imported !== null) {
            return facesOf(imported, base);
        }

        const face = rule.cssText.startsWith('@font-face') ? faceOf(absoluteUrls(rule.cssText, base)) : null;

        return face === null ? [] : [face];
    });
}

function faceOf(ruleText: string): PageFace | null {
    const descriptors = fontDescriptors(ruleText);
    const valueOf = (name: string) => descriptors.find(([key]) => key === name)?.[1] ?? '';
    const source = firstSource(valueOf('src'));

    if (source === null) {
        return null;
    }

    // A variable font names the two ends of its weights, a static one its only weight.
    const weights = valueOf('font-weight')
        .split(/\s+/)
        .map((weight) => Number(normalWeight(weight)));

    return {
        descriptors,
        family: familyName(valueOf('font-family')),
        weights: [weights[0]!, weights.at(-1)!],
        italic: valueOf('font-style').startsWith('italic'),
        ranges: rangesOf(valueOf('unicode-range')),
        source
    };
}

/* `U+0-FF, U+131, U+4??` as pairs of code points; a face without a range holds every character. */
function rangesOf(unicodeRange: string): [number, number][] {
    const ranges = [...unicodeRange.matchAll(/u\+([0-9a-f?]+)(?:-([0-9a-f]+))?/gi)].map(([, first, last]): [number, number] => [
        Number.parseInt(first!.replaceAll('?', '0'), 16),
        Number.parseInt(last ?? first!.replaceAll('?', 'f'), 16)
    ]);

    return ranges.length === 0 ? WHOLE_RANGE : ranges;
}

function weightDistance([lightest, heaviest]: [number, number], weight: number): number {
    return Math.max(lightest - weight, weight - heaviest, 0);
}

/*
 * The faces a browser sets this text in: of its family those in its style, or in the other one to slant, then those
 * nearest its weight, then for each character the subset that holds it, the last one declared where two do.
 */
function facesFor(use: FontUse, faces: readonly PageFace[]): PageFace[] {
    const family = faces.filter((face) => face.family === use.family);
    const styled = family.filter((face) => face.italic === use.italic);
    const candidates = styled.length > 0 ? styled : family;
    const distance = Math.min(...candidates.map((face) => weightDistance(face.weights, use.weight)));
    const nearest = candidates.filter((face) => weightDistance(face.weights, use.weight) === distance);

    return [...use.characters].flatMap((character) => {
        const face = nearest.findLast(({ ranges }) => ranges.some(([first, last]) => character >= first && character <= last));

        return face === undefined ? [] : [face];
    });
}

async function embeddedRule(face: PageFace, deps: SvgFontDeps): Promise<string | null> {
    const { url, format } = face.source;
    let data = url;

    if (!url.startsWith('data:')) {
        try {
            data = await dataUrlOf(await deps.fetchBlob(url));
        } catch {
            return null;
        }
    }

    const src = `url("${data}")${format === '' ? '' : ` ${format}`}`;

    return `@font-face { ${face.descriptors.map(([name, value]) => `${name}: ${name === 'src' ? src : value};`).join(' ')} }`;
}
