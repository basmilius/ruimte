import { Button, FieldHint, FormError } from '@adecore/ui';
import { formatBytes } from '@adecore/ui/format';
import type { WorktreeFilesResult } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { IgnoredFileList } from '@/surface/IgnoredFileList';
import { presentFiles, type WorktreeFiles } from '@/worktrees/use-worktree-files';

/* The ignored files of the project to pick from, with a chosen one that is gone still there to take out. */
export function WorktreeFilesPicker({ files, result }: { files: WorktreeFiles; result: WorktreeFilesResult }) {
    const { t } = useTranslation('shell');
    const listed = new Set(result.files.map((file) => file.path));
    const rows = [
        ...result.files.map((file) => ({
            path: file.path,
            note: file.link ? t('addToMachine.skip.link') : formatBytes(file.size),
            disabled: file.link
        })),
        ...(result.choice?.files ?? [])
            .filter((path) => !listed.has(path))
            .map((path) => ({ path, note: result.truncated ? '' : t('worktreeFiles.gone'), disabled: false }))
    ];

    return <IgnoredFileList files={rows} picked={files.picked} truncated={result.truncated} onToggle={files.toggle} />;
}

/*
 * What the start of a worktree says about the ignored files: the list while nobody chose or someone changes it, else
 * one line. A branch that has a worktree already gets nothing, so it says that instead.
 */
export function WorktreeFilesField({ files, reuses, project }: { files: WorktreeFiles; reuses: boolean; project: string }) {
    const { t } = useTranslation('shell');
    const { result } = files;

    if (reuses) {
        return <FieldHint className="mt-3">{t('worktreeFiles.reused')}</FieldHint>;
    }

    if (files.unread !== null) {
        return <FormError className="mt-3 break-words">{files.unread}</FormError>;
    }

    if (result === null) {
        return null;
    }

    if (result.files.length === 0 && (result.choice?.files.length ?? 0) === 0) {
        return <FieldHint className="mt-3">{t('worktreeFiles.none')}</FieldHint>;
    }

    if (result.choice === null || files.editing) {
        return (
            <div className="mt-3">
                <span className="mb-1 block text-xs text-text-muted">{t('worktreeFiles.label')}</span>
                <WorktreeFilesPicker files={files} result={result} />
                <FieldHint>{t('worktreeFiles.everyWorktree', { project })}</FieldHint>
            </div>
        );
    }

    const present = presentFiles(result);

    return (
        <div className="mt-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
                <span className="text-sm text-text">
                    {present.length === 0 ? t('worktreeFiles.copiesNone') : t('worktreeFiles.copies', { count: present.length })}
                </span>
                {present.length > 0 && <span className="block truncate font-mono text-xs text-text-muted">{present.join(', ')}</span>}
            </div>
            <Button size="sm" className="shrink-0" onClick={files.edit}>
                {t('worktreeFiles.change')}
            </Button>
        </div>
    );
}
