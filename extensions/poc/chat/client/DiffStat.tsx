import type { FileInfo } from '@ruimte/extension/client';

export default function DiffStat({ file, diff }: { file: FileInfo; diff: string }) {
    // The patch starts with `---` and `+++` lines that name the file, so only what follows a hunk header counts.
    const lines = diff
        .split('\n@@')
        .slice(1)
        .flatMap((hunk) => hunk.split('\n').slice(1));

    return (
        <div style={{ padding: 8 }}>
            {file.name}: {lines.filter((line) => line.startsWith('+')).length} added, {lines.filter((line) => line.startsWith('-')).length} removed
        </div>
    );
}
