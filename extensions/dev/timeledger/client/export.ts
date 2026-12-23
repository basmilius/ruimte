import type { LedgerRow } from '../shared/api';
import { clockOf } from '../shared/hours';

export interface ExportWords {
    title: string;
    day: string;
    project: string;
    branch: string;
    hours: string;
    counted: string;
    total: string;
    noBranch: string;
}

export function sumOf(rows: readonly LedgerRow[]): number {
    return rows.reduce((sum, row) => sum + row.minutes, 0);
}

/** Days and times stay as a spreadsheet reads them in every language: `2026-12-21` and `7:05`. */
export function csvOf(rows: readonly LedgerRow[], words: ExportWords): string {
    const lines = [
        [words.day, words.project, words.branch, words.hours, words.counted],
        ...rows.map((row) => [row.day, row.projectName, row.branch ?? '', clockOf(row.minutes), clockOf(row.counted)])
    ];

    return `${lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function csvCell(text: string): string {
    // A spreadsheet runs a cell that starts like a formula, and the name of a branch is anyone's to choose.
    const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text;

    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function markdownOf(rows: readonly LedgerRow[], words: ExportWords): string {
    const lines = rows.map((row) => `| ${[row.day, row.projectName, row.branch ?? words.noBranch, clockOf(row.minutes)].map(markdownCell).join(' | ')} |`);

    return [
        `# ${words.title}`,
        '',
        `| ${words.day} | ${words.project} | ${words.branch} | ${words.hours} |`,
        '| --- | --- | --- | ---: |',
        ...lines,
        `| **${words.total}** | | | **${clockOf(sumOf(rows))}** |`,
        ''
    ].join('\n');
}

function markdownCell(text: string): string {
    return text.replace(/[\\|<`*_[\]]/g, '\\$&').replace(/\s+/g, ' ');
}
