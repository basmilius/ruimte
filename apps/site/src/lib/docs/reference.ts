export interface ReferenceEntry {
    name: string;
    kind: 'function' | 'const' | 'interface' | 'type' | 'export';
    doc: string | null;
    code: string;
}

export interface ReferenceModule {
    module: string;
    entries: ReferenceEntry[];
}

export interface SlotEntry {
    name: string;
    context: string;
    doc: string | null;
}

const DECLARATION = /^(?:export\s+)?(?:declare\s+)?(function|const|interface|type)\s+(\w+)/;
const REEXPORT = /^export\s+(?:\*|(?:type\s+)?\{[^}]*\})\s+from\s+'([^']+)'/;

function docText(lines: readonly string[]): string {
    return lines
        .join('\n')
        .replace(/^\s*\/\*\*\s?/, '')
        .replace(/\s*\*\/\s*$/, '')
        .split('\n')
        .map((line) => line.replace(/^\s*\*\s?/, ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/* A comment line holds words, not code, so its brackets never close a declaration. */
function depthChange(line: string): number {
    const trimmed = line.trim();

    if (trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('//')) {
        return 0;
    }

    let change = 0;

    for (const char of line.replace(/'[^']*'/g, '')) {
        if (char === '{' || char === '(' || char === '[') {
            change += 1;
        } else if (char === '}' || char === ')' || char === ']') {
            change -= 1;
        }
    }

    return change;
}

function entryOf(statement: readonly string[], doc: string | null): ReferenceEntry | null {
    const code = statement.join('\n');
    const reexport = REEXPORT.exec(code);

    if (reexport !== null) {
        // The project API has a page of its own.
        if (reexport[1] === './project') {
            return null;
        }

        return { name: (reexport[1] ?? '').replace(/^\.\//, '@ruimte/extension/'), kind: 'export', doc, code };
    }

    const declaration = DECLARATION.exec(code);

    if (declaration === null) {
        return null;
    }

    return { name: declaration[2] ?? '', kind: declaration[1] as ReferenceEntry['kind'], doc, code };
}

/* Every top-level declaration of a `.d.ts`, with the doc comment above it. Overloads of one name become one entry. */
export function parseDeclarations(source: string): ReferenceEntry[] {
    const entries: ReferenceEntry[] = [];
    let doc: string[] = [];
    let inDoc = false;
    let inNote = false;
    let inImport = false;
    let statement: string[] = [];
    let depth = 0;

    for (const line of source.split('\n')) {
        const trimmed = line.trim();

        if (statement.length === 0) {
            if (inDoc || trimmed.startsWith('/**')) {
                if (!inDoc) {
                    doc = [];
                }

                doc.push(line);
                inDoc = !trimmed.endsWith('*/');
                continue;
            }

            // What a module says of itself, which is no doc of a declaration.
            if (inNote || trimmed.startsWith('/*')) {
                inNote = !trimmed.endsWith('*/');
                continue;
            }

            // An import that wraps runs on until its `from`, and holds no declaration of this module.
            if (inImport || trimmed.startsWith('import ')) {
                inImport = !trimmed.endsWith(';');
                continue;
            }

            if (trimmed === '') {
                continue;
            }
        }

        statement.push(line);
        depth += depthChange(line);

        if (depth === 0 && (trimmed.endsWith(';') || trimmed.endsWith('}'))) {
            const entry = entryOf(statement, doc.length === 0 ? null : docText(doc));
            const previous = entries.at(-1);

            if (entry !== null && previous !== undefined && previous.name === entry.name && previous.kind === entry.kind) {
                previous.code = `${previous.code}\n${entry.code}`;
                previous.doc ??= entry.doc;
            } else if (entry !== null) {
                entries.push(entry);
            }

            statement = [];
            doc = [];
        }
    }

    return entries;
}

/* What each slot tells, read off `SlotContexts`, so the table of slots follows the types. */
export function slotsOf(entries: readonly ReferenceEntry[]): SlotEntry[] {
    const contexts = entries.find((entry) => entry.name === 'SlotContexts');

    if (contexts === undefined) {
        return [];
    }

    const slots: SlotEntry[] = [];
    let doc: string[] = [];
    let inDoc = false;

    for (const line of contexts.code.split('\n').slice(1, -1)) {
        const trimmed = line.trim();

        if (inDoc || trimmed.startsWith('/**')) {
            doc.push(line);
            inDoc = !trimmed.endsWith('*/');
            continue;
        }

        const member = /^(\w+):\s*(.*);$/.exec(trimmed);

        if (member !== null) {
            slots.push({ name: member[1] ?? '', context: member[2] ?? '', doc: doc.length === 0 ? null : docText(doc) });
            doc = [];
        }
    }

    return slots;
}
