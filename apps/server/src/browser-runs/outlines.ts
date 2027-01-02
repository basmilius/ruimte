import type { PageOutline } from './run-page.ts';

export interface SharedOutline {
    step: number;
    pages: string[];
    /* The page whose outline the lines are told against; null for a whole outline. */
    differsFrom: string | null;
    lines: string[];
}

/* The lines one outline has and the other lacks, `-` for the first and `+` for the second, in the order they stand in. */
export function outlineDiff(first: readonly string[], second: readonly string[]): string[] {
    const lengths = Array.from({ length: first.length + 1 }, () => new Uint16Array(second.length + 1));
    for (let i = first.length - 1; i >= 0; i--) {
        for (let j = second.length - 1; j >= 0; j--) {
            lengths[i]![j] = first[i] === second[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
        }
    }
    const lines: string[] = [];
    let i = 0;
    let j = 0;
    while (i < first.length || j < second.length) {
        if (i < first.length && j < second.length && first[i] === second[j]) {
            i += 1;
            j += 1;
        } else if (j >= second.length || (i < first.length && lengths[i + 1]![j]! >= lengths[i]![j + 1]!)) {
            lines.push(`- ${first[i]}`);
            i += 1;
        } else {
            lines.push(`+ ${second[j]}`);
            j += 1;
        }
    }
    return lines;
}

/* Says what pages agree on once: the outline most of them share is printed whole, and every other one as what differs from it. */
export function shareOutlines(outlines: readonly PageOutline[]): SharedOutline[] {
    const shared: SharedOutline[] = [];
    for (const step of [...new Set(outlines.map((outline) => outline.step))].toSorted((a, b) => a - b)) {
        const groups = new Map<string, { pages: string[]; lines: string[] }>();
        for (const { page, lines } of outlines.filter((outline) => outline.step === step)) {
            const key = lines.join('\n');
            const group = groups.get(key) ?? { pages: [], lines };
            group.pages.push(page);
            groups.set(key, group);
        }
        const [whole, ...rest] = [...groups.values()].toSorted((a, b) => b.pages.length - a.pages.length);
        shared.push({ step, pages: whole!.pages, differsFrom: null, lines: whole!.lines });
        for (const { pages, lines } of rest) {
            const diff = outlineDiff(whole!.lines, lines);
            // Two pages with little in common read better whole than as a list of everything that changed.
            const told = diff.length < lines.length;
            shared.push({ step, pages, differsFrom: told ? whole!.pages[0]! : null, lines: told ? diff : lines });
        }
    }
    return shared;
}
