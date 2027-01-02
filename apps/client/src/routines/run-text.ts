import type { ArtifactVersion, RoutineRun } from '@ruimte/contracts';
import { useEffect } from 'react';
import { create } from 'zustand';
import { readArtifactText } from '@/output/artifact-bytes';
import { isPlainTextMime } from '@/output/artifact-list';
import { endpointKey } from '@/state/keys';
import { machineTransport, pool } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';

/*
 * What a run delivered, in a line: a list shows dozens of them, so a version is read once for all of them. A version
 * never changes, so what was read stays right.
 */

/* A longer result is opened rather than read for one line of it. */
const READ_MAX_BYTES = 256 * 1024;

const LINE_MAX = 240;
const TAIL_LINES = 2;

interface RunText {
    /* What the run came to: the first paragraph of a report, the last line of an output. Null where no text says it. */
    line: string | null;
    /* The end of an output, as the terminal had it. */
    tail: string | null;
}

const NO_TEXT: RunText = { line: null, tail: null };

const useRunTexts = create<{ byVersion: Readonly<Record<string, RunText>> }>(() => ({ byVersion: {} }));

const reading = new Set<string>();

function plain(markdown: string): string {
    return markdown
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/^\s*(?:[-*+]|\d+[.)]|>)\s+/gm, '')
        .replace(/(\*\*|__|`)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/* The first paragraph of a report that is not its title; a report that is only a title says that. */
export function firstParagraph(markdown: string): string | null {
    const blocks = markdown
        .replace(/^---\n[\s\S]*?\n---\n/, '')
        .split(/\n\s*\n/)
        // A heading is often written straight over its text.
        .map((block) => block.trim().replace(/^(?:#{1,6}[^\n]*\n)+/, ''));
    const text = blocks.find((block) => block !== '' && !/^(?:#{1,6}\s|```|\||---)/.test(block)) ?? blocks.find((block) => block.startsWith('#'));
    const line = text === undefined ? '' : plain(text.replace(/^#{1,6}\s+/, ''));

    return line === '' ? null : line.slice(0, LINE_MAX);
}

/* The last lines a command printed that say anything. */
export function lastLines(output: string, count: number): string | null {
    const lines = output
        .split('\n')
        .map((line) => line.trimEnd())
        .filter((line) => line.trim() !== '');

    return lines.length === 0
        ? null
        : lines
              .slice(-count)
              .join('\n')
              .slice(-LINE_MAX * count);
}

async function textOf(endpointId: string, artifactId: string, version: ArtifactVersion): Promise<RunText | null> {
    const file = version.files[0];

    if (file === undefined || !isPlainTextMime(file.mime) || file.size > READ_MAX_BYTES) {
        return NO_TEXT;
    }

    const text = await orNull('bytes.read', readArtifactText(endpointId, { artifactId, versionId: version.versionId, file: 0 }, file));

    if (text === null) {
        return null;
    }

    return { line: file.mime === 'text/markdown' ? firstParagraph(text) : (lastLines(text, 1)?.trim() ?? null), tail: lastLines(text, TAIL_LINES) };
}

async function read(endpointId: string, artifactId: string, versionId: string): Promise<void> {
    const key = endpointKey(endpointId, versionId);

    if (reading.has(key) || useRunTexts.getState().byVersion[key] !== undefined || !machineAnswers(pool.statusOf(endpointId), 'artifact.get')) {
        return;
    }

    reading.add(key);

    try {
        const found = await orNull('artifact.get', machineTransport(endpointId).request('artifact.get', { artifactId }));
        const version = found?.versions.find((candidate) => candidate.versionId === versionId);

        // Nothing is kept of a read that failed, so the next list to show the run tries again.
        const text = found === null ? null : version === undefined ? NO_TEXT : await textOf(endpointId, artifactId, version);

        if (text !== null) {
            useRunTexts.setState(({ byVersion }) => ({ byVersion: { ...byVersion, [key]: text } }));
        }
    } finally {
        reading.delete(key);
    }
}

/* What a run delivered in words; null until it is read, and where it delivered none. `wanted` is false while nobody can see it. */
export function useRunText(endpointId: string, run: RoutineRun, artifactId: string | undefined, wanted = true): RunText | null {
    const { versionId } = run;
    const id = run.artifactId ?? artifactId;
    const text = useRunTexts((state) => (versionId === undefined ? undefined : state.byVersion[endpointKey(endpointId, versionId)]));
    const missing = wanted && text === undefined;

    useEffect(() => {
        if (missing && id !== undefined && versionId !== undefined) {
            void read(endpointId, id, versionId);
        }
    }, [endpointId, id, versionId, missing]);

    return text ?? null;
}

/* For a test, whose machines are not those of the one before. */
export function forgetRunTexts(): void {
    useRunTexts.setState({ byVersion: {} });
}
