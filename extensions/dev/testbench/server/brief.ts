import type { GitFileDiff, ServerProjectApi } from '@ruimte/extension/server';
import type { Brief, TestResult } from './types';

const MAX_FILES = 20;
const MAX_DIFF = 30_000;

function joined(diffs: readonly GitFileDiff[]): string {
    const text = diffs
        .filter((file) => file.diff !== '')
        .map((file) => file.diff)
        .join('\n');

    return text.length > MAX_DIFF ? `${text.slice(0, MAX_DIFF)}\n(cut off here)` : text;
}

async function uncommitted(git: ServerProjectApi['git']): Promise<string> {
    const status = await git.status();

    if (!status.ok) {
        return '';
    }

    const diffs = await Promise.all(status.value.files.slice(0, MAX_FILES).map((file) => git.diff(file.path, { staged: file.state === 'staged' })));

    return joined(diffs.flatMap((diff) => (diff.ok ? [diff.value] : [])));
}

async function committedSince(git: ServerProjectApi['git'], commit: string | null): Promise<string> {
    if (commit === null) {
        return '';
    }

    const compared = await git.compare(commit, 'HEAD');

    return compared.ok ? joined(compared.value.files.slice(0, MAX_FILES)) : '';
}

function section(title: string, language: string, text: string): string[] {
    return text === '' ? [] : [`${title}\n\n\`\`\`\`${language}\n${text}\n\`\`\`\``];
}

/** What a chat about a failing test starts with. */
export async function briefFor(failure: TestResult, git: ServerProjectApi['git']): Promise<Brief> {
    const [since, open] = await Promise.all([committedSince(git, failure.passedAt), uncommitted(git)]);
    const place = failure.line === null ? failure.file : `${failure.file}:${failure.line}`;
    const changes = since === '' && open === '' ? ['There are no changes since it last passed that I know of.'] : [];

    return {
        title: failure.name,
        prompt: [
            `The test "${[...failure.suites, failure.name].join(' > ')}" in ${place} fails. Find out why and fix the cause. Do not change what the test expects unless the test itself is wrong.`,
            ...section('Its output:', 'text', failure.output ?? ''),
            ...section('Committed since it last passed:', 'diff', since),
            ...section('Not committed yet:', 'diff', open),
            ...changes
        ].join('\n\n')
    };
}
