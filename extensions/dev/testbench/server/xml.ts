export interface XmlElement {
    readonly name: string;
    readonly attributes: Readonly<Record<string, string>>;
    readonly children: XmlElement[];
    text: string;
}

const TOKEN =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
    return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
        if (name !== undefined) {
            return ENTITIES[name] ?? whole;
        }

        const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);

        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });
}

function attributesOf(source: string): Record<string, string> {
    return Object.fromEntries([...source.matchAll(ATTRIBUTE)].map((match) => [match[1] ?? '', decode(match[2] ?? match[3] ?? '')]));
}

/** The root element, or null for text that is no whole XML document, such as a report cut off halfway. */
export function parseXml(source: string): XmlElement | null {
    const document: XmlElement = { name: '', attributes: {}, children: [], text: '' };
    const open = [document];
    let end = 0;

    for (const match of source.replace(/^\uFEFF/, '').matchAll(TOKEN)) {
        const parent = open.at(-1);

        if (match.index !== end || parent === undefined) {
            return null;
        }

        end += match[0].length;

        const [, cdata, closing, opening, attributes, selfClosing, text] = match;

        if (closing !== undefined) {
            if (open.length === 1 || parent.name !== closing) {
                return null;
            }

            open.pop();
        } else if (opening !== undefined) {
            const element: XmlElement = { name: opening, attributes: attributesOf(attributes ?? ''), children: [], text: '' };

            parent.children.push(element);

            if (selfClosing === '') {
                open.push(element);
            }
        } else {
            parent.text += cdata ?? decode(text ?? '');
        }
    }

    return open.length === 1 && end === source.replace(/^\uFEFF/, '').length ? (document.children[0] ?? null) : null;
}
