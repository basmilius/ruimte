import { bothLines, sideLines, wandLines } from '@adecore/merge';
import { Button, ButtonGroup, CloseButton, ContextMenu, Dialog, EmptyState, FormError, Icon, IconButton, ScrollArea, messageOf } from '@adecore/ui';
import type { GitConflictFile, GitConflictsResult, GitOperation } from '@ruimte/contracts';
import clsx from 'clsx';
import { Ban, Check, ChevronDown, ChevronUp, FileWarning, LoaderCircle, Sparkles, Wand2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { perform } from '@/action-port/perform';
import { cancelGitRunAction } from '@/action-port/person-actions';
import {
    answerInto,
    conflictIndexes,
    forgetSettled,
    nextConflict,
    openInDraft,
    rereadConflict,
    usableBlocks,
    workIn,
    writeConflict,
    type ConflictFile
} from '@/conflicts/conflict-model';
import { ConflictEditor, type EditorHandle } from '@/conflicts/ConflictEditor';
import { ConflictSides } from '@/conflicts/ConflictSides';
import type { ConflictDraft } from '@/conflicts/editor';
import { useGitStatus } from '@/controllers/git-watch';
import { DiffRowMenuItems } from '@/files/DiffRowMenuItems';
import { basenameOf } from '@/paths/file-path';
import { conflictsDialog } from '@/registry/conflicts-dialog';
import { useToasts } from '@/state/toasts';
import { fireAndForget } from '@/transport-api/transport';
import { nextActionId } from '@/worktree-rules/git-actions';

/* What is being asked of an agent right now, so the header can say it and the button can stop it. */
interface AiRun {
    actionId: string;
    done: number;
    total: number;
    path: string;
}

/*
 * The window around the conflicts. Each checkout asked for gets a component of its own, so an answer or a write still
 * out for the one before lands in what that one read and never in the same path here.
 */
export function ConflictOverlay() {
    const request = conflictsDialog.useRequest();
    // The last one asked for, which stays drawn while the window closes.
    const [shown, setShown] = useState(request);
    if (request !== null && request !== shown) {
        setShown(request);
    }

    return (
        <Dialog.Root open={request !== null} onOpenChange={(next) => !next && conflictsDialog.set(null)}>
            <Dialog.Popup className="flex h-[760px] w-[min(1180px,94vw)] flex-col overflow-hidden p-0">
                {shown !== null && <Conflicts key={`${shown.cwd}\u0000${shown.path ?? ''}`} cwd={shown.cwd} path={shown.path ?? null} />}
            </Dialog.Popup>
        </Dialog.Root>
    );
}

/*
 * Resolving what a pull, a merge or a rebase left behind. The merged file is the one editable side,
 * with every conflict marked where it sits; the two versions it came from are under it, a button
 * each. Nothing is written until a file is marked resolved, and the operation itself is only
 * finished or taken back from the row at the bottom. The React Compiler leaves this as written (a try
 * with a finally), so its memos stay by hand.
 */
function Conflicts({ cwd, path: startPath }: { readonly cwd: string; readonly path: string | null }) {
    const { t } = useTranslation(['conflicts', 'common']);
    const status = useGitStatus(cwd);
    /* The last list the machine answered with, which a later read that fails leaves standing. */
    const [answer, setAnswer] = useState<GitConflictsResult | null>(null);
    const [listFailure, setListFailure] = useState<string | null>(null);
    const [unread, setUnread] = useState<{ path: string; failure: string } | null>(null);
    const [activePath, setActivePath] = useState<string | null>(startPath);
    const [held, setHeld] = useState<{ path: string; file: ConflictFile } | null>(null);
    const [loading, setLoading] = useState(false);
    const [current, setCurrent] = useState<number | null>(null);
    const [settled, setSettled] = useState(false);
    const [wandable, setWandable] = useState(0);
    const [open, setOpen] = useState<Record<string, number>>({});
    const [busy, setBusy] = useState(false);
    const [run, setRun] = useState<AiRun | null>(null);
    /* Every file read so far and what was made of it, so coming back to one finds the work where it was. */
    const work = useRef(workIn(cwd));
    /* The files read since this window opened. One that is only in the work from before may have another conflict by now. */
    const fresh = useRef(new Set<string>());
    const editor = useRef<EditorHandle | null>(null);
    const asking = useRef<string | null>(null);

    const list: readonly GitConflictFile[] = answer?.files ?? [];

    /* The unmerged files as one word, so the list is read again when that changes and not on every keystroke. */
    const signature =
        status === null
            ? ''
            : [status.operation ?? '', ...status.files.filter((entry) => entry.state === 'conflicted').map((entry) => entry.path)].join('\u0000');

    const errorText = useCallback((error: unknown): string => messageOf(error, t('failed')), [t]);

    const read = useCallback((): void => {
        perform('git.conflicts', { repository: cwd })
            .then((next) => {
                forgetSettled(work.current, next.files);
                setAnswer(next);
                setListFailure(null);
            })
            .catch((error: unknown) => setListFailure(errorText(error)));
    }, [cwd, errorText]);

    const readConflict = useCallback((path: string) => perform('git.conflict', { repository: cwd, path }), [cwd]);

    const fileFor = useCallback(
        async (path: string): Promise<ConflictFile> => {
            const known = work.current.files.get(path);
            if (known !== undefined && fresh.current.has(path)) {
                return known;
            }
            const file = await rereadConflict(work.current, path, readConflict);
            fresh.current.add(path);
            return file;
        },
        [readConflict]
    );

    // Nobody sees what an agent answers once the window is gone.
    useEffect(
        () => () => {
            if (asking.current !== null) {
                cancelGitRunAction(asking.current);
                asking.current = null;
            }
        },
        []
    );

    useEffect(() => read(), [signature, read]);

    // The file in hand, or the first one left once the one before it was resolved.
    const activeFile = activePath !== null && list.some((file) => file.path === activePath) ? activePath : (list[0]?.path ?? null);

    useEffect(() => {
        if (activeFile === null) {
            // The file in hand comes from the cache or from the request below, and both are answered here.
            // oxlint-disable-next-line react/set-state-in-effect
            setHeld(null);
            return;
        }
        const known = work.current.files.get(activeFile);
        if (known !== undefined && fresh.current.has(activeFile)) {
            setHeld({ path: activeFile, file: known });
            return;
        }
        let cancelled = false;
        setLoading(true);
        fileFor(activeFile)
            .then((file) => {
                if (!cancelled) {
                    setHeld({ path: activeFile, file });
                }
            })
            .catch((error: unknown) => {
                if (!cancelled) {
                    setUnread({ path: activeFile, failure: errorText(error) });
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setLoading(false);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [fileFor, activeFile, errorText]);

    // The files with work from before this window opened, so the list counts what is answered in them. The one in hand is read above.
    useEffect(() => {
        const { drafts } = work.current;
        for (const { path } of answer?.files ?? []) {
            if (path === activeFile || fresh.current.has(path) || !drafts.has(path)) {
                continue;
            }
            const count = async (): Promise<void> => {
                await fileFor(path);
                const draft = drafts.get(path);
                if (draft !== undefined) {
                    setOpen((previous) => ({ ...previous, [path]: openInDraft(draft).length }));
                }
            };
            void fireAndForget('git.conflict', count());
        }
    }, [answer, activeFile, fileFor]);

    const file = held !== null && held.path === activeFile ? held.file : null;
    const failure = listFailure ?? (file === null && unread !== null && unread.path === activeFile ? unread.failure : null);
    const conflicts = file === null ? [] : conflictIndexes(file);
    const openHere = activeFile === null ? 0 : (open[activeFile] ?? conflicts.length);
    const block = file !== null && current !== null ? (file.blocks[current] ?? null) : null;

    /* What the editor last said about the file on screen: where the caret is, whether that block is
       answered, and how many conflicts the wand could still close. */
    const onDraft = (next: ConflictDraft, at: number | null): void => {
        if (activeFile === null) {
            return;
        }
        work.current.drafts.set(activeFile, next);
        const left = openInDraft(next);
        setOpen((previous) => (previous[activeFile] === left.length ? previous : { ...previous, [activeFile]: left.length }));
        const target = work.current.files.get(activeFile);
        setWandable(target === undefined ? 0 : left.filter((index) => wandLines(target.blocks[index]!) !== null).length);
        setCurrent(at);
        setSettled(at !== null && (next.spans.find((span) => span.block === at)?.settled ?? false));
    };

    const onReady = (handle: EditorHandle | null): void => {
        editor.current = handle;
    };

    const apply = (block: number, lines: readonly string[]): void => editor.current?.apply(block, lines);

    const go = (step: 1 | -1): void => {
        const next = nextConflict(conflicts, current, step);
        if (next !== null) {
            editor.current?.reveal(next);
            setCurrent(next);
        }
    };

    /* Every conflict nobody would think twice about, closed in one go. */
    const wand = (): void => {
        if (file === null) {
            return;
        }
        for (const index of openInDraft(work.current.drafts.get(file.path) ?? { text: '', spans: [] })) {
            const lines = wandLines(file.blocks[index]!);
            if (lines !== null) {
                apply(index, lines);
            }
        }
    };

    /* One file answered by the CLI on the machine. The proposals land as edits a person can undo,
       read and take back, since this is a proposal and not a commit. */
    const askOne = async (target: ConflictFile, actionId: string): Promise<number> => {
        const result = await perform('git.proposeResolution', { repository: cwd, path: target.path, run: actionId });
        // The window is gone, and the same checkout may be open in a new one that would not show the answer.
        if (asking.current !== actionId) {
            return 0;
        }
        const usable = usableBlocks(target, result.blocks);
        // Read when the answer lands, not when it was asked for: the file on screen may have changed since.
        const onScreen = editor.current;
        if (onScreen !== null && onScreen.path === target.path) {
            for (const entry of usable) {
                onScreen.apply(entry.index, entry.lines);
            }
        } else {
            const answered = new Map(usable.map((entry) => [entry.index, entry.lines] as const));
            const next = answerInto(work.current.drafts.get(target.path), target, answered);
            work.current.drafts.set(target.path, next);
            setOpen((previous) => ({ ...previous, [target.path]: openInDraft(next).length }));
        }
        return usable.length;
    };

    const ask = async (paths: readonly string[]): Promise<void> => {
        const actionId = nextActionId();
        asking.current = actionId;
        setBusy(true);
        let answered = 0;
        try {
            for (const [index, path] of paths.entries()) {
                setRun({ actionId, done: index, total: paths.length, path });
                const target = await fileFor(path);
                if (asking.current !== actionId) {
                    return;
                }
                if (target.whole) {
                    continue;
                }
                answered += await askOne(target, actionId);
                if (asking.current !== actionId) {
                    return;
                }
            }
            useToasts.getState().show({ title: answered === 0 ? t('ai.none') : t('ai.done', { count: answered }), kind: 'success' });
        } catch (error: unknown) {
            if (asking.current === actionId) {
                showFailure(t('ai.failed'), errorText(error));
            }
        } finally {
            asking.current = null;
            setRun(null);
            setBusy(false);
        }
    };

    const close = (): void => conflictsDialog.set(null);

    /* A file read again after a refusal: the editor takes it up only when what it draws changed, and a conflict that came back open counts again. */
    const showReread = (): void => {
        setOpen((previous) => ({ ...previous, ...Object.fromEntries([...work.current.drafts].map(([path, draft]) => [path, openInDraft(draft).length])) }));
        setHeld((previous) => {
            const fresh = previous === null ? undefined : work.current.files.get(previous.path);
            return previous === null || fresh === undefined || fresh.blocks === previous.file.blocks ? previous : { path: previous.path, file: fresh };
        });
    };

    /* One file written as it stands and staged, which is what takes it out of the list. */
    const write = async (path: string): Promise<void> => {
        await writeConflict(work.current, path, {
            resolve: (target, content, hash) => perform('git.resolveConflict', { repository: cwd, path: target, content, take: null, hash }),
            read: readConflict
        });
        setOpen((previous) => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== path)));
    };

    const save = async (paths: readonly string[]): Promise<void> => {
        setBusy(true);
        try {
            for (const path of paths) {
                await write(path);
            }
        } catch (error: unknown) {
            showFailure(t('save.failed'), errorText(error));
            showReread();
        } finally {
            // Whatever went through is out of the list, so the next file that needs a person takes over.
            setActivePath(null);
            read();
            setBusy(false);
        }
    };

    /* One side of a file nobody merges line by line, or the file itself taken out. */
    const take = async (path: string, side: 'ours' | 'theirs' | 'delete'): Promise<void> => {
        const { files, drafts } = work.current;
        setBusy(true);
        try {
            await perform('git.resolveConflict', { repository: cwd, path, content: null, take: side, hash: files.get(path)?.hash ?? null });
            files.delete(path);
            drafts.delete(path);
            setActivePath(null);
            read();
        } catch (error: unknown) {
            showFailure(t('save.failed'), errorText(error));
            if (files.has(path)) {
                await fireAndForget('rereadConflict', rereadConflict(work.current, path, readConflict));
                showReread();
            }
        } finally {
            setBusy(false);
        }
    };

    const finish = async (action: 'continue' | 'abort', operation: GitOperation): Promise<void> => {
        setBusy(true);
        try {
            const result = await perform('git.operation', { repository: cwd, step: action, run: nextActionId() });
            const left = result.conflicts.length;
            // The daemon's summary is English; the toast says it in the overlay's language instead.
            const title =
                action === 'abort' ? t('finish.aborted', { operation }) : left > 0 ? t('finish.more', { count: left }) : t('finish.done', { operation });
            useToasts.getState().show({ title, kind: 'success' });
            work.current.files.clear();
            work.current.drafts.clear();
            if (left > 0) {
                setActivePath(null);
                read();
            } else if (conflictsDialog.get()?.cwd === cwd) {
                close();
            }
        } catch (error: unknown) {
            showFailure(t('finish.failed'), errorText(error));
        } finally {
            setBusy(false);
        }
    };

    const operation = answer?.operation ?? status?.operation ?? null;
    const left = list.length;
    const textFiles = list.filter((entry) => entry.kind === 'text').map((entry) => entry.path);
    /* The files that are answered through and waiting to be written, the one on screen included. */
    const ready = list.filter((entry) => open[entry.path] === 0).map((entry) => entry.path);

    return (
        // Takes the focus of a click beside a control, so its own keys still reach it.
        <div
            tabIndex={-1}
            className="flex min-h-0 grow flex-col outline-none"
            onKeyDown={(event) => {
                if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                    event.preventDefault();
                    go(event.key === 'ArrowDown' ? 1 : -1);
                }
            }}
        >
            <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
                <Dialog.Title>{operation === null ? t('title.plain') : t(`title.${operation}`)}</Dialog.Title>
                {answer !== null && <span className="truncate text-xs text-text-muted">{t('sides', { ours: answer.ours, theirs: answer.theirs })}</span>}
                <span className="grow" />
                {run !== null && (
                    <span className="flex items-center gap-2 text-xs text-text-muted">
                        <Icon icon={LoaderCircle} size={12} className="animate-spin" />
                        {t('ai.working', { path: basenameOf(run.path), done: run.done + 1, total: run.total })}
                        <Button size="xs" onClick={() => cancelGitRunAction(run.actionId)}>
                            {t('common:action.cancel')}
                        </Button>
                    </span>
                )}
                <ButtonGroup render={<span />}>
                    <IconButton icon={ChevronUp} size="sm" label={t('nav.previous')} disabled={conflicts.length === 0} onClick={() => go(-1)} />
                    <IconButton icon={ChevronDown} size="sm" label={t('nav.next')} disabled={conflicts.length === 0} onClick={() => go(1)} />
                </ButtonGroup>
                <IconButton
                    icon={Wand2}
                    size="sm"
                    label={wandable === 0 ? t('wand.nothing') : t('wand.tip', { count: wandable })}
                    disabled={wandable === 0 || busy}
                    onClick={wand}
                />
                <IconButton
                    icon={Sparkles}
                    size="sm"
                    label={t('ai.file')}
                    disabled={busy || file === null || file.whole}
                    onClick={() => void ask(activeFile === null ? [] : [activeFile])}
                />
                <Button size="sm" disabled={busy || textFiles.length === 0} onClick={() => void ask(textFiles)}>
                    {t('ai.all', { count: textFiles.length })}
                </Button>
                <CloseButton label={t('common:action.close')} onClick={close} />
            </header>

            <div className="flex min-h-0 grow">
                <FileList cwd={cwd} list={list} known={answer !== null} open={open} activeFile={activeFile} busy={busy} onPick={setActivePath} />

                <div className="flex min-w-0 grow flex-col">
                    {failure !== null && <FormError className="border-b border-border px-3 py-2">{failure}</FormError>}
                    {answer === null ? (
                        failure === null && (
                            <EmptyState className="grow" busy>
                                {t('list.loading')}
                            </EmptyState>
                        )
                    ) : list.length === 0 ? (
                        <EmptyState className="grow" icon={Check} title={t('empty.title')}>
                            {operation === null ? t('empty.plain') : t(`empty.${operation}`)}
                        </EmptyState>
                    ) : file === null ? (
                        <EmptyState className="grow" busy={loading}>
                            {loading ? t('loading') : t('list.pick')}
                        </EmptyState>
                    ) : file.whole ? (
                        <WholeFile
                            file={file}
                            ours={answer?.ours ?? ''}
                            theirs={answer?.theirs ?? ''}
                            busy={busy}
                            onTake={(side) => void take(file.path, side)}
                        />
                    ) : (
                        <>
                            <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3">
                                <span className="truncate text-xs text-text-muted">{file.path}</span>
                                <span className="grow" />
                                <span className="text-xs text-text-faint tabular-nums">{t('counter', { open: openHere, total: conflicts.length })}</span>
                            </div>
                            <ConflictEditor file={file} held={() => work.current.drafts.get(file.path) ?? null} onChange={onDraft} onReady={onReady} />
                            <div className="h-52 shrink-0 border-t border-border">
                                <ConflictSides
                                    block={block}
                                    ours={answer?.ours ?? ''}
                                    theirs={answer?.theirs ?? ''}
                                    settled={settled}
                                    onTake={(side) => current !== null && block !== null && apply(current, sideLines(block, side))}
                                    onBoth={(first) => current !== null && block !== null && apply(current, bothLines(block, first))}
                                />
                            </div>
                        </>
                    )}
                </div>
            </div>

            <footer className="flex h-12 shrink-0 items-center gap-2 border-t border-border px-3">
                <span className="text-xs text-text-muted">{answer !== null && (left === 0 ? t('footer.done') : t('footer.left', { count: left }))}</span>
                <span className="grow" />
                {operation !== null && (
                    <Button variant="ghost" disabled={busy} onClick={() => void finish('abort', operation)}>
                        <Icon icon={Ban} size={14} />
                        {t(`footer.abort.${operation}`)}
                    </Button>
                )}
                {ready.length > 1 && (
                    <Button variant="secondary" disabled={busy} onClick={() => void save(ready)}>
                        {t('footer.resolveAll', { count: ready.length })}
                    </Button>
                )}
                {file !== null && !file.whole && (
                    <Button variant="secondary" disabled={busy || openHere > 0} onClick={() => void save([file.path])}>
                        {t('footer.resolve')}
                    </Button>
                )}
                {operation !== null && (
                    <Button variant="primary" disabled={busy || answer === null || left > 0} onClick={() => void finish('continue', operation)}>
                        {t(`footer.continue.${operation}`)}
                    </Button>
                )}
            </footer>
        </div>
    );
}

function FileList({
    cwd,
    list,
    known,
    open,
    activeFile,
    busy,
    onPick
}: {
    readonly cwd: string;
    readonly list: readonly GitConflictFile[];
    /* Whether the machine answered yet, so an empty list says there is nothing only when that is so. */
    readonly known: boolean;
    readonly open: Readonly<Record<string, number>>;
    readonly activeFile: string | null;
    readonly busy: boolean;
    onPick(path: string): void;
}) {
    const { t } = useTranslation('conflicts');
    /* The file a right click landed on, which the menu acts on. */
    const [menuPath, setMenuPath] = useState<string | null>(null);
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<nav />}
                className="flex w-64 shrink-0 flex-col border-r border-border"
                onContextMenu={(event) => {
                    const path = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-conflict-path]')?.dataset.conflictPath ?? null;
                    if (path === null) {
                        event.preventBaseUIHandler();
                        return;
                    }
                    setMenuPath(path);
                }}
            >
                <ScrollArea className="grow" viewportClassName="py-1">
                    {known && list.length === 0 && <EmptyState>{t('list.none')}</EmptyState>}
                    {list.map((entry) => {
                        const remaining = open[entry.path];
                        return (
                            <button
                                key={entry.path}
                                data-conflict-path={entry.path}
                                className={clsx(
                                    'flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-hover',
                                    entry.path === activeFile && 'bg-surface-active'
                                )}
                                disabled={busy}
                                onClick={() => onPick(entry.path)}
                            >
                                <Icon
                                    icon={remaining === 0 ? Check : FileWarning}
                                    size={14}
                                    className={remaining === 0 ? 'shrink-0 text-status-idle' : 'shrink-0 text-status-needs-you'}
                                />
                                <span className="min-w-0 grow">
                                    <span className="block truncate text-xs text-text">{basenameOf(entry.path)}</span>
                                    <span className="block truncate text-xs text-text-faint">{entry.path}</span>
                                </span>
                                {remaining !== undefined && remaining > 0 && <span className="shrink-0 text-xs text-text-faint tabular-nums">{remaining}</span>}
                            </button>
                        );
                    })}
                </ScrollArea>
            </ContextMenu.Trigger>
            <ContextMenu.Popup>
                {menuPath !== null && <DiffRowMenuItems cwd={cwd} path={menuPath} gone={false} onOpenChanges={() => onPick(menuPath)} />}
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

/* The first line of an error on the toast, the whole of it behind it. */
function showFailure(title: string, message: string): void {
    useToasts.getState().show({ title, description: message.split('\n')[0], kind: 'error', output: message });
}

/* A file that is not merged line by line: one side, the other, or gone. */
function WholeFile({
    file,
    ours,
    theirs,
    busy,
    onTake
}: {
    readonly file: ConflictFile;
    readonly ours: string;
    readonly theirs: string;
    readonly busy: boolean;
    onTake(side: 'ours' | 'theirs' | 'delete'): void;
}) {
    const { t } = useTranslation('conflicts');
    return (
        <div className="grid grow place-items-center px-6 text-center">
            <div className="max-w-md">
                <Icon icon={FileWarning} size={20} className="mx-auto text-status-needs-you" />
                <p className="mt-2 text-sm text-text">{file.path}</p>
                <p className="mt-1 text-xs text-text-muted">{t(`whole.${file.kind}`, { ours, theirs })}</p>
                <div className="mt-4 flex items-center justify-center gap-2">
                    <Button disabled={busy || file.kind === 'deleted-by-us'} onClick={() => onTake('ours')}>
                        {t('whole.keepOurs', { ours })}
                    </Button>
                    <Button disabled={busy || file.kind === 'deleted-by-them'} onClick={() => onTake('theirs')}>
                        {t('whole.takeTheirs', { theirs })}
                    </Button>
                    <Button variant="ghost" disabled={busy} onClick={() => onTake('delete')}>
                        {t('whole.drop')}
                    </Button>
                </div>
            </div>
        </div>
    );
}
