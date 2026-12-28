import { Button, Field, FieldHint, Input } from '@adecore/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { submitOnEnter } from '@/surface/submit-on-enter';
import type { WorktreePort } from '@/worktrees/use-worktree-port';

interface WorktreePortFieldProps {
    port: WorktreePort;
    /* One line with Change, once the project chose its files and the dialog is a habit. */
    folded: boolean;
    onSubmit(): void;
}

/* The port the launches of the new worktree use, which a person may type instead. */
export function WorktreePortField({ port, folded, onSubmit }: WorktreePortFieldProps) {
    const { t } = useTranslation('shell');
    const [editing, setEditing] = useState(false);
    const { result, problem } = port;

    if (result === null || !result.on) {
        return null;
    }

    if (folded && !editing) {
        return (
            <div className="mt-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <span className="text-sm text-text">{t('worktreePort.line', { port: String(result.port) })}</span>
                    <span className="block text-xs text-text-muted">{t('worktreePort.free')}</span>
                </div>
                <Button size="sm" className="shrink-0" aria-label={t('worktreePort.change')} onClick={() => setEditing(true)}>
                    {t('worktreeFiles.change')}
                </Button>
            </div>
        );
    }

    return (
        <Field
            label={t('worktreePort.label')}
            error={problem}
            hint={problem === null ? t(port.ready ? 'worktreePort.hint' : 'worktreePort.checking') : undefined}
            className="mt-3"
        >
            <Input
                mono
                inputMode="numeric"
                value={port.typed ?? String(result.port)}
                spellCheck={false}
                onChange={(e) => port.type(e.target.value)}
                onKeyDown={submitOnEnter(onSubmit)}
            />
        </Field>
    );
}

/* What a chat in a worktree that is there already finds. */
export function ReusedWorktreePort({ port }: { port: number }) {
    const { t } = useTranslation('shell');

    return <FieldHint className="mt-1">{t('worktreePort.line', { port: String(port) })}</FieldHint>;
}
