const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?\r?$/;
const NO_NEWLINE_MARKER = '\\ No newline at end of file';

interface RawLines {
    lines: string[];
    trailingNewline: boolean;
}

function splitRawLines(text: string): RawLines {
    if (text === '') {
        return { lines: [], trailingNewline: false };
    }

    if (text.endsWith('\n')) {
        return { lines: text.slice(0, -1).split('\n'), trailingNewline: true };
    }

    return { lines: text.split('\n'), trailingNewline: false };
}

function isNoNewlineMarker(line: string): boolean {
    return line === NO_NEWLINE_MARKER || line === `${NO_NEWLINE_MARKER}\r`;
}

/**
 * Applies a single-file unified diff to `oldText` with exact line and newline verification.
 * Returns `null` when the patch has no hunks, is malformed, or does not match `oldText` verbatim.
 */
export function applyUnifiedDiff(oldText: string, patch: string): string | null {
    if (patch === '') {
        return null;
    }

    const { lines: oldLines, trailingNewline: oldTrailingNewline } = splitRawLines(oldText);
    const patchLines = (patch.endsWith('\n') ? patch.slice(0, -1) : patch).split('\n');
    const outLines: string[] = [];
    let oldCursor = 0;
    let hunks = 0;
    let inHunk = false;
    let oldRemaining = 0;
    let newRemaining = 0;
    let lastKind: 'context' | 'delete' | 'insert' | null = null;
    let lastNewLineNoNewline = false;
    let oldEnded = false;
    let newEnded = false;
    let sawOldNoNewline = false;
    let touchedOldEnd = false;

    const closeHunk = (): boolean => {
        if (!inHunk) {
            return true;
        }

        if (oldRemaining !== 0 || newRemaining !== 0) {
            return false;
        }

        inHunk = false;

        return true;
    };

    for (let i = 0; i < patchLines.length; i += 1) {
        const line = patchLines[i]!;

        if (line.startsWith('@@')) {
            if (!closeHunk()) {
                return null;
            }

            const match = HUNK_HEADER.exec(line);

            if (match === null) {
                return null;
            }

            const oldStartRaw = Number(match[1]);
            const oldCount = match[2] === undefined ? 1 : Number(match[2]);
            const newStartRaw = Number(match[3]);
            const newCount = match[4] === undefined ? 1 : Number(match[4]);
            const hunkOldStart = oldStartRaw - (oldCount === 0 ? 0 : 1);
            const hunkNewStart = newStartRaw - (newCount === 0 ? 0 : 1);

            if (
                !Number.isSafeInteger(hunkOldStart) ||
                !Number.isSafeInteger(hunkNewStart) ||
                !Number.isSafeInteger(oldCount) ||
                !Number.isSafeInteger(newCount) ||
                hunkOldStart < oldCursor ||
                hunkOldStart + oldCount > oldLines.length ||
                hunkNewStart !== outLines.length + (hunkOldStart - oldCursor)
            ) {
                return null;
            }

            for (let k = oldCursor; k < hunkOldStart; k += 1) {
                outLines.push(oldLines[k]!);
            }

            oldCursor = hunkOldStart;
            hunks += 1;
            inHunk = true;
            oldRemaining = oldCount;
            newRemaining = newCount;
            lastKind = null;
            continue;
        }

        if (hunks > 0 && (line.startsWith('diff --git ') || line.startsWith('diff --git\r'))) {
            return null;
        }

        if (!inHunk) {
            continue;
        }

        if (isNoNewlineMarker(line)) {
            if (lastKind === null) {
                return null;
            }

            if (lastKind === 'context' || lastKind === 'delete') {
                if (oldCursor !== oldLines.length || oldTrailingNewline || oldEnded) {
                    return null;
                }

                oldEnded = true;
                sawOldNoNewline = true;
            }

            if (lastKind === 'context' || lastKind === 'insert') {
                if (newEnded) {
                    return null;
                }

                newEnded = true;
                lastNewLineNoNewline = true;
            }

            lastKind = null;
            continue;
        }

        if (oldRemaining === 0 && newRemaining === 0) {
            return null;
        }

        const prefix = line[0];

        if (prefix === ' ' || line === '') {
            if (oldRemaining === 0 || newRemaining === 0 || oldEnded || newEnded) {
                return null;
            }

            const body = line === '' ? '' : line.slice(1);

            if (oldLines[oldCursor] !== body) {
                return null;
            }

            outLines.push(body);
            oldCursor += 1;
            oldRemaining -= 1;
            newRemaining -= 1;
            lastKind = 'context';
            lastNewLineNoNewline = false;

            if (oldCursor === oldLines.length) {
                touchedOldEnd = true;
            }
        } else if (prefix === '-') {
            if (oldRemaining === 0 || oldEnded) {
                return null;
            }

            const body = line.slice(1);

            if (oldLines[oldCursor] !== body) {
                return null;
            }

            oldCursor += 1;
            oldRemaining -= 1;
            lastKind = 'delete';

            if (oldCursor === oldLines.length) {
                touchedOldEnd = true;
            }
        } else if (prefix === '+') {
            if (newRemaining === 0 || newEnded) {
                return null;
            }

            outLines.push(line.slice(1));
            newRemaining -= 1;
            lastKind = 'insert';
            lastNewLineNoNewline = false;
        } else {
            return null;
        }
    }

    if (hunks === 0 || !closeHunk()) {
        return null;
    }

    if (touchedOldEnd && !oldTrailingNewline && !sawOldNoNewline) {
        return null;
    }

    let outTrailingNewline: boolean;

    if (oldCursor < oldLines.length) {
        if (newEnded) {
            return null;
        }

        for (let k = oldCursor; k < oldLines.length; k += 1) {
            outLines.push(oldLines[k]!);
        }

        outTrailingNewline = oldTrailingNewline;
    } else {
        outTrailingNewline = !lastNewLineNoNewline;
    }

    if (outLines.length === 0) {
        return '';
    }

    return outTrailingNewline ? `${outLines.join('\n')}\n` : outLines.join('\n');
}

export interface HydratableGitDiff {
    diff: string;
    oldText?: string | undefined;
    newText?: string | undefined;
    newTextOmitted?: boolean | undefined;
}

/**
 * Reconstructs `newText` on a `git.diff` reply when the daemon omitted it with `newTextOmitted: true`.
 */
export function hydrateGitDiff<T extends HydratableGitDiff>(result: T): T {
    if (result.newTextOmitted !== true || result.newText !== undefined || result.oldText === undefined) {
        return result;
    }

    const reconstructed = applyUnifiedDiff(result.oldText, result.diff);

    if (reconstructed === null) {
        return result;
    }

    const { newTextOmitted: _, ...rest } = result;

    return { ...rest, newText: reconstructed } as T;
}
