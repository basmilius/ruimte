import { versionIn } from './release';

function linesOutsideFences(lines: readonly string[]): boolean[] {
    let fenced = false;

    return lines.map((line) => {
        if (/^\s*(```|~~~)/.test(line)) {
            fenced = !fenced;

            return false;
        }

        return !fenced;
    });
}

/** Headings above the third level would end the section of the version early, so they go down to it. */
function lowerHeadings(notes: string): string {
    const lines = notes.trim().split('\n');
    const outside = linesOutsideFences(lines);

    return lines.map((line, i) => (outside[i] ? line.replace(/^##?(?=\s)/, '###') : line)).join('\n');
}

function versionOfHeading(line: string): string | null {
    const name = /^##\s+\[?([^\]\s]+)/.exec(line)?.[1];

    return name === undefined ? null : versionIn(name);
}

/**
 * The changelog with the section of `version` in it. A section of the same version is replaced, so a second write changes nothing.
 * A new one goes above the last version, under what is still unreleased.
 */
export function withRelease(changelog: string, release: { version: string; date: string; notes: string }): string {
    const newline = changelog.includes('\r\n') ? '\r\n' : '\n';
    const text = changelog.replaceAll('\r\n', '\n').trim();
    const section = `## ${release.version} (${release.date})\n\n${lowerHeadings(release.notes.replaceAll('\r\n', '\n'))}`;
    const lines = text === '' ? ['# Changelog'] : text.split('\n');
    const outside = linesOutsideFences(lines);
    const headings = lines.flatMap((line, i) => (outside[i] && /^##\s/.test(line) ? [i] : []));
    const same = headings.find((i) => versionOfHeading(lines[i] ?? '') === release.version);
    const start = same ?? headings.find((i) => !/^##\s+\[?unreleased/i.test(lines[i] ?? '')) ?? lines.length;
    const end = same === undefined ? start : (headings.find((i) => i > same) ?? lines.length);
    const parts = [lines.slice(0, start).join('\n').trimEnd(), section, lines.slice(end).join('\n').trim()];

    return `${parts.filter((part) => part !== '').join('\n\n')}\n`.replaceAll('\n', newline);
}
