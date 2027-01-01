import { Button, Dialog, ErrorBoundary, FormError, Icon, messageOf } from '@adecore/ui';
import type { UncopiedFile, Worktree } from '@ruimte/contracts';
import { GitBranch } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openChatWith } from '@/action-port/chat-opening';
import { useEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { newWorktreeChatDialog } from '@/worktrees/dialogs';
import { copyWorktreeFilesAgain, useWorktreeFiles } from '@/worktrees/use-worktree-files';
import { useWorktreePort } from '@/worktrees/use-worktree-port';
import { createStartWorktree, useWorktreeStart } from '@/worktrees/use-worktree-start';
import { createWorktreeChat } from '@/worktrees/worktree-chat';
import { WorktreeFilesField } from '@/worktrees/WorktreeFilesPicker';
import { ReusedWorktreePort, WorktreePortField } from '@/worktrees/WorktreePortField';
import { WorktreeStartFields } from '@/worktrees/WorktreeStartFields';

/*
 * A chat in a worktree made for it: a branch name, the base it starts at, and the chat node only
 * once the checkout exists. A refusal keeps the dialog open and makes nothing.
 */
export function NewWorktreeChatDialog() {
    const { t } = useTranslation('shell');
    const open = newWorktreeChatDialog.useOpen();
    const close = (): void => newWorktreeChatDialog.set(false);
    return (
        <Dialog.Root open={open} onOpenChange={(next) => !next && close()}>
            <Dialog.Popup size="sm">
                <Dialog.Title className="flex items-center gap-2">
                    <Icon icon={GitBranch} size={16} /> {t('newWorktreeChat.title')}
                </Dialog.Title>
                <ErrorBoundary label={t('newWorktreeChat.failed')} resetKeys={[open]}>
                    {open && <NewWorktreeChatForm onDone={close} />}
                </ErrorBoundary>
            </Dialog.Popup>
        </Dialog.Root>
    );
}

function NewWorktreeChatForm({ onDone }: { onDone(): void }) {
    const { t } = useTranslation(['shell', 'common']);
    const endpointId = useEndpointId();
    const project = useProject((s) => s.current);
    const folder = project?.folder ?? null;
    const rule = useDocument((s) => s.accounts);
    const start = useWorktreeStart(folder, rule);
    const files = useWorktreeFiles(endpointId, project?.projectId ?? null);
    const port = useWorktreePort(endpointId, project?.projectId ?? null);
    // The worktree stands and misses files, so the person decides whether the chat starts without them.
    const [held, setHeld] = useState<{ worktree: Worktree; uncopied: UncopiedFile[] } | null>(null);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const readingFiles = files !== null && files.result === null && files.unread === null;
    const ready = start !== null && start.ready && !busy && (start.reuses || (!readingFiles && port?.ready !== false));

    async function openChat(worktree: Worktree): Promise<void> {
        if (start === null || start.provider === null) {
            return;
        }

        const account = start.accounts?.picked ?? null;
        const chatId = await createWorktreeChat({ cwd: worktree.path, provider: start.provider, ...(account === null ? {} : { account }) });

        if (chatId === null) {
            throw new Error(t('newWorktreeChat.noCanvas'));
        }

        // The model picked here is this chat's; the default of the settings stays.
        if (start.selection !== null) {
            openChatWith(endpointId, chatId, { model: { provider: start.provider, selection: start.selection } });
        }

        onDone();
    }

    async function make(): Promise<void> {
        if (start === null) {
            return;
        }

        // The first start keeps what the list proposed, so it asks once per project.
        if (!start.reuses && files !== null && files.result !== null && (files.editing || (files.result.choice === null && files.result.files.length > 0))) {
            await files.save();
        }

        const made = await createStartWorktree(start, port?.chosen ?? null);

        if (made.uncopied.length > 0) {
            setHeld(made);
            return;
        }

        await openChat(made.worktree);
    }

    async function tryAgain(): Promise<void> {
        if (held === null || project === null) {
            return;
        }

        const uncopied = await copyWorktreeFilesAgain(endpointId, project.projectId, held.worktree.path);

        if (uncopied.length > 0) {
            setHeld({ ...held, uncopied });
            return;
        }

        await openChat(held.worktree);
    }

    async function submit(step: () => Promise<void>): Promise<void> {
        setBusy(true);
        setFailure(null);
        try {
            await step();
        } catch (e) {
            setFailure(messageOf(e, t('newWorktreeChat.failed')));
        } finally {
            setBusy(false);
        }
    }

    if (held !== null) {
        const count = held.uncopied.length;

        return (
            <>
                <Dialog.Text className="mt-1 break-words" role="alert">
                    {t('worktreeFiles.missed', { count, path: held.uncopied[0]!.path })}
                </Dialog.Text>
                <ul className="mt-3 flex max-h-48 flex-col gap-1 overflow-y-auto text-xs text-text-muted">
                    {held.uncopied.map((file) => (
                        <li key={file.path} className="break-words">
                            <span className="font-mono">{file.path}</span> {file.message}
                        </li>
                    ))}
                </ul>
                {failure && <FormError className="mt-2">{failure}</FormError>}
                <Dialog.Footer>
                    <Button disabled={busy} onClick={() => void submit(() => openChat(held.worktree))}>
                        {t('worktreeFiles.startWithout', { count })}
                    </Button>
                    <Button variant="primary" disabled={busy} onClick={() => void submit(tryAgain)}>
                        {t('common:action.retry')}
                    </Button>
                </Dialog.Footer>
            </>
        );
    }

    const begin = (): void => {
        if (ready) {
            void submit(make);
        }
    };

    return (
        <>
            <Dialog.Text className="mt-1">{t('newWorktreeChat.description')}</Dialog.Text>
            {start !== null && <WorktreeStartFields start={start} idPrefix="new-worktree" onSubmit={begin} />}
            {start !== null && !start.several && files !== null && <WorktreeFilesField files={files} reuses={start.reuses} project={project?.name ?? ''} />}
            {start !== null && !start.several && !start.reuses && port !== null && (
                <WorktreePortField port={port} folded={files !== null && files.result !== null && files.result.choice !== null} onSubmit={begin} />
            )}
            {start !== null && start.reusedPort !== null && <ReusedWorktreePort port={start.reusedPort} />}
            {failure && <FormError className="mt-2">{failure}</FormError>}
            <Dialog.Footer>
                <Button onClick={onDone}>{t('common:action.cancel')}</Button>
                <Button variant="primary" disabled={!ready} onClick={begin}>
                    {busy ? t('newWorktreeChat.starting') : t('newWorktreeChat.start')}
                </Button>
            </Dialog.Footer>
        </>
    );
}
