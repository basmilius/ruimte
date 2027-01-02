import { Checkbox, FieldHint, ScrollArea } from '@adecore/ui';
import { useTranslation } from 'react-i18next';

export interface IgnoredFileRow {
    path: string;
    /* The size of the file, or why it is not one to copy. */
    note: string;
    disabled: boolean;
}

/* The ignored files a person picks from, for another machine or for new worktrees. */
export function IgnoredFileList({
    files,
    picked,
    truncated,
    onToggle
}: {
    files: readonly IgnoredFileRow[];
    picked: ReadonlySet<string>;
    truncated: boolean;
    onToggle(path: string, on: boolean): void;
}) {
    const { t } = useTranslation('shell');

    return (
        <>
            <ScrollArea render={<ul />} className="max-h-64 overflow-hidden rounded-md border border-border" aria-label={t('addToMachine.files.label')}>
                {files.map((file) => (
                    <li key={file.path}>
                        <label className="flex items-center gap-2 px-2 py-1 text-sm">
                            <Checkbox
                                checked={picked.has(file.path)}
                                disabled={file.disabled}
                                label={file.path}
                                onCheckedChange={(on) => onToggle(file.path, on)}
                            />
                            <span className="min-w-0 flex-1 truncate font-mono">{file.path}</span>
                            <span className="shrink-0 text-xs text-text-muted">{file.note}</span>
                        </label>
                    </li>
                ))}
            </ScrollArea>
            {truncated && <FieldHint className="mt-1">{t('addToMachine.files.truncated')}</FieldHint>}
        </>
    );
}
